/* Tests of the shell around the pages: the host's files (public/_headers, public/ads.txt, wrangler.jsonc, .node-version),
   the pictures, robots.txt and sitemap.xml, the release gate (tools/make-dist.js) and the tools that go with it. No browser.

   The gate is tested on projects of its own (the fixture of tests/build.test.js, written to tests/.tmp-fx-NAME/ for one test), so
   these tests do not depend on today's wording of the pages. Every refusal of the gate has a test that makes it refuse. The tests
   on the real tree are about the shell's own files, plus one that runs the whole gate on the site as it is. */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { test, run, assert, until, ROOT, parseHeaders, headersFor } = require('./lib');
const { build, listFiles } = require('../tools/build');
const dist = require('../tools/make-dist');
const og = require('../tools/make-og');
const { fixture, withFixture, png, FILES, WORKS, TEMPLATES: T } = require('./build.test.js');
const WORKS_WITH = edit => { const ws = WORKS(); edit(ws); return ws; };

const EM = String.fromCharCode(0x2014);
const at = (...p) => path.join(ROOT, ...p);
const text = rel => fs.readFileSync(at(rel), 'utf8');
const SITE = JSON.parse(text('content/site.json'));
const HOST = new URL(SITE.url).host;
const sub = (s, from, to) => { assert.ok(s.includes(from), 'the fixture has no ' + from); return s.replace(from, () => to); };
const HEADERS = text('public/_headers'), ADS = text('public/ads.txt'), CSS = T['src/site.css'], BOOK = T['src/_book.html'], ROW = T['src/_row.html'], WRANGLER = FILES()['wrangler.jsonc'];

/* a build of the real tree, made once, in a folder of this file's own (removed when the run ends) */
let realOut = null;
function real() {
  if (!realOut) {
    const r = build({ root: ROOT, out: 'dist-shell-' + process.pid });
    if (!r.ok) throw new Error('the real site does not build:\n  ' + r.problems.join('\n  '));
    realOut = r.out;
  }
  return realOut;
}
process.on('exit', () => { if (realOut) fs.rmSync(realOut, { recursive: true, force: true }); });

/* ------------------------------------------------------------------------------------------------ public/_headers */
const POLICY = (/`(default-src 'none';[^`]*)`/.exec(text('docs/CONTRACT.md')) || [])[1];

test('_headers: the policy is the one in docs/CONTRACT.md section 7, word for word', () => {
  assert.ok(POLICY, 'the contract has no policy');
  const rules = parseHeaders(at('public/_headers'));
  const all = rules.find(r => r.pattern === '/*');
  assert.ok(all, 'a rule for /*');
  const h = n => (all.headers.find(x => x.name === n) || {}).value;
  assert.strictEqual(h('content-security-policy'), POLICY);
  assert.strictEqual(POLICY, "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  assert.ok(!/unsafe-|https?:|data:|blob:|\*/.test(h('content-security-policy')), 'nothing but self and none');
});

test('_headers: the other security headers, set once, on every path', () => {
  const rules = parseHeaders(at('public/_headers'));
  const all = rules.find(r => r.pattern === '/*');
  const h = n => (all.headers.find(x => x.name === n) || {}).value;
  assert.strictEqual(h('x-content-type-options'), 'nosniff');
  assert.strictEqual(h('x-frame-options'), 'DENY');
  assert.strictEqual(h('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.strictEqual(h('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  assert.strictEqual(h('strict-transport-security'), 'max-age=31536000', 'a year, no includeSubDomains, no preload');
  assert.deepStrictEqual(all.headers.map(x => x.name).sort(), ['content-security-policy', 'permissions-policy', 'referrer-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options']);
  for (const r of rules.filter(r => r !== all)) assert.deepStrictEqual(r.headers.map(x => x.name), ['cache-control'], r.pattern + ' sets nothing but Cache-Control');
  assert.deepStrictEqual(dist.checkHeadersText(HEADERS), [], 'the file passes the gate\'s own check (100 rules, 2000 characters, no unsafe, no other host)');
});

test('_headers: fonts 30 days, plates and icons a day, the style sheets and the script no rule at all, and a comment says why for each group', () => {
  const rules = parseHeaders(at('public/_headers'));
  const rule = pattern => { const r = rules.filter(x => x.pattern === pattern); assert.strictEqual(r.length, 1, pattern + ' appears once'); return r[0].headers[0].value; };
  assert.strictEqual(rule('/fonts/*'), 'public, max-age=2592000');
  for (const p of ['/plates/*', '/favicon.svg', '/apple-touch-icon.png', '/og.png']) assert.strictEqual(rule(p), 'public, max-age=86400', p);
  for (const p of ['/site.css', '/works.css', '/shelf.js']) assert.strictEqual(rules.filter(x => x.pattern === p).length, 0, p + ' has no rule of its own: the host default applies and the browser asks again on every visit');
  const comments = HEADERS.split('\n').filter(l => l.startsWith('#')).join('\n');
  assert.match(comments, /FONTS, 30 days\./);
  assert.match(comments, /PLATES[^]*one day\./);
  assert.match(comments, /STYLE SHEETS[^]*no rule[^]*asks again on every visit/);
  assert.match(comments, /SECURITY, every path\./);
  for (const group of ['FONTS', 'PLATES', 'STYLE SHEETS', 'SECURITY']) assert.ok(new RegExp(group + '[^\\n]*\\n(#[^\\n]*\\n)+').test(HEADERS), group + ' has a comment that gives its reason');
});

test('_headers: on every file of the real build a path gets the security headers, at most one cache time, and the right one', () => {
  const rules = parseHeaders(at('public/_headers'));
  const files = listFiles(real());
  assert.ok(files.length > 10);
  const cacheOf = f => { const m = headersFor(rules, '/' + f); for (const k of ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'strict-transport-security']) assert.ok(m.get(k), `${f} lacks ${k}`); return m.get('cache-control'); };
  const expectTime = f => /^fonts\//.test(f) ? 'public, max-age=2592000' : /^plates\//.test(f) || ['favicon.svg', 'apple-touch-icon.png', 'og.png'].includes(f) ? 'public, max-age=86400' : undefined;
  for (const f of files) if (f !== '_headers') assert.strictEqual(cacheOf(f), expectTime(f), f);
  assert.strictEqual(headersFor(rules, '/').get('cache-control'), undefined, 'the home page gets the host\'s default');
  assert.strictEqual(headersFor(rules, '/privacy').get('cache-control'), undefined);
});

/* ------------------------------------------------------------------------------------------------ public/ads.txt, .node-version, wrangler.jsonc */
test('ads.txt: valid by the IAB rules for a site with no sellers yet, with the comments that say where the AdSense line goes', () => {
  assert.deepStrictEqual(dist.checkAdsTxt(ADS), []);
  const lines = ADS.split('\n');
  const live = lines.filter(l => l.trim() && !l.trim().startsWith('#'));
  assert.deepStrictEqual(live, [`OWNERDOMAIN=${HOST}`, 'placeholder.example.com, placeholder, DIRECT, placeholder'], 'the OWNERDOMAIN line and the one placeholder record, nothing else yet');
  const comments = lines.filter(l => l.startsWith('#')).join('\n');
  assert.ok(comments.includes(`https://${HOST}/ads.txt`), 'says that the bare domain is where buyers read it');
  assert.match(comments, /every address under the\n# domain/);
  assert.match(comments, /WHERE THE ADSENSE LINE GOES/);
  assert.match(comments, /^#   google\.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0$/m);
  assert.match(comments, /replaces this list; it does not add to it/);
  assert.ok(ADS.endsWith('\n') && !ADS.includes('\r'));
});

