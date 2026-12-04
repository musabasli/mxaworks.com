#!/usr/bin/env node
// Builds the site: the words and the works in content/ plus the templates in src/ become plain files in dist/.
// Node's own modules only. Nothing is fetched, and the same input always gives the same bytes.
//
//   node tools/build.js                 build into dist/
//   node tools/build.js --out folder    build into another folder inside the project
//   node tools/build.js --check         validate content/ and the templates, write nothing
//
// What goes in:
//   content/site.json     the site's own facts and every sentence of the pages (see docs/CONTRACT.md)
//   content/works.json    the works. One entry per work: adding a work is adding one entry here.
//   content/marks/*.svg   one small mark per work, as plain SVG
//   content/plates/*      one picture per work (optional)
//   src/index.html, src/privacy.html, src/404.html, src/_*.html (partials), src/site.css, src/shelf.js
//   public/**             files copied as they are (_headers, ads.txt, fonts, icons)
// What comes out, in dist/: index.html, privacy.html, 404.html, site.css, shelf.js, works.css (made from the works'
// colours, because the pages may carry no style attribute), plates/, robots.txt, sitemap.xml and the public files.
'use strict';
const fs = require('fs');
const path = require('path');
const { render } = require('./template');

const PROJECT = path.join(__dirname, '..');
/* the lettering a spine may ask for; src/site.css has one .f-<name> rule for each */
const FACES = ['house', 'typed', 'pixel', 'round', 'candy', 'slab'];
/* letters a lettering's font files do not have (a browser would draw them in some other font); a test checks this list in Chromium */
const FACE_LACKS = { candy: 'ĞğİŞş' };
/* The small ornament under a spine's title, one per lettering, so it suits the letters it stands under. Drawn here, not in
   a work's entry: 24 by 24, currentColor (the spine's ink). The style sheet leaves it out on a spine that is too short. */
const ORNAMENT = shapes => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="currentColor">${shapes}</g></svg>`;
const ORNAMENTS = {
  house: ORNAMENT('<path d="M12 2.5L16.5 12L12 21.5L7.5 12z"/><circle cx="3.4" cy="12" r="1.7"/><circle cx="20.6" cy="12" r="1.7"/>'),
  typed: ORNAMENT('<rect x="10.8" y="2.5" width="2.4" height="19" rx="1.2"/><rect x="10.8" y="2.5" width="2.4" height="19" rx="1.2" transform="rotate(60 12 12)"/><rect x="10.8" y="2.5" width="2.4" height="19" rx="1.2" transform="rotate(120 12 12)"/>'),
  pixel: ORNAMENT('<rect x="9.5" y="2" width="5" height="5"/><rect x="2" y="9.5" width="5" height="5"/><rect x="17" y="9.5" width="5" height="5"/><rect x="9.5" y="17" width="5" height="5"/><rect x="10" y="10" width="4" height="4"/>'),
  round: ORNAMENT('<circle cx="12" cy="6.6" r="4.1"/><circle cx="6.6" cy="12" r="4.1"/><circle cx="17.4" cy="12" r="4.1"/><circle cx="12" cy="17.4" r="4.1"/>'),
  candy: ORNAMENT('<path d="M12 1.8L14.7 8.6L22 9.1L16.4 13.8L18.2 20.9L12 17L5.8 20.9L7.6 13.8L2 9.1L9.3 8.6z"/>'),
  slab: ORNAMENT('<path d="M12 1.5C12.9 8.2 15.8 11.1 22.5 12C15.8 12.9 12.9 15.8 12 22.5C11.1 15.8 8.2 12.9 1.5 12C8.2 11.1 11.1 8.2 12 1.5z"/>'),
};
/* ids the page uses itself: a work may not take one, nor one whose card heading (id-title) would clash */
const RESERVED_IDS = ['shelf', 'catalogue', 'desk'];
const TITLE_MAX = 28;
const STATUSES = ['shelf', 'soon'];
const PAGES = ['index.html', 'privacy.html', '404.html'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const EM_DASH = String.fromCharCode(0x2014);

const isText = v => typeof v === 'string' && v.trim().length > 0;
/* a date that exists: 2026-02-30 and 2026-13-01 are refused */
const realDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const readJson = file => {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`${path.basename(file)} is missing`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${path.basename(file)} is not valid JSON: ${e.message}`); }
};

