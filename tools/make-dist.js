#!/usr/bin/env node
// The release gate, and the command Cloudflare runs to build the site:  node tools/make-dist.js
//
//   node tools/make-dist.js               build into dist/, check what was built, refuse (writing nothing) while a problem exists
//   node tools/make-dist.js --draft       write dist/ anyway, with DRAFT-DO-NOT-PUBLISH.txt listing the problems (never publish it)
//   node tools/make-dist.js --out dist-x  another folder inside the project (its name must start with dist)
//   node tools/make-dist.js --root <dir>  another project folder (the tests use this on fixtures)
//
// tools/build.js does the building. This file then reads what was BUILT, not the sources, because the built
// folder is what a visitor gets, and holds it to the host's security policy (public/_headers) and docs/CONTRACT.md.
// The build goes to a staging folder (dist-stage-<pid>) and is moved to dist/ only when it passes, so a refused run never
// leaves an unchecked dist/ behind and never touches the one that is already there. A draft is the one exception.
// With --draft a problem in the build itself still writes nothing, because tools/build.js writes nothing then.
//
// What the gate checks (every problem is listed, none stops the others):
//   pages      no inline script (but the one JSON-LD block), <style>, style attribute, on...= handler, data:/blob:/javascript: address,
//              iframe/video/audio/object/embed, manifest or font preload; nothing loaded from another origin; every local link, file,
//              srcset and #anchor resolves; a mail address sits between <!--email_off--> markers; index and privacy use relative
//              addresses (they open from disk), 404.html absolute ones (it is served at any depth); no id appears twice on a page
//   works      each work has one book on #shelf and one row in #catalogue; a work on the shelf has its one <a class="take">, a work
//              that is not out yet is linked from no page
//   output     no "{{" and no em dash in any text file, every url() and @import of the style sheets names a file that is there,
//              the script uses no fetch, request, storage, cookie, eval or service worker, nothing is in the output that must not ship
//   host       404.html and the other required files exist; og.png is 1200 x 630 and apple-touch-icon.png 180 x 180; mascot.webp (the
//              librarian, docs/CONTRACT.md sections 11 and 14), when there, is a WebP of 7920 x 1056 and at most 500 KB; _headers has at
//              most 100 rules, lines of at most 2000 characters and a policy with no 'unsafe-' and no other origin; ads.txt is valid;
//              wrangler.jsonc names the Worker mxaworks, serves ./dist with html_handling "auto-trailing-slash" (so /privacy is
//              never /privacy/ and the relative addresses hold) and answers unknown addresses with the 404 page
//
// Also exported for the tests: makeDist, gate (run the checks on any built folder), and the small parsers the checks use.
// Node's own modules only. Nothing here uses the network.
'use strict';
const fs = require('fs');
const path = require('path');
const { build, loadContent, listFiles } = require('./build');

const PROJECT = path.join(__dirname, '..');
const DRAFT_FILE = 'DRAFT-DO-NOT-PUBLISH.txt';
const EM_DASH = String.fromCharCode(0x2014);
const OUT_NAME = /^dist(-[a-z0-9-]+)?$/;   // the same rule as tools/build.js
const TEXT_EXT = new Set(['.html', '.css', '.js', '.json', '.jsonc', '.txt', '.xml', '.svg', '.webmanifest', '.md', '.map']);
const isText = f => TEXT_EXT.has(path.extname(f).toLowerCase()) || ['_headers', '_redirects'].includes(path.basename(f));
/* the first part of a path in the output that must never be published (a Markdown or reStructuredText file, or a folder named like
   one, is refused wherever it lies, in any case: notes are not pages) */