test('.node-version names Node 22, which is what the Cloudflare build and these scripts are run with', () => {
  assert.strictEqual(text('.node-version'), '22\n');
});

test('wrangler.jsonc: the Worker mxaworks serves ./dist with the 404 page, on the bare domain and on www, and nowhere else', () => {
  const w = JSON.parse(dist.stripJsonComments(text('wrangler.jsonc')));
  assert.strictEqual(w.name, 'mxaworks');
  assert.strictEqual(w.assets.directory, './dist');
  assert.strictEqual(w.assets.not_found_handling, '404-page');
  assert.strictEqual(w.assets.html_handling, 'auto-trailing-slash', '/privacy is answered from privacy.html, never as /privacy/ (docs/CONTRACT.md section 11)');
  assert.strictEqual(w.workers_dev, false);
  assert.strictEqual(w.preview_urls, false);
  assert.deepStrictEqual(w.routes.map(r => r.pattern).sort(), [HOST, 'www.' + HOST].sort());
  assert.ok(w.routes.every(r => r.custom_domain === true));
  assert.strictEqual(w.main, undefined, 'plain files: no code runs on the server');
  assert.match(w.compatibility_date, /^\d{4}-\d{2}-\d{2}$/);
});

/* ------------------------------------------------------------------------------------------------ robots.txt, sitemap.xml, pictures */
function seoFiles(out, site) {
  const robots = fs.readFileSync(path.join(out, 'robots.txt'), 'utf8'), sitemap = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  assert.strictEqual(robots, `User-agent: *\nAllow: /\n\nSitemap: ${site.url}/sitemap.xml\n`);
  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.deepStrictEqual(locs, [`${site.url}/`, `${site.url}/privacy`]);
  assert.deepStrictEqual([...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map(m => m[1]), [site.updated, site.updated]);
  for (const loc of locs) assert.ok(fs.existsSync(path.join(out, loc.endsWith('/') ? 'index.html' : loc.slice(site.url.length + 1) + '.html')), loc + ' is a page of the build');
}

test('robots.txt and sitemap.xml are made from site.url: a project with another address gets that address and no other', () => withFixture({}, fx => {
  const r = build({ root: fx.dir, out: 'dist-a' }); assert.ok(r.ok, r.problems.join('\n'));
  seoFiles(r.out, JSON.parse(fx.read('content/site.json')));
  fx.json('content/site.json', s => { s.url = 'https://other.example'; s.updated = '2027-03-04'; });
  const r2 = build({ root: fx.dir, out: 'dist-b' }); assert.ok(r2.ok, r2.problems.join('\n'));
  seoFiles(r2.out, JSON.parse(fx.read('content/site.json')));
  assert.ok(!fx.read('dist-b/robots.txt').includes('fixture.test') && !fx.read('dist-b/sitemap.xml').includes('fixture.test'));
}));

test('robots.txt and sitemap.xml of the real build follow content/site.json, and the sitemap names pages that exist', () => {
  seoFiles(real(), SITE);
});

test('the share picture is 1200 by 630 and the touch icon 180 by 180 (public/ and the real build), and make-og --check agrees', () => {
  assert.deepStrictEqual(dist.readPngSize(at('public/og.png')), [1200, 630]);
  assert.deepStrictEqual(dist.readPngSize(at('public/apple-touch-icon.png')), [180, 180]);
  assert.deepStrictEqual(dist.readPngSize(path.join(real(), 'og.png')), [1200, 630]);
  assert.deepStrictEqual(og.sizeProblems(at('public')), []);
  const r = spawnSync(process.execPath, [at('tools/make-og.js'), '--check'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /og\.png is 1200 by 630 and apple-touch-icon\.png is 180 by 180/);
});

test('make-og --check: it names a picture that is missing, not a PNG or of the wrong size, and exits 1', () => withFixture({ 'public/og.png': png(1200, 600), 'public/apple-touch-icon.png': null }, fx => {
  assert.deepStrictEqual(og.sizeProblems(path.join(fx.dir, 'public')), ['og.png: is 1200 by 600 pixels, it must be 1200 by 630', 'apple-touch-icon.png: is missing']);
  const r = spawnSync(process.execPath, [at('tools/make-og.js'), '--check', '--root', fx.dir], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /og\.png: is 1200 by 600 pixels, it must be 1200 by 630/);
  assert.match(r.stdout, /apple-touch-icon\.png: is missing/);
  fx.put('public/og.png', 'not a picture\n');
  assert.deepStrictEqual(og.sizeProblems(path.join(fx.dir, 'public')), ['og.png: is not a PNG picture', 'apple-touch-icon.png: is missing']);
  fx.put('public/og.png', png(1200, 630)); fx.put('public/apple-touch-icon.png', png(180, 180));
  assert.strictEqual(spawnSync(process.execPath, [at('tools/make-og.js'), '--check', '--root', fx.dir], { encoding: 'utf8' }).status, 0);
}));

/* ------------------------------------------------------------------------------------------------ the small readers and checkers */
test('the HTML reader: comments, > inside quotes, bare attributes, raw text, void elements, self-closing shapes, entities, case', () => {
  const html = '<!doctype html><html lang="en"><head><title>T &amp; U</title><style>a>b{c:d}</style><script type="application/ld+json">{"a":"<b>"}</script></head>'
    + '<body><!--email_off--><a href=\'x.html?y=1&amp;z=2\' data-q="a>b" class=take>Hi <b>there</b></a><!--/email_off-->'
    + '<img src=plates/a.jpg alt=""><svg viewBox="0 0 10 10"><path d="M0 0"/><circle r="1"/></svg><p>1 < 2 &lt; 3</p><P CLASS="Up">x</P></body></html>';
  const doc = dist.parseHtml(html);
  const a = dist.findOne(doc, n => n.tag === 'a');
  assert.deepStrictEqual({ ...a.attrs }, { href: 'x.html?y=1&z=2', 'data-q': 'a>b', class: 'take' });
  assert.strictEqual(dist.textOf(a), 'Hi there');
  assert.strictEqual(dist.textOf(dist.findOne(doc, n => n.tag === 'title')), 'T & U');
  assert.strictEqual(dist.findOne(doc, n => n.tag === 'style').raw, 'a>b{c:d}');
  assert.strictEqual(dist.findOne(doc, n => n.tag === 'script').raw, '{"a":"<b>"}');
  const img = dist.findOne(doc, n => n.tag === 'img');
  assert.strictEqual(img.kids.length, 0); assert.strictEqual(img.parent.tag, 'body');
  assert.deepStrictEqual(dist.findOne(doc, n => n.tag === 'svg').kids.map(k => k.tag), ['path', 'circle']);
  const ps = dist.findAll(doc, n => n.tag === 'p');
  assert.strictEqual(ps[0].parent.tag, 'body', 'the svg did not swallow the paragraph');
  assert.strictEqual(dist.textOf(ps[0]), '1 < 2 < 3');
  assert.strictEqual(ps[1].attrs.class, 'Up', 'tag and attribute names are lower-cased, values are not');
  const body = dist.findOne(doc, n => n.tag === 'body');
  assert.deepStrictEqual(body.kids.filter(k => k.comment !== undefined).map(k => k.comment), ['email_off', '/email_off']);
  assert.ok(dist.hasClass(a, 'take') && !dist.hasClass(a, 'tak'));
  assert.strictEqual(html.slice(a.index, a.index + 2), '<a', 'an element knows where it starts');
});

test('the HTML reader copes with a list item that is never closed, a stray closing tag and an unterminated script', () => {
  const doc = dist.parseHtml('<ul><li>a<li>b</ul><p>c</b></p><script>var x = "</scr" + "ipt>";</script><i>after</i>');
  assert.strictEqual(dist.findAll(doc, n => n.tag === 'li').length, 2);
  assert.strictEqual(dist.textOf(dist.findOne(doc, n => n.tag === 'p')), 'c');
  assert.strictEqual(dist.findOne(doc, n => n.tag === 'p').parent.tag, '#document');
  assert.strictEqual(dist.findOne(doc, n => n.tag === 'i').parent.tag, '#document');
  const open = dist.parseHtml('<p>x</p><script>alert(1)');
  assert.strictEqual(dist.findOne(open, n => n.tag === 'script').raw, 'alert(1)');
});

test('decode: the five named entities, numbers in decimal and hex, and leaves what it does not know', () => {
  assert.strictEqual(dist.decode('&amp; &lt; &gt; &quot; &#39; &#x41; &apos; &nbsp;'), '& < > " \' A \'  ');
  assert.strictEqual(dist.decode('&unknown; &#99999999999; &amp;amp;'), '&unknown; &#99999999999; &amp;');
});

test('checkAdsTxt accepts records, variables, comments, blank lines and CRLF, and names every malformed line', () => {
  const good = ['# a comment', '', 'placeholder.example.com, placeholder, DIRECT, placeholder', 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0', 'example.org, 12345, reseller', 'example.org, 12345, RESELLER # a trailing comment', 'OWNERDOMAIN=mxaworks.com', 'contact=hello@mxaworks.com', 'subdomain=www.mxaworks.com', 'MANAGERDOMAIN=manager.example.com, FR', 'managerdomain = manager.example.com'];
  assert.deepStrictEqual(dist.checkAdsTxt(good.join('\r\n')), []);
  assert.deepStrictEqual(dist.checkAdsTxt('# only comments\n'), []);
  const bad = [
    ['x', /3 or 4 fields/], ['<html><body>', /3 or 4 fields/], ['a.example.com, id', /3 or 4 fields/], ['a.example.com, id, DIRECT, c, extra', /3 or 4 fields/],
    ['not a domain, id, DIRECT', /first field must be a domain name/], ['a.example.com, two words, DIRECT', /account id must be one word/], ['a.example.com, id, MAYBE', /DIRECT or RESELLER/],
    ['google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0', /"pub-" and 16 digits/], ['google.com, pub-1234567890123456, DIRECT, 0000', /certification id is f08c47fec0942fa0/],
    ['FOO=bar', /unknown variable FOO/], ['OWNERDOMAIN=', /no value/], ['OWNERDOMAIN=not a domain', /must start with a domain name/],
  ];
  for (const [line, rx] of bad) {
    const p = dist.checkAdsTxt('# fine\n' + line + '\n');
    assert.strictEqual(p.length, 1, line + ' -> ' + p.join('; '));
    assert.match(p[0], /^ads\.txt line 2 is malformed/); assert.match(p[0], rx, line);
  }
  assert.strictEqual(dist.checkAdsTxt('x\ny\nz\n').length, 3, 'one problem for each line');
  assert.match(dist.checkAdsTxt('﻿# x\n')[0], /byte order mark/);
});

test('checkHeadersText: the real file passes; unsafe words, hosts, schemes, a star, a reporting address, no default-src and no policy are named', () => {
  assert.deepStrictEqual(dist.checkHeadersText(HEADERS), []);
  const csp = v => `/*\n  Content-Security-Policy: ${v}\n`;
  const cases = [
    ["default-src 'none'; script-src 'self' 'unsafe-eval'", /holds 'unsafe-eval' \(in script-src\)/], ["default-src 'none'; script-src 'wasm-unsafe-eval'", /holds 'wasm-unsafe-eval'/], ["default-src 'none'; style-src 'unsafe-inline'", /holds 'unsafe-inline'/],
    ["default-src 'none'; script-src 'self' https://a.example", /names https:\/\/a\.example in script-src/], ["default-src 'none'; img-src 'self' data: blob:", /names data: in img-src[^]*names blob: in img-src/], ["default-src 'none'; font-src *", /names \* in font-src/],
    ["default-src 'none'; report-uri https://x.example/r", /names https:\/\/x\.example\/r in report-uri/], ["script-src 'self'", /no default-src/],
  ];
  for (const [value, rx] of cases) assert.match(dist.checkHeadersText(csp(value)).join('\n'), rx, value);
  assert.deepStrictEqual(dist.checkHeadersText(csp("default-src 'none'; script-src 'self' 'nonce-abc' 'strict-dynamic'; upgrade-insecure-requests")), [], 'quoted keywords and valueless directives are fine');
  assert.deepStrictEqual(dist.checkHeadersText('/*\n  X-Other: 1\n'), ['_headers sets no Content-Security-Policy']);
  assert.match(dist.checkHeadersText(csp("default-src 'none'") + '/x\n  X-Long: ' + 'a'.repeat(2000) + '\n').join('\n'), /_headers line 4 is 2010 characters long, at most 2000/);
  assert.match(dist.checkHeadersText(csp("default-src 'none'") + Array.from({ length: 100 }, (_, i) => `/p${i}\n  X-R: ${i}\n`).join('')).join('\n'), /_headers has 101 rules, at most 100/);
  assert.deepStrictEqual(dist.checkHeadersText(csp("default-src 'none'") + Array.from({ length: 99 }, (_, i) => `/p${i}\n  X-R: ${i}\n`).join('')), [], 'exactly 100 rules is allowed');
  assert.deepStrictEqual(dist.checkHeadersText(csp("default-src 'none'") + '/x\n  X-Long: ' + 'a'.repeat(1900) + '\n'), [], 'a line under 2000 characters is allowed');
});

test('stripJsonComments and stripJsComments keep strings and drop comments (and keep line numbers)', () => {
  const j = '{\n  // a "comment" with https://x.test\n  "a": "https://not-a-comment.test/x", /* block */ "b": [1, 2,],\n  "c": "say \\"hi\\" // not a comment",\n}\n';
  assert.deepStrictEqual(JSON.parse(dist.stripJsonComments(j)), { a: 'https://not-a-comment.test/x', b: [1, 2], c: 'say "hi" // not a comment' });
  const js = "a = 'http://x.test/'; // fetch(\nb = \"// not a comment\"; /* localStorage\n */ c = `x // y`;\n";
  const s = dist.stripJsComments(js);
  assert.ok(!/fetch|localStorage/.test(s));
  for (const kept of ["'http://x.test/'", '"// not a comment"', '`x // y`']) assert.ok(s.includes(kept), kept);
  assert.strictEqual(s.split('\n').length, js.split('\n').length);
});

test('readPngSize reads the size of a PNG and says null for anything else', () => {
  const dir = fs.mkdtempSync(path.join(__dirname, '.tmp-fx-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.png'), png(37, 21)); fs.writeFileSync(path.join(dir, 'b.png'), 'hello, this is not a png file at all');
    assert.deepStrictEqual(dist.readPngSize(path.join(dir, 'a.png')), [37, 21]);
    assert.strictEqual(dist.readPngSize(path.join(dir, 'b.png')), null);
    assert.strictEqual(dist.readPngSize(path.join(dir, 'missing.png')), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/* the header of a WebP file of the given kind and size (enough for the gate, which reads only the header), padded to `bytes` */
function webp(kind, w, h, bytes = 64) {
  const b = Buffer.alloc(Math.max(bytes, 32));
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(b.length - 8, 4); b.write('WEBP', 8, 'latin1'); b.write(kind, 12, 'latin1'); b.writeUInt32LE(b.length - 20, 16);
  if (kind === 'VP8X') { b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); }
  if (kind === 'VP8 ') { b[23] = 0x9d; b[24] = 0x01; b[25] = 0x2a; b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28); }
  if (kind === 'VP8L') { b[20] = 0x2f; b.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0, 21); }
  return b;
}

test('readWebpSize reads the size from the header of an extended, a lossy and a lossless WebP and says null for anything else; the real mascot.webp is 7920 by 1056 and at most 500 KB', () => {
  const dir = fs.mkdtempSync(path.join(__dirname, '.tmp-fx-'));
  try {
    const put = (name, data) => { fs.writeFileSync(path.join(dir, name), data); return path.join(dir, name); };
    assert.deepStrictEqual(dist.readWebpSize(put('x.webp', webp('VP8X', 7920, 1056))), [7920, 1056]);
    assert.deepStrictEqual(dist.readWebpSize(put('l.webp', webp('VP8 ', 264, 352))), [264, 352]);
    assert.deepStrictEqual(dist.readWebpSize(put('ll.webp', webp('VP8L', 300, 200))), [300, 200]);
    for (const [name, data] of [['png.webp', png(12, 12)], ['text.webp', 'RIFF but nothing more, not a picture at all'], ['short.webp', Buffer.from('RIFF')]]) assert.strictEqual(dist.readWebpSize(put(name, data)), null, name);
    assert.strictEqual(dist.readWebpSize(path.join(dir, 'missing.webp')), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepStrictEqual(dist.readWebpSize(at('public/mascot.webp')), [7920, 1056], 'the real picture: 30 by 3 cells of 264 by 352');
  assert.ok(fs.statSync(at('public/mascot.webp')).size <= 500 * 1024, 'the real picture is at most 500 KB');
  assert.deepStrictEqual(dist.MASCOT, { file: 'mascot.webp', w: 7920, h: 1056, maxBytes: 500 * 1024 }, 'the gate holds the numbers of docs/CONTRACT.md section 14');
});

/* ------------------------------------------------------------------------------------------------ the gate, on projects of its own */
const verdict = (change, opts = {}) => withFixture(change, fx => {
  const r = dist.makeDist(Object.assign({ root: fx.dir }, opts));
  return { r, wrote: fx.exists('dist'), stage: fs.readdirSync(fx.dir).filter(f => f.startsWith('dist-stage-')), marker: fx.exists('dist/' + dist.DRAFT_FILE) };
});
function refusal(name, change, rx) {
  test(`the gate refuses ${name}`, () => {
    const { r, wrote, stage } = verdict(change);
    assert.strictEqual(r.ok, false, 'the gate let it through');
    assert.strictEqual(r.by, rx.source.startsWith('^build:') ? 'build' : 'gate', 'what refused');
    assert.ok(r.problems.some(p => rx.test(p)), `no problem matches ${rx}:\n  ${r.problems.join('\n  ')}`);
    assert.strictEqual(wrote, false, 'a refused run wrote dist/');
    assert.deepStrictEqual(stage, [], 'the staging folder was left behind');
  });
}
const index = fn => ({ 'src/index.html': fn(T['src/index.html']) });
const inBody = html => index(t => sub(t, '<header>', '<header>' + html));
const inHead = html => index(t => sub(t, '</head>', html + '\n</head>'));
const file = (rel, content) => ({ [rel]: content });

test('the gate lets a good project through: dist/ holds the build, no marker, no staging folder, no problem', () => {
  const { r, wrote, stage, marker } = verdict({});
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.ok, true); assert.strictEqual(r.draft, false); assert.strictEqual(r.by, null);
  assert.ok(wrote && !marker && stage.length === 0);
  for (const f of ['index.html', 'privacy.html', '404.html', 'site.css', 'works.css', 'robots.txt', 'sitemap.xml', '_headers', 'ads.txt', 'og.png', 'apple-touch-icon.png']) assert.ok(r.files.includes(f), f);
});

test('the gate does not refuse what is allowed: links away, a JSON-LD block, a mark with self-closing shapes, attribute names that only look like style or onclick, a mail address inside the markers, words in a script comment', () => {
  const mark = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" aria-hidden="true" focusable="false"><path d="M1 1h8v8H1z" fill="currentColor"/><circle cx="5" cy="5" r="1" fill="none" stroke="currentColor"/></svg>\n';
  const change = Object.assign(
    inBody('<p data-style="x" class="onclick style" title="style=&quot;x&quot;">style="x" onclick="y" <a href="#">top</a> <a href="#top">top</a> <a href="?x=1">q</a> <a href="https://elsewhere.test/a">away</a> <a href="tel:+90000">tel</a></p>'),
    { 'content/marks/m-alpha.svg': mark, 'src/shelf.js': "// fetch( and localStorage and document.cookie are not used here\n/* eval(1) */ document.addEventListener('DOMContentLoaded', function () { var s = 'http://www.w3.org/2000/svg'; });\n" });
  const { r } = verdict(change);
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.ok, true);
});

/* what a page may not hold */
refusal('an inline script', inBody('<script>alert(1)</script>'), /index\.html line \d+: inline <script> \(only the JSON-LD data block may be inline\)/);
refusal('an inline module script', inBody('<script type="module">import "x";</script>'), /inline <script>/);
refusal('a second JSON-LD block', inHead('<script type="application/ld+json">{"a":1}</script>'), /index\.html line \d+: a second JSON-LD block \(one is allowed\)/);
refusal('a JSON-LD block that is not JSON', index(t => sub(t, '{{{jsonLd}}}', '{oops')), /the JSON-LD block is not valid JSON/);
refusal('a <style> element', inHead('<style>body{margin:0}</style>'), /index\.html line \d+: <style> element/);
refusal('a style attribute', inBody('<p style="margin:0">x</p>'), /index\.html line \d+: style attribute on <p>/);
refusal('an inline event handler', inBody('<p onclick="alert(1)">x</p>'), /index\.html line \d+: onclick handler on <p>/);
refusal('an inline event handler in capitals', inBody('<p ONMOUSEOVER="alert(1)">x</p>'), /onmouseover handler on <p>/);
refusal('a data: address', inBody('<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">'), /index\.html line \d+: data: address in src/);
refusal('a blob: address', inBody('<a href="blob:https://x.test/1">x</a>'), /blob: address in href/);
refusal('a javascript: address', inBody('<a href="javascript:alert(1)">x</a>'), /javascript: address in href/);
refusal('a script from another origin', inHead('<script src="https://cdn.fixture.test/a.js" defer></script>'), /<script src="https:\/\/cdn\.fixture\.test\/a\.js"> loads from another origin/);
refusal('a style sheet from a protocol-relative address', inHead('<link rel="stylesheet" href="//cdn.fixture.test/a.css">'), /<link href="\/\/cdn\.fixture\.test\/a\.css"> loads from another origin/);
refusal('an image from another origin', inBody('<img src="http://x.test/a.png" alt="">'), /<img src="http:\/\/x\.test\/a\.png"> loads from another origin/);
refusal('an image set from another origin', inBody('<img src="plates/alpha.jpg" srcset="plates/alpha.jpg 1x, https://x.test/a.jpg 2x" alt="">'), /<img srcset="https:\/\/x\.test\/a\.jpg"> loads from another origin/);
refusal('a preconnect to another origin', inHead('<link rel="preconnect" href="https://fonts.example/">'), /<link href="https:\/\/fonts\.example\/"> loads from another origin/);
refusal('a prefetch of another origin', inHead('<link rel="prefetch" href="https://x.test/next">'), /loads from another origin/);
refusal('an icon from another origin', inHead('<link rel="icon" href="https://x.test/i.png">'), /loads from another origin/);
refusal('an iframe', inBody('<iframe src="privacy.html"></iframe>'), /<iframe> \(the policy's default-src 'none' blocks it\)/);
refusal('a video', inBody('<video src="plates/alpha.jpg"></video>'), /<video> \(the policy's default-src 'none' blocks it\)/);
refusal('a web app manifest', inHead('<link rel="manifest" href="favicon.svg">'), /<link rel="manifest"> \(manifest-src falls back/);
refusal('a font preload', inHead('<link rel="preload" href="fonts/f.woff2" as="font" type="font/woff2" crossorigin>'), /index\.html line \d+: a font preload \(a browser refuses one on a page opened from disk/);
refusal('an id that appears twice on a page', inBody('<p id="twice">a</p><p id="twice">b</p>'), /index\.html line \d+: the id "twice" appears twice on this page \(first on line \d+\); an id must be unique/);
refusal('a page id that a work also has (the id of the book alpha)', inBody('<p id="alpha">x</p>'), /index\.html line \d+: the id "alpha" appears twice on this page/);
refusal('an id twice on the privacy page', file('src/privacy.html', sub(T['src/privacy.html'], '<main>', '<main><p id="x">a</p><p id="x">b</p>')), /privacy\.html line \d+: the id "x" appears twice on this page/);

/* where an address points */
refusal('a link that goes nowhere', inBody('<a href="nowhere.html">x</a>'), /index\.html line \d+: href "nowhere\.html" does not resolve \(no such file in the output\)/);
refusal('an image file that is missing', inBody('<img src="plates/nope.jpg" alt="">'), /src "plates\/nope\.jpg" does not resolve/);
refusal('an image set with a file that is missing', inBody('<img src="plates/alpha.jpg" srcset="plates/nope.jpg 2x" alt="">'), /srcset "plates\/nope\.jpg" does not resolve/);
refusal('a script file that is missing', inHead('<script src="nope.js" defer></script>'), /src "nope\.js" does not resolve/);
refusal('an #anchor that does not exist on the page', inBody('<a href="#nowhere">x</a>'), /href "#nowhere" does not resolve \(index\.html has no element with id nowhere\)/);
refusal('an #anchor that does not exist on another page', inBody('<a href="privacy.html#nowhere">x</a>'), /href "privacy\.html#nowhere" does not resolve \(privacy\.html has no element with id nowhere\)/);
refusal('an address that is not a valid address', inBody('<a href="%zz">x</a>'), /index\.html line \d+: href "%zz" is not a valid address/);
refusal('a relative address in the 404 page', file('src/404.html', sub(T['src/404.html'], 'href="/site.css"', 'href="site.css"')), /404\.html line \d+: href "site\.css" is relative, but 404\.html is served at any depth: start the address with \//);
refusal('a root-absolute link in the home page, which would not open from disk', inBody('<a href="/privacy">x</a>'), /index\.html line \d+: href "\/privacy" starts with \/, so the page would not open straight from disk/);
refusal('a root-absolute picture in the home page', inBody('<img src="/plates/alpha.jpg" alt="">'), /index\.html line \d+: src "\/plates\/alpha\.jpg" starts with \/, so the page would not open straight from disk/);
refusal('a root-absolute address in the privacy page', file('src/privacy.html', sub(T['src/privacy.html'], 'href="site.css"', 'href="/site.css"')), /privacy\.html line \d+: href "\/site\.css" starts with \//);
refusal('a root-absolute address in the style sheet', file('src/site.css', sub(CSS, 'url(fonts/f.woff2)', 'url(/fonts/f.woff2)')), /site\.css line 1: url\(\/fonts\/f\.woff2\) starts with \/, so the page would not open straight from disk/);
refusal('a mail address outside the markers', index(t => sub(t, '<!--email_off--><a href="mailto:{{site.contact}}">{{site.contact}}</a><!--/email_off-->', '<a href="mailto:{{site.contact}}">{{site.contact}}</a>')), /index\.html line \d+: a mail address in a <a> attribute, outside <!--email_off-->/);
refusal('a mail address in the text outside the markers', inBody('<p>write to hi@fixture.test</p>'), /index\.html line \d+: a mail address outside <!--email_off--> and <!--\/email_off-->/);

/* who is linked where */
refusal('a work on the shelf without its link', file('src/_book.html', sub(BOOK, '<a class="take" href="{{url}}">{{copy.takeOut}}</a>', '{{copy.takeOut}}')), /the book of alpha \(on the shelf\) needs exactly one <a class="take" href="https:\/\/alpha\.fixture\.test\/"> in its card, it has 0/);
refusal('a work on the shelf with two links', file('src/_book.html', sub(BOOK, '<span class="host">{{host}}</span></p>', '<a class="take" href="{{url}}">again</a></p>')), /the book of alpha \(on the shelf\) needs exactly one .* it has 2/);
refusal('a work on the shelf whose link goes elsewhere', file('src/_book.html', sub(BOOK, '<a class="take" href="{{url}}">', '<a class="take" href="https://elsewhere.test/">')), /the book of alpha \(on the shelf\) needs exactly one .* it has 0/);
refusal('a work on the shelf without a link in the catalogue', file('src/_row.html', sub(ROW, '<a href="{{url}}">{{title}}</a>', '{{title}}')), /the catalogue row of alpha \(on the shelf\) has no link to https:\/\/alpha\.fixture\.test\//);
refusal('a work that is not out yet with a link in its book', file('src/_book.html', sub(BOOK, '<p>{{copy.soonLine}} <span class="host">{{host}}</span></p>', '<p><a href="{{url}}">{{host}}</a></p>')), /index\.html line \d+: links to https:\/\/beta\.fixture\.test\/, but beta is not out yet \(status "soon"\)/);
refusal('a work that is not out yet with a link in the catalogue', file('src/_row.html', sub(ROW, '<span class="plain">{{title}}</span>', '<a href="{{url}}">{{title}}</a>')), /but beta is not out yet/);
refusal('a work that is not out yet with a link on the privacy page', file('src/privacy.html', sub(T['src/privacy.html'], '<p>{{copy.privacyBody}}</p>', '<p><a href="https://beta.fixture.test/start">beta</a></p>')), /privacy\.html line \d+: links to https:\/\/beta\.fixture\.test\/, but beta is not out yet/);
refusal('a work missing from the shelf', index(t => sub(t, '<ol id="shelf">\n{{#each works}}{{> book}}{{/each}}', '<ol id="shelf">\n{{#each works}}{{#if isLive}}{{> book}}{{/if}}{{/each}}')), /the shelf has 0 books for beta, it needs exactly one/);
refusal('a work missing from the catalogue', index(t => sub(t, '{{#each works}}{{> row}}{{/each}}', '{{#each works}}{{#if isLive}}{{> row}}{{/if}}{{/each}}')), /the catalogue has 0 rows for beta, it needs exactly one/);
refusal('a work twice on the shelf', index(t => sub(t, '{{#each works}}{{> book}}{{/each}}', '{{#each works}}{{> book}}{{> book}}{{/each}}')), /the shelf has 2 books for alpha/);
refusal('a shelf without its id', index(t => sub(t, '<ol id="shelf">', '<ol id="books">')), /index\.html: has no element with id="shelf"/);
refusal('a catalogue without its id', index(t => sub(t, '<ul id="catalogue">', '<ul id="list">')), /index\.html: has no element with id="catalogue"/);

/* what the output holds */
refusal('a placeholder left in a text file', file('public/notes.txt', 'see {{this}}\n'), /notes\.txt line 1: "\{\{" is left in the output/);
refusal('a work whose own text holds {{ (it would show as a placeholder nobody filled)', { 'content/works.json': JSON.stringify(WORKS_WITH(ws => { ws[0].title = 'Is {{this}} ok'; })) }, /index\.html line \d+: "\{\{" is left in the output/);
refusal('a placeholder left in the style sheet', file('src/site.css', CSS + '/* {{site.name}} */\n'), /site\.css line 5: "\{\{" is left in the output/);
refusal('a placeholder left in the script', file('src/shelf.js', "var x = '{{a}}';\n"), /shelf\.js line 1: "\{\{" is left/);
refusal('an em dash in a text file of the output', file('public/notes.txt', 'one ' + EM + ' two\n'), /notes\.txt line 1: holds an em dash/);
refusal('an em dash in the style sheet', file('src/site.css', CSS + '/* a ' + EM + ' b */\n'), /site\.css line 5: holds an em dash/);
refusal('an em dash in the script', file('src/shelf.js', '// a ' + EM + ' b\n'), /shelf\.js line 1: holds an em dash/);
refusal('a font that is missing', file('src/site.css', sub(CSS, 'fonts/f.woff2', 'fonts/missing.woff2')), /site\.css line 1: url\(fonts\/missing\.woff2\) names a file that is not in the output/);
refusal('a picture in the style sheet that is missing', file('src/site.css', CSS + 'a{background:url("plates/nope.jpg")}\n'), /site\.css line 5: url\(plates\/nope\.jpg\) names a file/);
refusal('a style sheet that imports another origin', file('src/site.css', '@import "https://x.test/a.css";\n' + CSS), /site\.css line 1: "https:\/\/x\.test\/a\.css" is another origin/);
refusal('a style sheet that loads from another origin', file('src/site.css', CSS + 'a{background:url(https://x.test/a.png)}\n'), /site\.css line 5: "https:\/\/x\.test\/a\.png" is another origin/);
refusal('a data: address in the style sheet', file('src/site.css', CSS + "a{background:url('data:image/gif;base64,AAAA')}\n"), /site\.css line 5: data: address/);
refusal('a script that fetches', file('src/shelf.js', "fetch('/x');\n"), /shelf\.js line 1: uses fetch\(\) \(docs\/CONTRACT\.md section 7 forbids it\)/);
refusal('a script that uses localStorage', file('src/shelf.js', "localStorage.setItem('a', 'b');\n"), /shelf\.js line 1: uses localStorage/);
refusal('a script that uses sessionStorage', file('src/shelf.js', "var a = 1;\nsessionStorage.a = 'b';\n"), /shelf\.js line 2: uses sessionStorage/);
refusal('a script that sets a cookie', file('src/shelf.js', "document.cookie = 'a=b';\n"), /shelf\.js line 1: uses document\.cookie/);
refusal('a script that makes a request', file('src/shelf.js', 'var x = new XMLHttpRequest();\n'), /uses XMLHttpRequest/);
refusal('a script that evaluates text', file('src/shelf.js', 'eval("1");\n'), /uses eval\(\)/);
refusal('a file that must not be published', file('public/content/x.txt', 'x\n'), /content\/x\.txt: must not be published/);
refusal('a Markdown file, wherever it lies', file('public/notes.md', 'x\n'), /notes\.md: must not be published/);
refusal('a Markdown file in a folder of its own', file('public/sub/deep/notes.md', 'x\n'), /sub\/deep\/notes\.md: must not be published/);
refusal('a Markdown file with its name in capitals', file('public/NOTES.MD', 'x\n'), /NOTES\.MD: must not be published/);

/* the pictures, and the host's files */
refusal('og.png of the wrong size', file('public/og.png', png(1200, 600)), /og\.png: is 1200 by 600 pixels, it must be 1200 by 630/);
refusal('an og.png that is missing', file('public/og.png', null), /og\.png: is missing from the output/);
refusal('an og.png that is not a PNG', file('public/og.png', 'not a picture\n'), /og\.png: is not a PNG picture/);
refusal('an apple-touch-icon.png of the wrong size', file('public/apple-touch-icon.png', png(181, 180)), /apple-touch-icon\.png: is 181 by 180 pixels, it must be 180 by 180/);
refusal('an apple-touch-icon.png that is missing', file('public/apple-touch-icon.png', null), /apple-touch-icon\.png: is missing from the output/);
refusal('a librarian picture of the wrong size', file('public/mascot.webp', webp('VP8X', 7920, 1050)), /mascot\.webp: is 7920 by 1050 pixels, it must be 7920 by 1056 \(30 by 3 cells of 264 by 352\)/);
refusal('a librarian picture of only two rows', file('public/mascot.webp', webp('VP8X', 7920, 704)), /mascot\.webp: is 7920 by 704 pixels, it must be 7920 by 1056/);
refusal('a librarian picture of one cell too many', file('public/mascot.webp', webp('VP8L', 8184, 1056)), /mascot\.webp: is 8184 by 1056 pixels, it must be 7920 by 1056/);
refusal('a librarian picture over 500 KB', file('public/mascot.webp', webp('VP8X', 7920, 1056, 510 * 1024)), /mascot\.webp: is 510\.0 KB, at most 500 KB/);
refusal('a librarian picture that is not a WebP', file('public/mascot.webp', png(12, 12)), /mascot\.webp: is not a WebP picture/);

test('the gate takes the real librarian picture, also when the style sheet names it, and nothing else of the gate changes for it', () => {
  const css = T['src/site.css'] + '.librarian-figure{background:url(mascot.webp) 0 0/3000% 300% no-repeat}\n';
  const { r } = verdict({ 'public/mascot.webp': fs.readFileSync(at('public/mascot.webp')), 'src/site.css': css });
  assert.deepStrictEqual(r.problems, []);
  assert.ok(r.ok && r.files.includes('mascot.webp'));
  const exact = verdict({ 'public/mascot.webp': webp('VP8X', 7920, 1056, 500 * 1024) });
  assert.deepStrictEqual(exact.r.problems, [], 'exactly 500 KB is allowed');
  const missing = verdict({ 'src/site.css': css });
  assert.ok(missing.r.problems.some(p => /url\(mascot\.webp\) names a file that is not in the output/.test(p)), 'a style sheet that names a missing picture is still refused');
});
refusal('a _headers line over 2000 characters', file('public/_headers', HEADERS + '/x\n  X-Long: ' + 'a'.repeat(2000) + '\n'), /_headers line \d+ is 2\d{3} characters long, at most 2000/);
refusal('more than 100 rules in _headers', file('public/_headers', HEADERS + Array.from({ length: 100 }, (_, i) => `/p${i}\n  X-R: ${i}\n`).join('')), /_headers has 106 rules, at most 100/);
refusal("'unsafe-inline' in the policy", file('public/_headers', sub(HEADERS, "style-src 'self'", "style-src 'self' 'unsafe-inline'")), /_headers: the policy holds 'unsafe-inline' \(in style-src\)/);
refusal("'unsafe-eval' in the policy", file('public/_headers', sub(HEADERS, "script-src 'self'", "script-src 'self' 'unsafe-eval'")), /_headers: the policy holds 'unsafe-eval' \(in script-src\)/);
refusal('a host of another origin in the policy', file('public/_headers', sub(HEADERS, "script-src 'self'", "script-src 'self' https://static.cloudflareinsights.com")), /_headers: the policy names https:\/\/static\.cloudflareinsights\.com in script-src, a source other than 'self'/);
refusal('data: in the policy', file('public/_headers', sub(HEADERS, "img-src 'self'", "img-src 'self' data:")), /the policy names data: in img-src/);
refusal('a _headers without a policy', file('public/_headers', HEADERS.split('\n').filter(l => !/Content-Security-Policy/.test(l)).join('\n')), /_headers sets no Content-Security-Policy/);
refusal('a missing _headers', file('public/_headers', null), /_headers: is missing from the output/);
refusal('a malformed ads.txt line', file('public/ads.txt', ADS + 'this is not a record\n'), /ads\.txt line \d+ is malformed \(a record has 3 or 4 fields.*\): this is not a record/);
refusal('an ads.txt that is a web page', file('public/ads.txt', '<!doctype html><html><body>x</body></html>\n'), /ads\.txt line 1 is malformed/);
refusal('an ads.txt record that is neither DIRECT nor RESELLER', file('public/ads.txt', ADS + 'a.example.com, 123, MAYBE\n'), /ads\.txt line \d+ is malformed \(the third field must be DIRECT or RESELLER\)/);
refusal('an AdSense line that was not filled in', file('public/ads.txt', ADS + 'google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0\n'), /ads\.txt line \d+ is malformed \(a google\.com account id is "pub-" and 16 digits\)/);
refusal('a missing ads.txt', file('public/ads.txt', null), /ads\.txt: is missing from the output/);
refusal('a wrangler.jsonc with another name', file('wrangler.jsonc', sub(WRANGLER, '"name": "mxaworks"', '"name": "other"')), /wrangler\.jsonc: name must be "mxaworks" \(it is "other"\)/);
refusal('a wrangler.jsonc that serves another folder', file('wrangler.jsonc', sub(WRANGLER, '"./dist"', '"./public"')), /wrangler\.jsonc: assets\.directory must be "\.\/dist" \(it is "\.\/public"\)/);
refusal('a wrangler.jsonc without the 404 page', file('wrangler.jsonc', sub(WRANGLER, '404-page', 'single-page-application')), /wrangler\.jsonc: assets\.not_found_handling must be "404-page"/);
refusal('a wrangler.jsonc with no assets', file('wrangler.jsonc', '{ "name": "mxaworks" }\n'), /wrangler\.jsonc: assets\.directory must be "\.\/dist" \(it is undefined\)/);
refusal('a wrangler.jsonc that cannot be read', file('wrangler.jsonc', '{ "name": '), /wrangler\.jsonc: cannot be read/);
refusal('a missing wrangler.jsonc', file('wrangler.jsonc', null), /wrangler\.jsonc: is missing/);
refusal('a wrangler.jsonc without html_handling', file('wrangler.jsonc', sub(WRANGLER, '"html_handling": "auto-trailing-slash", ', '')), /wrangler\.jsonc: assets\.html_handling must be "auto-trailing-slash" \(it is undefined\), or privacy\.html could be served at \/privacy\//);
refusal('a wrangler.jsonc that adds a slash to every page', file('wrangler.jsonc', sub(WRANGLER, '"auto-trailing-slash"', '"force-trailing-slash"')), /wrangler\.jsonc: assets\.html_handling must be "auto-trailing-slash" \(it is "force-trailing-slash"\)/);

/* the build itself */
refusal('a problem the build reports', file('content/works.json', '[{"id":"x"}]'), /^build: works\.json entry 1 \(x\): .*is missing/);
refusal('a template the build cannot read', index(t => sub(t, '{{copy.skipLink}}', '{{copy.nope}}')), /^build: src\/index\.html line \d+: nothing is called copy\.nope/);
refusal('a public file that clashes with a generated one', file('public/works.css', 'a{}\n'), /^build: two sources want to write works\.css/);

test('the gate names the files that are missing from a built folder: the pages, the style sheets, robots.txt, sitemap.xml and above all 404.html', () => withFixture({}, fx => {
  const r = build({ root: fx.dir, out: 'dist-x' });
  assert.ok(r.ok, r.problems.join('\n'));
  assert.deepStrictEqual(dist.gate(fx.dir, r.out), []);
  for (const f of ['404.html', 'index.html', 'privacy.html', 'site.css', 'works.css', 'robots.txt', 'sitemap.xml']) {
    const copy = path.join(fx.dir, 'dist-y'); fs.rmSync(copy, { recursive: true, force: true }); fs.cpSync(r.out, copy, { recursive: true });
    fs.rmSync(path.join(copy, f));
    const problems = dist.gate(fx.dir, copy);
    assert.ok(problems.some(p => p.startsWith(f + ': is missing from the output')), `${f}: ${problems.join('; ')}`);
  }
  const copy = path.join(fx.dir, 'dist-y'); fs.rmSync(path.join(copy, '404.html'), { force: true });
  assert.ok(dist.gate(fx.dir, copy).includes('404.html: is missing from the output (an unknown address would get no page)'));
}));

test('the gate finds an em dash and a placeholder in a built page, which the build\'s own text never lets in', () => withFixture({}, fx => {
  const r = build({ root: fx.dir, out: 'dist-x' });
  assert.ok(r.ok, r.problems.join('\n'));
  fs.appendFileSync(path.join(r.out, 'index.html'), '<!-- a ' + EM + ' b -->\n<!-- {{ -->\n');
  const problems = dist.gate(fx.dir, r.out);
  assert.ok(problems.some(p => /^index\.html line \d+: holds an em dash/.test(p)), problems.join('; '));
  assert.ok(problems.some(p => /^index\.html line \d+: "\{\{" is left in the output/.test(p)), problems.join('; '));
}));

/* ------------------------------------------------------------------------------------------------ draft, refusals, the command line */
test('--draft writes the folder anyway and marks it; a problem of the build itself writes nothing even then', () => {
  const draft = verdict(inBody('<script>alert(1)</script>'), { draft: true });
  assert.strictEqual(draft.r.ok, false); assert.strictEqual(draft.r.draft, true);
  assert.ok(draft.wrote && draft.marker, 'dist/ and the marker exist');
  assert.ok(draft.r.problems.some(p => /inline <script>/.test(p)));
  assert.ok(draft.r.files.includes('index.html') && draft.r.files.includes(dist.DRAFT_FILE));
  assert.deepStrictEqual(draft.stage, []);
  withFixture(inBody('<script>alert(1)</script>'), fx => {
    const r = dist.makeDist({ root: fx.dir, draft: true });
    const marker = fx.read('dist/' + dist.DRAFT_FILE);
    assert.match(marker, /^This folder was built with --draft while the release gate was failing\. Never publish it\./);
    for (const p of r.problems) assert.ok(marker.includes('- ' + p), 'the marker lists: ' + p);
  });
  const broken = verdict(file('content/works.json', '[{"id":"x"}]'), { draft: true });
  assert.strictEqual(broken.r.ok, false); assert.strictEqual(broken.r.draft, false); assert.strictEqual(broken.wrote, false);
  const clean = verdict({}, { draft: true });
  assert.strictEqual(clean.r.ok, true); assert.strictEqual(clean.r.draft, false); assert.strictEqual(clean.marker, false, 'a draft that passes has no marker');
});

test('a refused run writes nothing and leaves the dist/ that was there exactly as it was; a good run replaces it', () => withFixture({}, fx => {
  assert.strictEqual(dist.makeDist({ root: fx.dir }).ok, true);
  const before = fs.readFileSync(path.join(fx.dir, 'dist', 'index.html'));
  fx.put('dist/stale.txt', 'left over from an older build\n');
  fx.put('src/index.html', sub(T['src/index.html'], '<header>', '<header><script>alert(1)</script>'));
  const bad = dist.makeDist({ root: fx.dir });
  assert.strictEqual(bad.ok, false);
  assert.ok(fx.exists('dist/stale.txt') && fs.readFileSync(path.join(fx.dir, 'dist', 'index.html')).equals(before), 'dist/ was touched by a refused run');
  assert.deepStrictEqual(fs.readdirSync(fx.dir).filter(f => f.startsWith('dist-stage-')), []);
  fx.put('src/index.html', T['src/index.html']);
  assert.strictEqual(dist.makeDist({ root: fx.dir }).ok, true);
  assert.ok(!fx.exists('dist/stale.txt'), 'a good run replaces the whole folder');
}));

test('makeDist takes only a folder inside the project whose name starts with dist', () => withFixture({}, fx => {
  for (const bad of ['..', '.', 'tests', 'src', 'public', 'content/x', '../dist', path.join(fx.dir, '..', 'dist')]) assert.throws(() => dist.makeDist({ root: fx.dir, out: bad }), /refusing to use .* as the output/, bad);
  assert.strictEqual(dist.makeDist({ root: fx.dir, out: 'dist-elsewhere' }).ok, true);
  assert.ok(fx.exists('dist-elsewhere/index.html') && !fx.exists('dist'));
}));

const cli = (fx, ...args) => spawnSync(process.execPath, [at('tools/make-dist.js'), '--root', fx.dir, ...args], { encoding: 'utf8' });
test('the command: exit 0 with the list of files for a good project, exit 1 with every problem for a refused one', () => {
  withFixture({}, fx => {
    const r = cli(fx);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /\n\d+ files, [\d.]+ KB, written to dist\n$/);
    for (const f of ['index.html', '_headers', 'og.png']) assert.match(r.stdout, new RegExp('\\d  ' + f + '\\n'));
    assert.strictEqual(r.stderr, '');
  });
  withFixture(Object.assign(inBody('<script>alert(1)</script><p style="x">y</p>'), { 'public/og.png': png(10, 10) }), fx => {
    const r = cli(fx);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /the release gate says no, so nothing was written/);
    for (const rx of [/inline <script>/, /style attribute on <p>/, /og\.png: is 10 by 10 pixels/]) assert.match(r.stderr, rx);
    assert.strictEqual(r.stdout, ''); assert.ok(!fx.exists('dist'));
  });
});

test('the command with --draft: exit 0 with a DRAFT warning and the marker when the gate fails; exit 1 when the build itself fails', () => {
  withFixture(inBody('<script>alert(1)</script>'), fx => {
    const r = cli(fx, '--draft');
    assert.strictEqual(r.status, 0);
    assert.match(r.stderr, /make-dist: DRAFT\. The gate failed, so dist must not be published/);
    assert.match(r.stdout, /\(DRAFT\)\n$/);
    assert.ok(fx.exists('dist/' + dist.DRAFT_FILE));
  });
  withFixture(file('content/works.json', '[{"id":"x"}]'), fx => {
    const r = cli(fx, '--draft');
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /the build refuses, so nothing was written/);
    assert.match(r.stderr, /the build itself refused, and tools\/build\.js writes nothing then/);
    const plain = cli(fx);
    assert.strictEqual(plain.status, 1);
    assert.match(plain.stderr, /the build refuses, so nothing was written/);
    assert.ok(!/--draft cannot help/.test(plain.stderr) && !/the release gate says no/.test(plain.stderr), 'a refused build is not blamed on the gate');
    assert.ok(!fx.exists('dist'));
  });
  withFixture({}, fx => {
    const r = cli(fx, '--out', 'tests');
    assert.strictEqual(r.status, 1); assert.match(r.stderr, /refusing to use .* as the output/);
  });
});

/* ------------------------------------------------------------------------------------------------ the tools */
test('serve.js builds the project and serves it like the host: an address is printed, the policy is applied, /privacy and the 404 page work, and killing it ends it', async () => {
  const fx = fixture();
  const child = spawn(process.execPath, [at('tools/serve.js'), '--root', fx.dir], { cwd: ROOT });
  let out = '', err = '';
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
  try {
    const url = await until(() => { const m = /open (http:\/\/127\.0\.0\.1:\d+)\//.exec(out); return m && m[1]; }, 20000).catch(e => { throw new Error(e.message + '\nstdout: ' + out + '\nstderr: ' + err); });
    const get = p => new Promise((resolve, reject) => http.get(url + p, res => { let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body })); }).on('error', reject));
    const home = await get('/');
    assert.strictEqual(home.status, 200); assert.ok(home.body.includes('<ol id="shelf">'));
    assert.strictEqual(home.headers['content-security-policy'], POLICY);
    assert.strictEqual((await get('/privacy')).status, 200);
    const lost = await get('/no/such/page');
    assert.strictEqual(lost.status, 404); assert.ok(lost.body.includes('No item at this call number'));
    assert.match(out, /serve: \d+ files built into dist-serve-\d+/);
    assert.match(out, /\(Ctrl\+C stops it\)/);
    const ended = new Promise(resolve => child.on('exit', resolve));
    child.kill();
    await Promise.race([ended, new Promise((_, reject) => setTimeout(() => reject(new Error('serve.js did not end when killed')), 5000))]);
  } finally { if (child.exitCode === null) child.kill(); fx.cleanup(); }
});

test('serve.js says what stops the build and exits 1 without serving anything', () => withFixture({ 'src/404.html': null }, fx => {
  const r = spawnSync(process.execPath, [at('tools/serve.js'), '--root', fx.dir], { encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /serve: the site does not build, so nothing is served\./);
  assert.match(r.stderr, /src\/404\.html is missing/);
  assert.ok(!/open http/.test(r.stdout));
}));

/* ------------------------------------------------------------------------------------------------ housekeeping and the real site */
test('the files of the shell hold no em dash, no carriage return and no byte order mark, and end with a newline', () => {
  const mine = ['public/_headers', 'public/ads.txt', 'tools/make-dist.js', 'tools/serve.js', 'tools/make-og.js', 'tests/shell.test.js', 'tests/build.test.js', 'tests/e2e/shell.e2e.js', 'tests/shot.js', 'tests/run.js', '.node-version'];
  for (const f of mine) {
    const t = text(f);
    assert.ok(!t.includes(EM), f + ' holds an em dash');
    assert.ok(!t.includes('\r'), f + ' has a carriage return');
    assert.ok(t.charCodeAt(0) !== 0xfeff, f + ' starts with a byte order mark');
    assert.ok(t.endsWith('\n'), f + ' does not end with a newline');
  }
});

test('the real site passes the release gate (the whole thing: build, then every check)', () => {
  const r = dist.makeDist({ out: 'dist-shell-gate-' + process.pid });
  try { assert.deepStrictEqual(r.problems, []); assert.strictEqual(r.ok, true); }
  finally { fs.rmSync(at('dist-shell-gate-' + process.pid), { recursive: true, force: true }); }
});

run();