/* every text in an object tree, with where it sits: [['works[0].title', 'NPClone'], ...] */
function texts(value, where, out = []) {
  if (typeof value === 'string') out.push([where, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => texts(v, `${where}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) texts(v, where ? `${where}.${k}` : k, out);
  return out;
}

/* What is wrong with a mark file (empty text when nothing is). A mark goes into the page as it is, so this is a list of
   what it MAY hold, not of what it may not: one <svg> of plain shapes, painted with currentColor or with plain #rrggbb
   colours (a mark is the emblem on its book's paper disc and may wear its work's own colours). Anything else (an image,
   a frame, a link, an id, text, a named colour, a url, a tag that closes part of the page) is refused. */
const MARK_TAGS = ['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon'];
const MARK_ATTRS = ['viewBox', 'xmlns', 'aria-hidden', 'focusable', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'fill-rule', 'clip-rule', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points'];
function markProblem(svg) {
  if (!/^\s*<svg[\s>]/.test(svg)) return 'does not start with <svg';
  if (!/^\s*<svg\b[^>]*\sviewBox="[\d.\s-]+"/.test(svg)) return 'has no viewBox';
  /* an emblem is a small square drawing of a few flat colours (docs/CONTRACT.md section 12) */
  const box = /^\s*<svg\b[^>]*\sviewBox="([\d.\s-]+)"/.exec(svg)[1].trim(), side = box.split(/\s+/).map(Number);
  if (side.length !== 4 || side[0] !== 0 || side[1] !== 0 || !(side[2] > 0) || side[2] !== side[3]) return `needs a square viewBox that starts at 0 0 (like "0 0 100 100"), not "${box}"`;
  if (svg.length > 4200) return `is ${svg.length} characters, at most 4200: an emblem is a small drawing`;
  if (!/<\/svg>\s*$/.test(svg)) return 'does not end with </svg>';
  if (/<!|<\?/.test(svg)) return 'may carry no comment, doctype or processing instruction';
  const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+\s*=\s*"[^"<>]*")*)\s*(\/?)>/g;
  const paints = new Set();
  let depth = 0, roots = 0, last = 0, m;
  while ((m = TAG.exec(svg))) {
    if (svg.slice(last, m.index).trim()) return 'holds text or broken markup between its shapes';
    last = TAG.lastIndex;
    const [, close, name, attrs, selfClose] = m;
    if (!MARK_TAGS.includes(name)) return `may hold only plain shapes (${MARK_TAGS.join(', ')}), not <${name}>`;
    if (close) { if (--depth < 0) return 'closes a tag it never opened'; continue; }
    if (name === 'svg' && roots++) return 'may hold only one <svg>';
    if (name !== 'svg' && depth < 1) return 'has a shape outside its <svg>';
    for (const a of attrs.matchAll(/\s+([\w:-]+)\s*=\s*"([^"<>]*)"/g)) {
      if (!MARK_ATTRS.includes(a[1])) return `may not carry the attribute ${a[1]}`;
      if (/url\(|javascript:|&/i.test(a[2])) return `has a value it may not carry in ${a[1]}`;
      if ((a[1] === 'fill' || a[1] === 'stroke') && !/^(currentColor|none|#[0-9a-f]{6})$/.test(a[2])) return `must draw with currentColor or a #rrggbb colour (six lower-case hex digits), not ${a[1]}="${a[2]}"`;
      if ((a[1] === 'fill' || a[1] === 'stroke') && a[2] !== 'none') paints.add(a[2]);
    }
    if (!selfClose) depth++;
  }
  if (svg.slice(last).trim()) return 'holds text or broken markup after its last shape';
  if (depth !== 0) return 'has a tag that is never closed';
  if (paints.size > 5) return `paints with ${paints.size} colours (${[...paints].join(', ')}), at most five`;
  return '';
}

/* load and check everything in content/. Returns { site, works, marks, problems }. */
function loadContent(root) {
  const dir = path.join(root, 'content');
  const problems = [];
  const bad = (where, why) => problems.push(`${where}: ${why}`);
  let site = {}, works = [];
  try { site = readJson(path.join(dir, 'site.json')); } catch (e) { problems.push(e.message); }
  try { works = readJson(path.join(dir, 'works.json')); } catch (e) { problems.push(e.message); }
  if (!site || typeof site !== 'object' || Array.isArray(site)) { bad('site.json', 'must be one object'); site = {}; }
  if (!Array.isArray(works)) { bad('works.json', 'must be a list of works'); works = []; }

  // the site
  for (const k of ['name', 'by', 'city', 'description']) if (!isText(site[k])) bad(`site.json ${k}`, 'is missing');
  if (!/^https:\/\/[a-z0-9.-]+$/.test(site.url || '')) bad('site.json url', 'must be https://host with no path and no slash at the end');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(site.contact || '')) bad('site.json contact', 'must be a mail address');
  if (!/^[a-z]{2}$/.test(site.lang || '')) bad('site.json lang', 'must be a two-letter language code');
  if (!realDate(site.updated)) bad('site.json updated', 'must be a real date like 2026-11-30');
  if (isText(site.description) && site.description.length > 160) bad('site.json description', `is ${site.description.length} characters, at most 160`);
  if (!site.copy || typeof site.copy !== 'object' || Array.isArray(site.copy)) { bad('site.json copy', 'must be an object of sentences'); site.copy = {}; }
  for (const [k, v] of Object.entries(site.copy)) if (!isText(v)) bad(`site.json copy.${k}`, 'must be a non-empty text');

  // the works
  const marks = {};
  const ids = new Set(), numbers = new Set();
  let featured = 0;
  works.forEach((w, i) => {
    const at = `works.json entry ${i + 1}${w && isText(w.id) ? ' (' + w.id + ')' : ''}`;
    if (!w || typeof w !== 'object' || Array.isArray(w)) return bad(at, 'must be an object');
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(w.id || '')) bad(at, 'id must be lower-case letters, digits and hyphens, starting with a letter');
    else if (RESERVED_IDS.includes(w.id) || /-title$/.test(w.id)) bad(at, `this id is used by the page itself (${RESERVED_IDS.join(', ')} and names that end in -title are taken)`);
    else if (ids.has(w.id)) bad(at, 'this id is used twice'); else ids.add(w.id);
    if (!Number.isInteger(w.no) || w.no < 1 || w.no > 999) bad(at, 'no must be a whole number from 1 to 999');
    else if (numbers.has(w.no)) bad(at, `no ${w.no} is used twice`); else numbers.add(w.no);
    const cap = (k, max) => { if (!isText(w[k])) bad(at, `${k} is missing`); else if (w[k].length > max) bad(at, `${k} is ${w[k].length} characters, at most ${max}`); };
    cap('kind', 60); cap('line', 90);
    if (!isText(w.title)) bad(at, 'title is missing'); else if ([...w.title].length > TITLE_MAX) bad(at, `title is ${[...w.title].length} characters, at most ${TITLE_MAX}`);
    /* an own entry of the table only: a face called "constructor" or "__proto__" is an unknown lettering, not a list of letters */
    const lacks = w.spine && typeof w.spine === 'object' && Object.prototype.hasOwnProperty.call(FACE_LACKS, w.spine.face) ? FACE_LACKS[w.spine.face] : '';
    if (isText(w.title) && lacks) { const miss = [...new Set([...w.title].filter(ch => lacks.includes(ch)))]; if (miss.length) bad(at, `the lettering ${w.spine.face} has no ${miss.join(' ')}: pick another spine.face for this title`); }
    const list = (k, min, max, each) => {
      if (!Array.isArray(w[k]) || w[k].length < min || w[k].length > max) return bad(at, `${k} must be a list of ${min} to ${max} texts`);
      w[k].forEach((s, j) => { if (!isText(s)) bad(at, `${k}[${j}] is empty`); else if (s.length > each) bad(at, `${k}[${j}] is ${s.length} characters, at most ${each}`); });
    };
    list('about', 1, 3, 320); list('notes', 0, 4, 60); list('subjects', 1, 3, 40);
    if (!STATUSES.includes(w.status)) bad(at, `status must be one of ${STATUSES.join(', ')}`);
    let url = null;
    try { url = new URL(w.url); } catch (e) { /* reported below */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password || /[?#\s]/.test(w.url) || url.href !== w.url) bad(at, 'url must be an https address written the way a browser writes it: lower-case host, no user name, no query, no #, no spaces, no quotes or angle brackets');
    if (w.since !== undefined && w.since !== null && !realDate(w.since)) bad(at, 'since must be a real date like 2026-11-29');
    else if (w.status === 'shelf' && !realDate(w.since)) bad(at, 'a work on the shelf needs since, a real date like 2026-11-29');
    if (!Number.isInteger(w.year) || w.year < 2000 || w.year > 2100) bad(at, 'year must be a year');
    const sp = w.spine;
    if (!sp || typeof sp !== 'object') bad(at, 'spine is missing');
    else {
      for (const k of ['cover', 'ink', 'band']) if (!/^#[0-9a-f]{6}$/.test(sp[k] || '')) bad(at, `spine.${k} must be a colour like #1f2a5c (six lower-case hex digits)`);
      if (!FACES.includes(sp.face)) bad(at, `spine.face must be one of ${FACES.join(', ')}`);
      if (typeof sp.w !== 'number' || sp.w < 0.7 || sp.w > 1.4) bad(at, 'spine.w must be a number from 0.7 to 1.4');
      if (typeof sp.h !== 'number' || sp.h < 0.7 || sp.h > 1.1) bad(at, 'spine.h must be a number from 0.7 to 1.1');
    }
    if (!/^[a-z][a-z0-9-]*$/.test(w.mark || '')) bad(at, 'mark must name a file in content/marks (without .svg)');
    else {
      const f = path.join(dir, 'marks', w.mark + '.svg');
      if (!fs.existsSync(f)) bad(at, `content/marks/${w.mark}.svg does not exist`);
      else { const svg = fs.readFileSync(f, 'utf8').trim(); const why = markProblem(svg); if (why) bad(at, `content/marks/${w.mark}.svg ${why}`); else marks[w.mark] = svg; }
    }
    if (w.plate !== undefined && w.plate !== null) {
      const p = w.plate;
      if (typeof p !== 'object' || !/^[a-z0-9-]+\.(jpg|webp|png)$/.test(p.file || '')) bad(at, 'plate.file must be a .jpg, .webp or .png name in content/plates');
      else if (!fs.existsSync(path.join(dir, 'plates', p.file))) bad(at, `content/plates/${p.file} does not exist`);
      if (!p || !Number.isInteger(p.w) || !Number.isInteger(p.h) || p.w < 1 || p.h < 1) bad(at, 'plate.w and plate.h must be the picture size in pixels');
      if (!p || !isText(p.alt) || p.alt.length > 200) bad(at, 'plate.alt must say what the picture shows, in at most 200 characters');
    }
    if (w.featured === true) { featured++; if (w.status !== 'shelf') bad(at, 'only a work on the shelf can be featured'); }
    else if (w.featured !== undefined && w.featured !== false) bad(at, 'featured must be true or false');
  });
  if (featured > 1) problems.push('works.json: at most one work may be featured');
  if (works.length > 20) problems.push('works.json: more than 20 works; the number words in tools/build.js end at twenty');

  for (const [where, s] of texts(site, 'site.json').concat(texts(works, 'works.json'))) {
    if (s.includes(EM_DASH)) bad(where, 'holds an em dash');
    if (s !== s.normalize('NFC')) bad(where, 'is not in normal form (NFC); retype the accented letters');
    if (/[\u0000-\u0008\u000b-\u001f]/.test(s)) bad(where, 'holds a control character');
  }
  return { site, works, marks, problems };
}

const pad3 = n => String(n).padStart(3, '0');
function dateWords(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { long: `${d} ${MONTHS[m - 1]} ${y}`, stamp: `${d} ${MONTHS[m - 1].slice(0, 3).toUpperCase()} ${y}` };
}
/* the address as a person would say it: host and path, no https://, no slash at the end */
const spoken = url => { const u = new URL(url); let p = u.pathname; try { p = decodeURI(p); } catch (e) { /* keep it as written */ } return (u.host + p).replace(/\/$/, ''); };

/* what the templates see (docs/CONTRACT.md lists every name) */
function viewModel({ site, works, marks }) {
  const sorted = works.slice().sort((a, b) => b.no - a.no);   // newest first: the order on the page and of the Tab key
  const list = sorted.map(w => {
    const since = w.since ? dateWords(w.since) : null;
    return {
      id: w.id, no: w.no, no3: pad3(w.no), title: w.title, kind: w.kind, line: w.line,
      about: w.about.map(text => ({ text })),
      notes: w.notes.map(text => ({ text })), hasNotes: w.notes.length > 0,
      subjects: w.subjects.map((text, i) => ({ n: i + 1, text })),
      url: w.url, host: spoken(w.url),
      isLive: w.status === 'shelf', isSoon: w.status === 'soon', status: w.status,
      hasSince: !!since, sinceIso: w.since || '', sinceLong: since ? since.long : '', sinceStamp: since ? since.stamp : '',
      year: w.year,
      wClass: 'w-' + w.id, fClass: 'f-' + w.spine.face,
      markSvg: marks[w.mark], ornamentSvg: ORNAMENTS[w.spine.face],
      hasPlate: !!w.plate,
      plate: w.plate ? { src: 'plates/' + w.plate.file, w: w.plate.w, h: w.plate.h, alt: w.plate.alt } : { src: '', w: 0, h: 0, alt: '' },
      featured: w.featured === true,
    };
  });
  const live = list.filter(w => w.isLive);
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'WebSite', name: site.name, url: site.url + '/', description: site.description, inLanguage: site.lang,
    author: { '@type': 'Person', name: site.by, address: { '@type': 'PostalAddress', addressLocality: site.city } },
  }).replace(/</g, '\\u003c');
  return {
    site: { name: site.name, by: site.by, city: site.city, url: site.url, host: new URL(site.url).host, contact: site.contact, lang: site.lang, description: site.description, updated: site.updated, updatedLong: dateWords(site.updated).long },
    copy: site.copy,
    works: list,
    count: list.length, countWord: NUMBER_WORDS[list.length], liveCount: live.length, liveCountWord: NUMBER_WORDS[live.length],
    hasWorks: list.length > 0, hasSoon: list.some(w => w.isSoon),
    firstFeatured: list.length > 0 && list[0].featured,   // the first book carries the flag: the pile gives it room under the librarian
    jsonLd,
  };
}