const FORBIDDEN = new Set(['tests', 'tools', 'docs', 'content', 'src', 'node_modules', '.git', '.wrangler', 'wrangler.jsonc', 'package.json', 'package-lock.json', DRAFT_FILE]);
/* files every build must hold */
const REQUIRED = ['index.html', 'privacy.html', '404.html', 'site.css', 'works.css', 'robots.txt', 'sitemap.xml', '_headers', 'ads.txt', 'og.png', 'apple-touch-icon.png'];
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/* ------------------------------------------------------------------------------------------ a small HTML reader */
// Enough HTML for the pages of this site: tags, quoted and bare attributes, comments, void elements, raw-text elements
// (script, style, title, textarea) and self-closing shapes inside an inline <svg>. It is not a browser: it expects
// pages that close what they open, which the build's templates do.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAWTEXT = new Set(['script', 'style', 'textarea', 'title']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec, hex, name) => {
    if (name) return Object.prototype.hasOwnProperty.call(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : m;
    try { return String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16)); } catch (e) { return m; }
  });
}
function parseAttrs(src) {
  const attrs = Object.create(null);
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(src))) {
    const name = m[1].toLowerCase();
    if (name in attrs) continue;
    attrs[name] = decode(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '');
  }
  return attrs;
}
const TAG_SOURCE = /<!--([\s\S]*?)-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[^>]*>|<(\/?)([a-zA-Z][^\s\/>]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/.source;

/* html text -> a tree. An element is { tag, attrs, kids, parent, index, raw? }, a text { text, index, parent } and a comment
   { comment, index, parent }. `index` is where it starts in the text, for line numbers. */
function parseHtml(html) {
  const doc = { tag: '#document', attrs: Object.create(null), kids: [], parent: null, index: 0 };
  const re = new RegExp(TAG_SOURCE, 'g');
  let cur = doc, last = 0, m;
  const addText = (s, at) => { if (s) cur.kids.push({ text: s, index: at, parent: cur }); };
  const inSvg = n => { for (let p = n; p; p = p.parent) if (p.tag === 'svg') return true; return false; };
  while ((m = re.exec(html))) {
    addText(html.slice(last, m.index), last);
    last = re.lastIndex;
    if (m[1] !== undefined) { cur.kids.push({ comment: m[1], index: m.index, parent: cur }); continue; }
    if (m[3] === undefined) continue;   // doctype, CDATA, processing instruction
    const tag = m[3].toLowerCase();
    if (m[2] === '/') {
      let n = cur;
      while (n && n !== doc && n.tag !== tag) n = n.parent;
      if (n && n !== doc) cur = n.parent;
      continue;
    }
    const node = { tag, attrs: parseAttrs(m[4]), kids: [], parent: cur, index: m.index };
    cur.kids.push(node);
    if (VOID.has(tag)) continue;
    if (/\/\s*$/.test(m[4]) && (tag === 'svg' || inSvg(cur))) continue;   // <path ... />
    if (RAWTEXT.has(tag)) {
      const close = new RegExp('</' + tag + '\\s*>', 'ig');
      close.lastIndex = last;
      const c = close.exec(html);
      node.raw = html.slice(last, c ? c.index : html.length);
      last = c ? close.lastIndex : html.length;
      re.lastIndex = last;
      continue;
    }
    cur = node;
  }
  addText(html.slice(last), last);
  return doc;
}
const isEl = n => typeof n.tag === 'string';
function walk(node, fn) { for (const k of node.kids || []) { fn(k); if (k.kids) walk(k, fn); } }
function findAll(node, pred) { const out = []; walk(node, n => { if (isEl(n) && pred(n)) out.push(n); }); return out; }
const findOne = (node, pred) => findAll(node, pred)[0] || null;
function textOf(n) {
  if (n.text !== undefined) return decode(n.text);
  if (n.raw !== undefined) return n.tag === 'title' || n.tag === 'textarea' ? decode(n.raw) : '';
  return (n.kids || []).map(textOf).join('');
}
const hasClass = (n, c) => (n.attrs.class || '').split(/\s+/).includes(c);

/* ------------------------------------------------------------------------------------------ small checkers */
/* the text of a _headers file -> problems (Cloudflare: at most 100 rules, lines of at most 2000 characters) */
function checkHeadersText(text) {
  const problems = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((l, i) => { if (l.length > 2000) problems.push(`_headers line ${i + 1} is ${l.length} characters long, at most 2000`); });
  const rules = [];
  let cur = null;
  for (const l of lines) {
    if (!l.trim() || l.trim().startsWith('#')) continue;
    if (/^\s/.test(l)) {
      const i = l.indexOf(':');
      if (cur && i > 0) cur.headers.push([l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()]);
    } else { cur = { pattern: l.trim(), headers: [] }; rules.push(cur); }
  }
  if (rules.length > 100) problems.push(`_headers has ${rules.length} rules, at most 100`);
  const policies = rules.flatMap(r => r.headers.filter(h => h[0] === 'content-security-policy').map(h => h[1]));
  if (!policies.length) problems.push('_headers sets no Content-Security-Policy');
  for (const csp of policies) {
    if (!/(^|;)\s*default-src\s/.test(csp)) problems.push('_headers: the policy has no default-src');
    for (const part of csp.split(';')) {
      const [name, ...values] = part.trim().split(/\s+/).filter(Boolean);
      for (const v of values) {
        if (/unsafe-/i.test(v)) problems.push(`_headers: the policy holds ${v} (in ${name})`);
        else if (!/^'[^']*'$/.test(v)) problems.push(`_headers: the policy names ${v} in ${name}, a source other than 'self'`);
      }
    }
  }
  return problems;
}

/* the text of ads.txt -> problems. IAB ads.txt 1.1: "domain, account id, DIRECT or RESELLER[, certification id]" or NAME=value;
   a # starts a comment. */
const ADS_VARIABLES = ['contact', 'subdomain', 'ownerdomain', 'managerdomain', 'inventorypartnerdomain'];
const DNS_NAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;
function checkAdsTxt(text) {
  const problems = [];
  if (text.charCodeAt(0) === 0xfeff) problems.push('ads.txt starts with a byte order mark');
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const bad = why => problems.push(`ads.txt line ${i + 1} is malformed (${why}): ${raw.trim().slice(0, 80)}`);
    const v = /^([A-Za-z]+)\s*=\s*(.*)$/.exec(line);
    if (v) {
      const name = v[1].toLowerCase(), value = v[2].trim();
      if (!ADS_VARIABLES.includes(name)) return bad(`unknown variable ${v[1]}`);
      if (!value) return bad('the variable has no value');
      if (name !== 'contact' && !DNS_NAME.test(value.split(',')[0].trim())) return bad('the value must start with a domain name');
      return;
    }
    const f = line.split(',').map(s => s.trim());
    if (f.length < 3 || f.length > 4) return bad('a record has 3 or 4 fields: domain, account id, DIRECT or RESELLER, and an optional certification id');
    if (!DNS_NAME.test(f[0])) return bad('the first field must be a domain name');
    if (!/^[^\s,;#=<>]+$/.test(f[1])) return bad('the account id must be one word');
    if (!/^(DIRECT|RESELLER)$/i.test(f[2])) return bad('the third field must be DIRECT or RESELLER');
    if (f[3] !== undefined && !/^[^\s,;#=<>]+$/.test(f[3])) return bad('the certification id must be one word');
    if (f[0].toLowerCase() === 'google.com') {
      if (!/^pub-\d{16}$/.test(f[1])) return bad('a google.com account id is "pub-" and 16 digits');
      if (f[3] !== undefined && f[3] !== 'f08c47fec0942fa0') return bad("Google's certification id is f08c47fec0942fa0");
    }
  });
  return problems;
}

/* JSON with comments and trailing commas (wrangler.jsonc) -> plain JSON text */
function stripJsonComments(text) {
  let out = '', i = 0, str = false;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (str) {
      out += c;
      if (c === '\\' && n !== undefined) { out += n; i += 2; continue; }
      if (c === '"') str = false;
      i++; continue;
    }
    if (c === '"') { str = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/* JavaScript without its comments (strings are kept; line numbers stay the same). A regular expression that holds // can
   hide the rest of its line from the scan, which only makes the scan miss something, never invent a finding. */
function stripJsComments(src) {
  let out = '', i = 0, q = null;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (q) {
      out += c;
      if (c === '\\' && n !== undefined) { out += n; i += 2; continue; }
      if (c === q) q = null;
      i++; continue;
    }
    if (c === '"' || c === "'" || c === '`') { q = c; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? src.length : e + 2; out += src.slice(i, end).replace(/[^\n]/g, ' '); i = end; continue; }
    out += c; i++;
  }
  return out;
}
/* what the policy of this site (docs/CONTRACT.md section 7) makes useless or forbidden in the script */
const JS_BANNED = [
  [/\bfetch\s*\(/, 'fetch()'], [/\bXMLHttpRequest\b/, 'XMLHttpRequest'], [/\bdocument\s*\.\s*cookie\b/, 'document.cookie'],
  [/\blocalStorage\b/, 'localStorage'], [/\bsessionStorage\b/, 'sessionStorage'], [/\bindexedDB\b/, 'indexedDB'],
  [/\bsendBeacon\b/, 'sendBeacon'], [/\bnew\s+WebSocket\b/, 'a WebSocket'], [/\bnew\s+EventSource\b/, 'an EventSource'],
  [/\bserviceWorker\b/, 'a service worker'], [/\beval\s*\(/, 'eval()'], [/\bnew\s+Function\b/, 'new Function'], [/\bimportScripts\b/, 'importScripts'],
];

/* the width and height of a PNG file, or null when the file is not a PNG */
function readPngSize(file) {
  let b;
  try { b = fs.readFileSync(file); } catch (e) { return null; }
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a || b.toString('latin1', 12, 16) !== 'IHDR') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/* the width and height of a WebP file from its header (extended VP8X, lossy VP8 or lossless VP8L), or null when it is not one */
function readWebpSize(file) {
  let b;
  try { b = fs.readFileSync(file); } catch (e) { return null; }
  if (b.length < 30 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L' && b[20] === 0x2f) { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >>> 14) & 0x3fff)]; }
  return null;
}
/* the librarian of docs/CONTRACT.md sections 11 and 14: a strip of 30 by 3 cells of 264 by 352 px (one row for the backflip,
   two for the dance), light enough for a first visit */
const MASCOT = { file: 'mascot.webp', w: 7920, h: 1056, maxBytes: 500 * 1024 };

/* ------------------------------------------------------------------------------------------ the gate */
const RESOLVE_ATTRS = new Set(['href', 'src', 'srcset', 'poster', 'data', 'xlink:href']);
const URL_ATTRS = new Set([...RESOLVE_ATTRS, 'action', 'formaction', 'cite', 'ping']);
const LOADING_RELS = new Set(['stylesheet', 'icon', 'shortcut', 'apple-touch-icon', 'apple-touch-icon-precomposed', 'preload', 'modulepreload', 'prefetch', 'prerender', 'preconnect', 'dns-prefetch', 'manifest', 'mask-icon']);
/* the policy starts from default-src 'none', so these have nothing they are allowed to load */
const BLOCKED_TAGS = new Set(['iframe', 'frame', 'embed', 'object', 'audio', 'video', 'track']);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
const srcsetUrls = v => v.split(',').map(s => s.trim().split(/\s+/)[0]).filter(Boolean);
/* does this attribute make the browser fetch something (as opposed to a link that is followed only on a click)? */
function loads(n, name) {
  if (n.tag === 'link') return name === 'href' && (n.attrs.rel || '').toLowerCase().split(/\s+/).some(r => LOADING_RELS.has(r));
  if (n.tag === 'a' || n.tag === 'area' || n.tag === 'form' || n.tag === 'button') return false;
  return name === 'src' || name === 'srcset' || name === 'poster' || name === 'data' || ((name === 'href' || name === 'xlink:href') && ['image', 'use', 'feimage'].includes(n.tag));
}
/* is this attribute value an address of the work `url`, or one below it? */
function pointsAt(value, url) {
  const v = value.trim().toLowerCase(), base = url.trim().toLowerCase().replace(/\/+$/, '');
  return v === base || v.startsWith(base + '/') || v.startsWith(base + '?') || v.startsWith(base + '#');
}

/* gate(root, out) -> a list of problems (empty when the built folder `out` may be published). `root` is the project, for
   content/ and wrangler.jsonc. Every problem is one line that says where it is and what is wrong. */
function gate(root, out) {
  const problems = [];
  const add = (where, why) => problems.push(`${where}: ${why}`);
  const files = listFiles(out);
  const fileSet = new Set(files);
  const texts = new Map();
  for (const f of files) if (isText(f)) texts.set(f, fs.readFileSync(path.join(out, f), 'utf8'));

  // what must be there, and what must not be there
  for (const f of REQUIRED) if (!fileSet.has(f)) add(f, f === '404.html' ? 'is missing from the output (an unknown address would get no page)' : 'is missing from the output');
  for (const f of files) if (FORBIDDEN.has(f.split('/')[0]) || /\.(md|mdx|markdown|rst)(\/|$)/i.test(f)) add(f, 'must not be published');

  // placeholders and em dashes, in every text file
  for (const [f, t] of texts) {
    const a = t.indexOf('{{');
    if (a >= 0) add(`${f} line ${lineOf(t, a)}`, '"{{" is left in the output (a placeholder that nothing filled)');
    const b = t.indexOf(EM_DASH);
    if (b >= 0) add(`${f} line ${lineOf(t, b)}`, 'holds an em dash');
  }

  // where an address in a page or a style sheet points
  const baseOf = f => f === 'index.html' || f === '404.html' ? '/' : f.endsWith('.html') ? '/' + f.replace(/\.html$/, '') : '/' + f;
  const resolve = (from, ref) => {
    let u, p, frag;
    try { u = new URL(ref, 'https://gate.test' + baseOf(from)); p = decodeURIComponent(u.pathname); } catch (e) { return { bad: 'is not a valid address' }; }
    try { frag = decodeURIComponent(u.hash.slice(1)); } catch (e) { frag = u.hash.slice(1); }
    const rel = p.replace(/^\/+/, '');
    const candidates = rel === '' ? ['index.html'] : p.endsWith('/') ? [rel + 'index.html'] : [rel, rel + '.html'];
    return { file: candidates.find(c => fileSet.has(c)), frag };
  };

  // the pages
  const pages = {};
  for (const f of files.filter(f => f.endsWith('.html'))) {
    const html = texts.get(f);
    const doc = parseHtml(html);
    const ids = new Set();
    const firstAt = new Map();   // an id that appears twice breaks #links, aria-labelledby and the hooks of shelf.js (docs/CONTRACT.md section 11)
    walk(doc, n => {
      if (!isEl(n)) return;
      if (n.attrs.id) {
        if (firstAt.has(n.attrs.id)) add(`${f} line ${lineOf(html, n.index)}`, `the id "${n.attrs.id}" appears twice on this page (first on line ${firstAt.get(n.attrs.id)}); an id must be unique`);
        else firstAt.set(n.attrs.id, lineOf(html, n.index));
        ids.add(n.attrs.id);
      }
      if (n.tag === 'a' && n.attrs.name) ids.add(n.attrs.name);
    });
    pages[f] = { html, doc, ids };
  }
  for (const [f, { html, doc }] of Object.entries(pages)) {
    const at = n => `${f} line ${lineOf(html, n.index)}`;
    let jsonLd = 0;
    walk(doc, n => {
      if (!isEl(n)) return;
      const tag = n.tag;
      if (tag === 'style') add(at(n), '<style> element (the policy allows no inline style)');
      if (tag === 'script' && n.attrs.src === undefined) {
        if ((n.attrs.type || '').trim().toLowerCase() === 'application/ld+json') {
          if (++jsonLd > 1) add(at(n), 'a second JSON-LD block (one is allowed)');
          try { JSON.parse(n.raw); } catch (e) { add(at(n), 'the JSON-LD block is not valid JSON'); }
        } else add(at(n), 'inline <script> (only the JSON-LD data block may be inline)');
      }
      if (BLOCKED_TAGS.has(tag)) add(at(n), `<${tag}> (the policy's default-src 'none' blocks it)`);
      if (tag === 'link' && /(^|\s)manifest(\s|$)/i.test(n.attrs.rel || '')) add(at(n), '<link rel="manifest"> (manifest-src falls back to default-src \'none\' and blocks it)');
      if (tag === 'link' && /(^|\s)preload(\s|$)/i.test(n.attrs.rel || '') && /^font$/i.test(n.attrs.as || '')) add(at(n), 'a font preload (a browser refuses one on a page opened from disk and logs an error, docs/CONTRACT.md section 8)');
      for (const [name, value] of Object.entries(n.attrs)) {
        if (name === 'style') add(at(n), `style attribute on <${tag}> (the policy allows no inline style)`);
        else if (/^on[a-z]+$/.test(name)) add(at(n), `${name} handler on <${tag}> (the policy allows no inline script)`);
        if (!URL_ATTRS.has(name)) continue;
        for (const raw of name === 'srcset' ? srcsetUrls(value) : [value]) {
          const v = raw.trim();
          if (!v) continue;
          const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(v);
          if (scheme && /^(data|blob|javascript)$/i.test(scheme[1])) { add(at(n), `${scheme[1].toLowerCase()}: address in ${name} (the policy allows none)`); continue; }
          if (scheme || v.startsWith('//')) { if (loads(n, name)) add(at(n), `<${tag} ${name}="${v}"> loads from another origin (use an address on this site)`); continue; }
          if (!RESOLVE_ATTRS.has(name)) continue;
          // 404.html is served at any depth, so its addresses start with /; the other pages open straight from disk too, so theirs do not
          if (f === '404.html' && !/^[/#?]/.test(v)) add(at(n), `${name} "${v}" is relative, but 404.html is served at any depth: start the address with /`);
          if (f !== '404.html' && v.startsWith('/')) add(at(n), `${name} "${v}" starts with /, so the page would not open straight from disk (docs/CONTRACT.md section 6): use a relative address`);
          const r = resolve(f, v);
          if (r.bad) { add(at(n), `${name} "${v}" ${r.bad}`); continue; }
          if (!r.file) { add(at(n), `${name} "${v}" does not resolve (no such file in the output)`); continue; }
          if (r.frag && !/^top$/i.test(r.frag) && pages[r.file] && !pages[r.file].ids.has(r.frag)) add(at(n), `${name} "${v}" does not resolve (${r.file} has no element with id ${r.frag})`);
        }
      }
    });
    // a mail address outside the markers is rewritten by the host (docs/CONTRACT.md section 6)
    let off = false;
    (function visit(node) {
      for (const k of node.kids) {
        if (k.comment !== undefined) { if (k.comment === 'email_off') off = true; else if (k.comment === '/email_off') off = false; continue; }
        if (k.text !== undefined) { if (!off && EMAIL.test(decode(k.text))) add(`${f} line ${lineOf(html, k.index)}`, 'a mail address outside <!--email_off--> and <!--/email_off-->'); continue; }
        if (!isEl(k)) continue;
        if (!off && Object.values(k.attrs).some(v => EMAIL.test(v))) add(at(k), `a mail address in a <${k.tag}> attribute, outside <!--email_off--> and <!--/email_off-->`);
        visit(k);
      }
    })(doc);
  }

  // the style sheets: every file a url() or @import names, and no data: address
  for (const f of files.filter(f => f.endsWith('.css'))) {
    const css = texts.get(f).replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ' '));
    const refs = [];
    for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s'"]*))\s*\)/gi)) refs.push([m.index, (m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]).trim()]);
    for (const m of css.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) refs.push([m.index, (m[1] !== undefined ? m[1] : m[2]).trim()]);
    for (const [i, v] of refs) {
      const where = `${f} line ${lineOf(css, i)}`;
      const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(v);
      if (scheme && /^(data|blob|javascript)$/i.test(scheme[1])) add(where, `${scheme[1].toLowerCase()}: address (the policy allows none)`);
      else if (scheme || v.startsWith('//')) add(where, `"${v}" is another origin (the style sheet may load only files of this site)`);
      else if (v && !v.startsWith('#')) {
        if (v.startsWith('/')) add(where, `url(${v}) starts with /, so the page would not open straight from disk: use an address relative to the style sheet`);
        const r = resolve(f, v);
        if (r.bad || !r.file) add(where, `url(${v}) names a file that is not in the output`);
      }
    }
  }

  // the script: nothing the policy forbids
  for (const f of files.filter(f => f.endsWith('.js'))) {
    const js = stripJsComments(texts.get(f));
    for (const [rx, what] of JS_BANNED) { const m = rx.exec(js); if (m) add(`${f} line ${lineOf(js, m.index)}`, `uses ${what} (docs/CONTRACT.md section 7 forbids it)`); }
  }

  // the works: who is linked where
  const content = (() => { try { return loadContent(root); } catch (e) { return null; } })();
  if (!content) add('content', 'could not be read');
  else if (content.problems.length) add('content', `has problems, so the works were not checked: ${content.problems[0]}`);
  else {
    const index = pages['index.html'];
    if (index && content.works.length) {
      const shelf = findOne(index.doc, n => n.attrs.id === 'shelf');
      const cat = findOne(index.doc, n => n.attrs.id === 'catalogue');
      if (!shelf) add('index.html', 'has no element with id="shelf" (the list of books)');
      if (!cat) add('index.html', 'has no element with id="catalogue" (the list of every work)');
      for (const w of content.works) {
        const books = shelf ? findAll(shelf, n => n.tag === 'li' && n.attrs['data-work'] === w.id) : [];
        const rows = cat ? findAll(cat, n => n.tag === 'li' && n.attrs['data-work'] === w.id) : [];
        if (shelf && books.length !== 1) add('index.html', `the shelf has ${books.length} books for ${w.id}, it needs exactly one (an li with data-work="${w.id}")`);
        if (cat && rows.length !== 1) add('index.html', `the catalogue has ${rows.length} rows for ${w.id}, it needs exactly one`);
        if (w.status !== 'shelf') continue;
        if (books.length === 1) {
          const takes = findAll(books[0], n => n.tag === 'a' && hasClass(n, 'take') && n.attrs.href === w.url);
          if (takes.length !== 1) add('index.html', `the book of ${w.id} (on the shelf) needs exactly one <a class="take" href="${w.url}"> in its card, it has ${takes.length}`);
        }
        if (rows.length === 1 && !findAll(rows[0], n => n.tag === 'a' && n.attrs.href !== undefined && pointsAt(n.attrs.href, w.url)).length) add('index.html', `the catalogue row of ${w.id} (on the shelf) has no link to ${w.url}`);
      }
    }
    for (const w of content.works.filter(w => w.status === 'soon')) {
      for (const [f, { html, doc }] of Object.entries(pages)) {
        for (const n of findAll(doc, n => Object.entries(n.attrs).some(([k, v]) => URL_ATTRS.has(k) && pointsAt(v, w.url)))) add(`${f} line ${lineOf(html, n.index)}`, `links to ${w.url}, but ${w.id} is not out yet (status "soon"): its address is printed, never linked`);
      }
    }
  }

  // the pictures the share links and the home screens ask for
  for (const [f, w, h] of [['og.png', 1200, 630], ['apple-touch-icon.png', 180, 180]]) {
    if (!fileSet.has(f)) continue;
    const s = readPngSize(path.join(out, f));
    if (!s) add(f, 'is not a PNG picture');
    else if (s[0] !== w || s[1] !== h) add(f, `is ${s[0]} by ${s[1]} pixels, it must be ${w} by ${h}`);
  }
  // the librarian's picture: the page steps through its cells, so the strip must have exactly this size, and every visitor loads it
  if (fileSet.has(MASCOT.file)) {
    const s = readWebpSize(path.join(out, MASCOT.file)), bytes = fs.statSync(path.join(out, MASCOT.file)).size;
    if (!s) add(MASCOT.file, 'is not a WebP picture');
    else if (s[0] !== MASCOT.w || s[1] !== MASCOT.h) add(MASCOT.file, `is ${s[0]} by ${s[1]} pixels, it must be ${MASCOT.w} by ${MASCOT.h} (30 by 3 cells of 264 by 352)`);
    if (bytes > MASCOT.maxBytes) add(MASCOT.file, `is ${(bytes / 1024).toFixed(1)} KB, at most ${MASCOT.maxBytes / 1024} KB`);
  }

  // the host's files
  if (texts.has('_headers')) for (const p of checkHeadersText(texts.get('_headers'))) problems.push(p);
  if (texts.has('ads.txt')) for (const p of checkAdsTxt(texts.get('ads.txt'))) problems.push(p);
  const wf = path.join(root, 'wrangler.jsonc');
  if (!fs.existsSync(wf)) add('wrangler.jsonc', 'is missing');
  else {
    let w = null;
    try { w = JSON.parse(stripJsonComments(fs.readFileSync(wf, 'utf8'))); } catch (e) { add('wrangler.jsonc', `cannot be read: ${e.message}`); }
    if (w) {
      if (w.name !== 'mxaworks') add('wrangler.jsonc', `name must be "mxaworks" (it is ${JSON.stringify(w.name)})`);
      const dir = w.assets && typeof w.assets.directory === 'string' ? path.posix.normalize(w.assets.directory.replace(/\\/g, '/')).replace(/\/$/, '') : null;
      if (dir !== 'dist') add('wrangler.jsonc', `assets.directory must be "./dist" (it is ${JSON.stringify(w.assets && w.assets.directory)})`);
      if (!w.assets || w.assets.not_found_handling !== '404-page') add('wrangler.jsonc', 'assets.not_found_handling must be "404-page", or an unknown address would not get 404.html');
      if (!w.assets || w.assets.html_handling !== 'auto-trailing-slash') add('wrangler.jsonc', `assets.html_handling must be "auto-trailing-slash" (it is ${JSON.stringify(w.assets && w.assets.html_handling)}), or privacy.html could be served at /privacy/ and its relative addresses would break`);
    }
  }
  return problems;
}

/* ------------------------------------------------------------------------------------------ the command */
/* makeDist({ root, out, draft }) -> { ok, draft, by, problems, files, out }. root defaults to the project, out to dist. Writes into
   `out` only a build that passes the gate (or any build, marked as a draft, when draft is true). `by` says what refused: 'build',
   'gate' or 'write' (the old folder could not be replaced). */
function makeDist(opts = {}) {
  const root = path.resolve(opts.root || PROJECT);
  const out = path.resolve(root, opts.out || 'dist');
  const rel = path.relative(root, out);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !OUT_NAME.test(rel.split(path.sep)[0])) throw new Error(`refusing to use ${out} as the output: it must be a folder inside the project whose name starts with dist`);
  const stage = path.join(root, `dist-stage-${process.pid}`);
  try {
    let r;
    try { r = build({ root, out: path.basename(stage) }); } catch (e) { return { ok: false, draft: false, by: 'build', problems: ['build: ' + e.message], files: [], out }; }
    if (!r.ok) return { ok: false, draft: false, by: 'build', problems: r.problems.map(p => 'build: ' + p), files: [], out };
    const problems = gate(root, stage);
    if (problems.length && !opts.draft) return { ok: false, draft: false, by: 'gate', problems, files: [], out };
    if (problems.length) fs.writeFileSync(path.join(stage, DRAFT_FILE), 'This folder was built with --draft while the release gate was failing. Never publish it.\n\n' + problems.map(p => '- ' + p).join('\n') + '\n');
    try {
      fs.rmSync(out, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.renameSync(stage, out);
    } catch (e) { return { ok: false, draft: false, by: 'write', problems: [`could not replace ${path.relative(root, out)}: ${e.message}`], files: [], out }; }
    return { ok: problems.length === 0, draft: problems.length > 0, by: problems.length ? 'gate' : null, problems, files: listFiles(out), out };
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

function main() {
  const a = process.argv.slice(2);
  const val = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  const draft = a.includes('--draft');
  const root = path.resolve(val('root') || PROJECT);   // --root is for the tests: another project folder
  let r;
  try { r = makeDist({ root, out: val('out'), draft }); } catch (e) { console.error('make-dist: ' + e.message); process.exit(1); }
  if (!r.ok && !r.draft) {
    console.error(r.by === 'gate' ? 'make-dist: the release gate says no, so nothing was written.\n' : r.by === 'build' ? 'make-dist: the build refuses, so nothing was written.\n' : 'make-dist: nothing was written.\n');
    r.problems.forEach(p => console.error('  - ' + p));
    if (draft && r.by === 'build') console.error('\n(--draft cannot help here: the build itself refused, and tools/build.js writes nothing then.)');
    else console.error('\nFix these, or write a throwaway copy with --draft (never publish a draft).');
    process.exit(1);
  }
  if (r.draft) { console.error(`make-dist: DRAFT. The gate failed, so ${path.relative(root, r.out)} must not be published:\n`); r.problems.forEach(p => console.error('  - ' + p)); console.error(''); }
  let total = 0;
  for (const f of r.files) { const n = fs.statSync(path.join(r.out, f)).size; total += n; console.log(String(n).padStart(9) + '  ' + f); }
  console.log(`\n${r.files.length} files, ${(total / 1024).toFixed(1)} KB, written to ${path.relative(root, r.out) || '.'}${r.draft ? '  (DRAFT)' : ''}`);
}

module.exports = { makeDist, gate, parseHtml, findAll, findOne, textOf, hasClass, decode, checkHeadersText, checkAdsTxt, stripJsonComments, stripJsComments, readPngSize, readWebpSize, MASCOT, pointsAt, DRAFT_FILE, PROJECT };
if (require.main === module) main();