/* Stand-in models that switch on every {{#if}} and {{#unless}} branch a template can have, alone and inside each
   other: one work for every mix of on the shelf or not, with a picture or not, with notes or not, featured or not,
   with a date or not. The page-wide switches are tried in every mix too: works that are all on the shelf (nothing is
   "soon"), works of which none is out yet (nothing is live), both kinds together, and no work at all. */
function everyBranch(model) {
  const base = model.works[0] || { id: 'sample', no: 1, no3: '001', title: 'Sample', kind: 'A sample', line: 'A sample line.', about: [{ text: 'A sample.' }], subjects: [{ n: 1, text: 'Samples' }], url: 'https://example.org/', host: 'example.org', status: 'shelf', year: 2026, wClass: 'w-sample', fClass: 'f-house', markSvg: '<svg viewBox="0 0 1 1"></svg>', ornamentSvg: ORNAMENTS.house };
  const works = [];
  for (let bits = 0; bits < 32; bits++) {
    const live = !!(bits & 1), plate = !!(bits & 2), notes = !!(bits & 4), featured = !!(bits & 8), since = !!(bits & 16);
    works.push(Object.assign({}, base, {
      id: 'sample-' + bits, isLive: live, isSoon: !live, status: live ? 'shelf' : 'soon',
      hasSince: since, sinceIso: since ? '2026-01-01' : '', sinceLong: since ? '1 January 2026' : '', sinceStamp: since ? '1 JAN 2026' : '',
      notes: notes ? [{ text: 'A note' }] : [], hasNotes: notes,
      hasPlate: plate, plate: plate ? { src: 'plates/sample.jpg', w: 600, h: 480, alt: 'A sample picture' } : { src: '', w: 0, h: 0, alt: '' },
      featured,
    }));
  }
  const word = n => NUMBER_WORDS[n] || String(n);
  const tried = (label, list) => { const live = list.filter(w => w.isLive).length; return [label, Object.assign({}, model, { works: list, count: list.length, countWord: word(list.length), liveCount: live, liveCountWord: word(live), hasWorks: list.length > 0, hasSoon: list.some(w => w.isSoon), firstFeatured: list.length > 0 && list[0].featured === true })]; };
  return [
    tried('a work of every kind', works.slice(8).concat(works.slice(0, 8))),   // it starts with a featured one, so firstFeatured is tried both ways
    tried('works that are all on the shelf', works.filter(w => w.isLive)),
    tried('works of which none is out yet', works.filter(w => w.isSoon)),
    tried('no work at all', []),
  ];
}

/* the colours and sizes of every spine as a style sheet, because a page of this site may carry no style attribute */
function worksCss(works) {
  // --title-len is the number of letters of the title, so the style sheet can make a long title smaller until it fits its spine;
  // --title-word is the number of letters of its longest word, so the size also keeps that word on one line of the title's room
  const longest = title => Math.max(...title.split(/\s+/).map(s => [...s].length));
  const rules = works.slice().sort((a, b) => a.no - b.no).map(w => `.w-${w.id}{--cover:${w.spine.cover};--ink:${w.spine.ink};--band:${w.spine.band};--spine-w:${w.spine.w};--spine-h:${w.spine.h};--title-len:${[...w.title].length};--title-word:${longest(w.title)}}`);
  return `/* Made by tools/build.js from content/works.json. Do not edit: change the work's entry and build again. */\n${rules.join('\n')}\n`;
}

function listFiles(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, base, out); else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

/* build({ root, out, check }) -> { ok, problems, files }. Writes nothing when there is a problem. */
function build(opts = {}) {
  const root = path.resolve(opts.root || PROJECT);
  const out = path.resolve(root, opts.out || 'dist');
  const rel = path.relative(root, out);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !/^dist(-[a-z0-9-]+)?$/.test(rel.split(path.sep)[0])) throw new Error(`refusing to build into ${out}: the output must be a folder inside the project whose name starts with dist`);

  const content = loadContent(root);
  const problems = content.problems.slice();
  const src = path.join(root, 'src');
  const partials = {};
  const pages = {};
  if (!problems.length) {
    for (const f of fs.existsSync(src) ? fs.readdirSync(src).sort() : []) { const m = /^_([\w-]+)\.html$/.exec(f); if (m) partials[m[1]] = fs.readFileSync(path.join(src, f), 'utf8'); }
    const model = viewModel(content);
    for (const page of PAGES) {
      const file = path.join(src, page);
      if (!fs.existsSync(file)) { problems.push(`src/${page} is missing`); continue; }
      try { pages[page] = render(fs.readFileSync(file, 'utf8'), model, { name: 'src/' + page, partials }); } catch (e) { problems.push(e.message); }
    }
    for (const f of ['site.css']) if (!fs.existsSync(path.join(src, f))) problems.push(`src/${f} is missing`);
    // A name that is wrong inside a branch no work uses today would only stop the build on the day the data changes.
    // So every page is rendered four times more and thrown away: with a work of every kind, with works that are all on the
    // shelf, with works of which none is out yet, and with no work at all (everyBranch).
    if (!problems.length) for (const [label, extra] of everyBranch(model)) for (const page of PAGES) {
      try { render(fs.readFileSync(path.join(src, page), 'utf8'), extra, { name: 'src/' + page, partials }); } catch (e) { problems.push(`${e.message} (found when the page was tried with ${label})`); }
    }
    for (const [name, html] of Object.entries(pages)) if (html.includes(EM_DASH)) problems.push(`${name}: the built page holds an em dash`);
  }
  if (problems.length || opts.check) return { ok: !problems.length, problems, files: [], out };

  const files = new Map();   // path inside out -> Buffer
  const clashes = [];
  const put = (name, data) => { if (files.has(name)) return clashes.push(`two sources want to write ${name}: a file in public/ has the name of a file the build makes`); files.set(name, Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')); };
  const platesDone = new Set();   // two works may share one picture; a picture of the same name in public/ is a clash
  for (const f of listFiles(path.join(root, 'public'))) put(f, fs.readFileSync(path.join(root, 'public', f)));
  for (const [name, html] of Object.entries(pages)) put(name, html);
  put('site.css', fs.readFileSync(path.join(src, 'site.css')));
  if (fs.existsSync(path.join(src, 'shelf.js'))) put('shelf.js', fs.readFileSync(path.join(src, 'shelf.js')));
  put('works.css', worksCss(content.works));
  for (const w of content.works) if (w.plate) { const name = 'plates/' + w.plate.file; if (platesDone.has(name)) continue; platesDone.add(name); put(name, fs.readFileSync(path.join(root, 'content', 'plates', w.plate.file))); }
  const site = content.site.url;
  put('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`);
  put('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', '/privacy'].map(p => `  <url>\n    <loc>${site}${p}</loc>\n    <lastmod>${content.site.updated}</lastmod>\n  </url>`).join('\n')}\n</urlset>\n`);

  if (clashes.length) return { ok: false, problems: clashes, files: [], out };

  fs.rmSync(out, { recursive: true, force: true });
  for (const [name, data] of files) { const to = path.join(out, name); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data); }
  return { ok: true, problems: [], files: [...files.keys()].sort(), out };
}

function main() {
  const a = process.argv.slice(2);
  const val = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  let r;
  try { r = build({ out: val('out'), check: a.includes('--check') }); } catch (e) { console.error('build: ' + e.message); process.exit(1); }
  if (!r.ok) { console.error('build: nothing was written.\n'); r.problems.forEach(p => console.error('  - ' + p)); process.exit(1); }
  if (a.includes('--check')) return console.log('build: content and templates are fine (nothing written)');
  console.log(`build: ${r.files.length} files written to ${path.relative(PROJECT, r.out) || '.'}`);
}

module.exports = { build, loadContent, viewModel, worksCss, markProblem, everyBranch, listFiles, FACES, FACE_LACKS, ORNAMENTS, RESERVED_IDS, TITLE_MAX, STATUSES, PAGES, PROJECT };
if (require.main === module) main();
