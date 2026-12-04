'use strict';
/* Checks on the works and the words of the site: content/ and public/favicon.svg. No browser, no network.

   What this file holds in place:
   - the build accepts the content (its own list of problems is empty);
   - the voice: no em dash, no exclamation mark, no emoji, short sentences;
   - the facts that must not drift: what each work is, where it lives, which one is featured, what NPClone does not say;
   - the Turkish letters, the lengths, the colours of every spine, every mark, every picture and the favicon.

   When a check fails the message says which text or file and why. To add a work: add its entry, its mark file and, if you
   like, its picture, then add it to WORKS below with the facts that must stay true. */
const fs = require('fs');
const path = require('path');
const { test, run, assert, ROOT } = require('./lib');
const { loadContent, markProblem, FACES, FACE_LACKS, TITLE_MAX } = require('../tools/build');

const text = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const json = rel => JSON.parse(text(rel));
const data = () => ({ site: json('content/site.json'), works: json('content/works.json') });
const chars = (...codes) => String.fromCharCode(...codes);
const EM_DASH = chars(0x2014);

/* ---------- what must stay true ---------- */

/* the keys of site.json "copy" are fixed by docs/CONTRACT.md: change them there first, then here */
const COPY_KEYS = ['pageTitle', 'skipLink', 'signLine', 'shelfLabel', 'librarianLabel', 'mascotAlt', 'openCard', 'featuredFlag', 'signBy', 'catalogueSoon', 'libraryCardTitle',
  'libraryCardBody1', 'libraryCardBody2', 'cardAuthor', 'cardTracingEnd', 'cardCallNo', 'cardAddress', 'cardSince', 'cardNotes', 'stampLive',
  'stampSoon', 'takeOut', 'soonLine', 'catalogueTitle', 'catalogueIntro', 'colophonTitle', 'colophonWho', 'colophonPrivacy', 'colophonContact',
  'privacyLink', 'backToShelf', 'privacyTitle', 'privacyP1', 'privacyP2', 'privacyP3', 'privacyP4', 'privacyUpdated', 'notFoundPageTitle',
  'notFoundTitle', 'notFoundBody', 'stampMissing'];

/* where each sentence sits decides how long it may be (characters) */
const FIT = {
  pageTitle: 60, skipLink: 30, signLine: 80, shelfLabel: 30, librarianLabel: 24, mascotAlt: 140, openCard: 30, featuredFlag: 20, signBy: 10, catalogueSoon: 30, libraryCardTitle: 40,
  libraryCardBody1: 160, libraryCardBody2: 160, cardAuthor: 30, cardTracingEnd: 20, cardCallNo: 12, cardAddress: 20, cardSince: 30, cardNotes: 20,
  stampLive: 16, stampSoon: 16, takeOut: 24, soonLine: 50, catalogueTitle: 30, catalogueIntro: 90, colophonTitle: 30, colophonWho: 80,
  colophonPrivacy: 200, colophonContact: 20, privacyLink: 20, backToShelf: 30, privacyTitle: 20, privacyP1: 260, privacyP2: 260, privacyP3: 260,
  privacyP4: 80, privacyUpdated: 30, notFoundPageTitle: 60, notFoundTitle: 50, notFoundBody: 200, stampMissing: 16,
};

/* number, title, address, lettering and (for the two games) the day they were published, in the order of making */
const WORKS = [
  { id: 'thelastboar', no: 1, title: 'The Last Boar', url: 'https://muntvanes.itch.io/thelastboar', since: '2026-11-21', face: 'slab' },
  { id: 'eggcrush', no: 2, title: 'Egg Crush', url: 'https://muntvanes.itch.io/eggcrush', since: '2026-11-26', face: 'candy' },
  { id: 'bestday', no: 3, title: 'BestDay Predictor', url: 'https://bestdaypredictor.mxaworks.com/', face: 'round' },
  { id: 'npclone', no: 4, title: 'NPClone', url: 'https://npclone.mxaworks.com/', face: 'pixel' },
];

/* ---------- the voice: question marks, emoji and prices ---------- */
const TITLE_WITH_QUESTION = 'Fact or hocus pocus?';
const KEEP_SYMBOLS = chars(0xa9, 0xae, 0x2122);          // copyright, registered, trade mark: not pictures
const JOINERS_RX = new RegExp('[' + chars(0xfe0f, 0x200d) + ']');
const PRICE_SIGN_RX = new RegExp('[$' + chars(0x20ac, 0xa3, 0x20ba) + ']');
const PRICE_WORD_RX = /\b(?:USD|EUR|TL|TRY)\b|\b(?:price|prices|pricing|paid|pay|pays|paying|payment|buy|bought|purchase|subscription|premium)\b/i;

/* ---------- helpers ---------- */
function strings(value, where, out = []) {
  if (typeof value === 'string') out.push([where, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${where}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, where ? `${where}.${k}` : k, out);
  return out;
}
/* every sentence a visitor can read: [where, text, kind] with kind 'description', 'copy', 'work' or 'alt' */
function prose({ site, works }) {
  const out = [['site.description', site.description, 'description']];
  for (const [k, v] of Object.entries(site.copy)) out.push([`copy.${k}`, v, 'copy']);
  for (const w of works) {
    const at = `works[${w.id}]`;
    out.push([`${at}.title`, w.title, 'work'], [`${at}.kind`, w.kind, 'work'], [`${at}.line`, w.line, 'work']);
    w.about.forEach((t, i) => out.push([`${at}.about[${i}]`, t, 'work']));
    w.notes.forEach((t, i) => out.push([`${at}.notes[${i}]`, t, 'work']));
    w.subjects.forEach((t, i) => out.push([`${at}.subjects[${i}]`, t, 'work']));
    if (w.plate) out.push([`${at}.plate.alt`, w.plate.alt, 'alt']);
  }
  return out;
}
const work = (works, id) => { const w = works.find(x => x.id === id); assert.ok(w, `content/works.json has no work "${id}"`); return w; };
const sentences = s => s.split(/(?<=[.!?])\s+/).filter(Boolean);
const wordCount = s => s.trim().split(/\s+/).length;

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const luminance = hex => { const [r, g, b] = rgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
function lab(hex) {
  const [r, g, b] = rgb(hex).map(lin);
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, y = 0.2126 * r + 0.7152 * g + 0.0722 * b, z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = t => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const deltaE = (a, b) => { const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}
function pngSize(buf) { return buf.toString('latin1', 1, 4) === 'PNG' ? { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) } : null; }
function webpSize(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return null;
  const kind = buf.toString('latin1', 12, 16);
  if (kind === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) }; }
  return null;
}

/* what is wrong with the drawing in an svg: shapes only, painted with currentColor or plain hex colours (hex: false asks for currentColor alone) */
function shapeProblems(svg, { hex = false } = {}) {
  const problems = [];
  const SHAPES = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);
  const stack = [];                                   // for each open tag: does it paint its children?
  const rx = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = rx.exec(svg))) {
    const [, closing, tag, attrs, selfClosing] = m;
    if (closing) { stack.pop(); continue; }
    if (tag !== 'svg' && tag !== 'g' && !SHAPES.has(tag)) problems.push(`<${tag}> is not a plain shape`);
    if (/\s(?:id|class)\s*=/.test(attrs)) problems.push(`<${tag}> carries an id or a class (marks are inlined four times on one page)`);
    const fill = /\sfill="([^"]*)"/.exec(attrs);
    const stroke = /\sstroke="([^"]*)"/.exec(attrs);
    for (const v of [fill, stroke]) {
      if (!v) continue;
      const ok = v[1] === 'none' || (hex ? /^(?:#[0-9a-f]{6}|currentColor)$/.test(v[1]) : v[1] === 'currentColor');
      if (!ok) problems.push(`paint "${v[1]}" on <${tag}> must be ${hex ? 'a #rrggbb colour' : 'currentColor or none'}`);
    }
    if (SHAPES.has(tag) && !fill && !stack.some(Boolean)) problems.push(`<${tag}> has no fill and would be drawn in black`);
    if (!selfClosing) stack.push(!!fill && fill[1] !== 'none');
  }
  return problems;
}

/* ---------- the tests ---------- */

test('the build accepts the content', () => {
  const r = loadContent(ROOT);
  assert.deepStrictEqual(r.problems, [], 'tools/build.js reports problems:\n  ' + r.problems.join('\n  '));
  assert.strictEqual(r.works.length, WORKS.length, 'the number of works changed: add the new work to WORKS in tests/content.test.js with the facts that must stay true');
});

test('the site is MXA Works, by Musa Başlı, İzmir, with musa@mxaworks.com', () => {
  const { site, works } = data();
  assert.strictEqual(site.name, 'MXA Works');
  assert.strictEqual(site.by, 'Musa Başlı');
  assert.strictEqual(site.city, 'İzmir');
  assert.strictEqual(site.url, 'https://mxaworks.com');
  assert.strictEqual(site.contact, 'musa@mxaworks.com');
  assert.strictEqual(site.lang, 'en');
  assert.ok(site.description.length <= 160, `description is ${site.description.length} characters, at most 160`);
  assert.ok(site.copy.pageTitle.includes('MXA Works') && site.copy.pageTitle.includes('Musa Başlı'), 'pageTitle must carry the name and the maker');
});

test('copy has exactly the keys of the contract and every one is a text', () => {
  const { site } = data();
  const have = Object.keys(site.copy).sort(), want = COPY_KEYS.slice().sort();
  assert.deepStrictEqual(have, want, `copy keys differ from the contract. Missing: [${want.filter(k => !have.includes(k))}] New: [${have.filter(k => !want.includes(k))}]. A change of keys is a change of docs/CONTRACT.md and of COPY_KEYS here.`);
  for (const k of COPY_KEYS) assert.ok(typeof site.copy[k] === 'string' && site.copy[k].trim() === site.copy[k] && site.copy[k].length > 0, `copy.${k} must be a trimmed, non-empty text`);
});

test('each sentence of the copy fits the place it sits in', () => {
  const c = data().site.copy;
  for (const k of COPY_KEYS) assert.ok(c[k].length <= FIT[k], `copy.${k} is ${c[k].length} characters, at most ${FIT[k]}: "${c[k]}"`);
  assert.ok(wordCount(c.featuredFlag) >= 2 && wordCount(c.featuredFlag) <= 3, 'featuredFlag is a paper flag of two or three words');
  assert.ok(wordCount(c.librarianLabel) >= 2 && wordCount(c.librarianLabel) <= 3 && !/[.!?:,;]$/.test(c.librarianLabel), 'librarianLabel is a typed label of two or three words, with no punctuation at the end');
  assert.strictEqual(sentences(c.mascotAlt).length, 1, 'mascotAlt is one plain sentence');
  assert.ok(c.mascotAlt.includes('Musa Başlı') && /dark suit/.test(c.mascotAlt) && /\btie\b/.test(c.mascotAlt) && /shelf/.test(c.mascotAlt), 'mascotAlt says who he is, what he wears (the suit and tie of docs/CONTRACT.md section 13) and where he stands');
  for (const k of ['stampLive', 'stampSoon', 'stampMissing']) assert.ok(wordCount(c[k]) <= 3 && !/[.!:]$/.test(c[k]), `copy.${k} is a short rubber stamp (three words at most, no full stop)`);
  for (const k of ['soonLine', 'colophonContact']) assert.ok(!/[.:,;]$/.test(c[k]), `copy.${k} is followed by an address and must not end with punctuation`);
  assert.strictEqual(c.cardAuthor, 'Başlı, Musa.', 'cardAuthor is the main entry, surname first');
  assert.strictEqual(c.cardTracingEnd, 'I. Title.', 'cardTracingEnd closes the subject line of a catalogue card');
  assert.ok(c.cardCallNo.endsWith('no.'), 'cardCallNo is the label "Call no."');
  assert.ok(c.colophonWho.includes('Musa Başlı') && c.colophonWho.includes('İzmir'), 'colophonWho names the person and the city');
});

test('no em dash, no exclamation mark, no emoji, no stray question mark', () => {
  const d = data();
  for (const [where, s] of strings(d.site, 'site.json').concat(strings(d.works, 'works.json'))) {
    assert.ok(!s.includes(EM_DASH), `${where} holds an em dash`);
    assert.ok(!s.includes('!'), `${where} holds an exclamation mark`);
  }
  for (const [where, s] of prose(d)) {
    const bad = [...s].filter(ch => /\p{Extended_Pictographic}/u.test(ch) && !KEEP_SYMBOLS.includes(ch));
    assert.deepStrictEqual(bad, [], `${where} holds an emoji or a symbol picture: ${bad.join(' ')}`);
    assert.ok(!JOINERS_RX.test(s), `${where} holds an emoji joiner`);
    assert.ok(!s.split(TITLE_WITH_QUESTION).join('').includes('?'), `${where} holds a question mark (only the game's title "${TITLE_WITH_QUESTION}" may)`);
  }
});

test('sentences are short', () => {
  for (const [where, s, kind] of prose(data())) {
    if (kind === 'alt') continue;
    for (const one of sentences(s)) assert.ok(wordCount(one) <= 26, `${where} has a sentence of ${wordCount(one)} words (26 at most): "${one}"`);
  }
});

test('the Turkish letters are intact', () => {
  const { site } = data();
  const letters = 'çÇğĞıİöÖşŞüÜ';
  const mojibake = [];                                // what each letter looks like when UTF-8 is read as Latin-1 or Windows-1252
  for (const ch of letters) {
    const bytes = Buffer.from(ch, 'utf8');
    mojibake.push(bytes.toString('latin1'));
    try { mojibake.push(new TextDecoder('windows-1252').decode(bytes)); } catch (e) { /* this build of Node does not know the label */ }
  }
  for (const rel of ['content/site.json', 'content/works.json', 'public/favicon.svg', 'tests/content.test.js']) {
    const raw = fs.readFileSync(path.join(ROOT, rel));
    const s = new TextDecoder('utf-8', { fatal: true }).decode(raw);          // throws on a byte sequence that is not UTF-8
    assert.ok(!s.includes(chars(0xfffd)), `${rel} holds the replacement character (a letter was lost in a bad save)`);
    const found = mojibake.find(m => s.includes(m));
    assert.ok(!found, `${rel} looks like UTF-8 read as Windows-1252 (found "${found}")`);
    assert.ok(!s.includes(chars(0x307)), `${rel} holds a combining dot above (a decomposed İ or i)`);
    assert.strictEqual(s, s.normalize('NFC'), `${rel} is not in normal form (NFC)`);
  }
  const raw = text('content/site.json');
  assert.ok(raw.includes('Başlı') && raw.includes('İzmir') && raw.includes('Türkiye'), 'site.json must carry Başlı, İzmir and Türkiye with the Turkish letters');
  assert.strictEqual(site.copy.privacyP4, 'The person responsible is Musa Başlı, İzmir, Türkiye.');
});

test('the privacy text is true for a page that stores nothing and is hosted by Cloudflare', () => {
  const c = data().site.copy;
  assert.ok(/no cookies/i.test(c.privacyP1) && /nothing in your browser/i.test(c.privacyP1) && /no counter/i.test(c.privacyP1), 'privacyP1 must say: no cookies, nothing kept in the browser, no counter');
  assert.ok(/Cloudflare/.test(c.privacyP2) && /IP address/.test(c.privacyP2), 'privacyP2 must name the host and what a host sees');
  assert.ok(/separate sites/i.test(c.privacyP3) && /link/i.test(c.privacyP3), 'privacyP3 must say the works are separate sites and that nothing is sent to them before a link is followed');
  assert.ok(!/privacy notice/i.test(c.privacyP3), 'privacyP3 must not say that every work has its own privacy notice: the Egg Crush page has none, so what a work does with data is for the work to say');
  assert.ok(/no cookies/i.test(c.colophonPrivacy) && /nothing in your browser/i.test(c.colophonPrivacy), 'colophonPrivacy repeats the same facts');
  for (const k of ['privacyP1', 'privacyP2', 'privacyP3', 'colophonPrivacy']) assert.ok(!/\b(?:never|always|guarantee[sd]?|completely|totally|anonymous(?:ly)?|secure|safe(?:ly)?)\b|100 ?%/i.test(c[k]), `copy.${k} makes an absolute promise that the host's logs could break`);
});

test('four works, numbered in the order they were made, with their own titles and addresses', () => {
  const { works } = data();
  assert.strictEqual(works.length, WORKS.length);
  for (const want of WORKS) {
    const w = work(works, want.id);
    assert.strictEqual(w.no, want.no, `${want.id} is number ${want.no}`);
    assert.strictEqual(w.title, want.title);
    assert.strictEqual(w.url, want.url);
    assert.strictEqual(w.spine.face, want.face, `${want.id} keeps the lettering "${want.face}"`);
    assert.strictEqual(w.mark, want.id, `${want.id} keeps the mark file of its own name`);
    assert.ok(w.plate, `${want.id} has its picture (every work shows one)`);
    assert.strictEqual(w.year, 2026);
  }
});

test('exactly one work is featured and it is NPClone, on the shelf', () => {
  const { works } = data();
  const featured = works.filter(w => w.featured === true);
  assert.deepStrictEqual(featured.map(w => w.id), ['npclone']);
  assert.strictEqual(featured[0].status, 'shelf');
});

test('NPClone: 18+, a free demo of 5 turns with no sign-up, an AI, its own line and no price', () => {
  const np = work(data().works, 'npclone');
  const everything = [np.title, np.kind, np.line, ...np.about, ...np.notes, ...np.subjects, np.plate.alt].join('\n');
  assert.strictEqual(np.status, 'shelf');
  assert.strictEqual(np.line, 'Answer a few questions and meet the NPC version of you.');
  assert.ok(np.notes.some(n => /18\+/.test(n)), 'a note says NPClone is for adults (18+)');
  assert.ok(np.notes.some(n => /free demo/i.test(n) && /\b5 turns\b/.test(n) && /no sign-up/i.test(n)), 'a note says: free demo of 5 turns, no sign-up');
  assert.ok(/\bAI\b/.test(np.about.join(' ')), 'the text says the character is an AI');
  assert.ok(!PRICE_SIGN_RX.test(everything) && !PRICE_WORD_RX.test(everything), 'NPClone carries no price and no word about paying');
});

test('BestDay is out: on the shelf since 3 December 2026 at its own address, not the featured book, and its card makes no launch claim', () => {
  const bd = work(data().works, 'bestday');
  assert.strictEqual(bd.status, 'shelf');
  assert.strictEqual(bd.url, 'https://bestdaypredictor.mxaworks.com/');
  assert.strictEqual(bd.since, '2026-12-03', 'the day BestDay went online');
  assert.notStrictEqual(bd.featured, true);
  const everything = [bd.kind, bd.line, ...bd.about, ...bd.notes, ...bd.subjects].join('\n');
  assert.ok(!/\b(?:out now|now live|live now|available now|try it now|launched|released)\b/i.test(everything), 'the card says what the work is; it does not advertise a launch');
  assert.strictEqual(bd.line, 'Hocus pocus, find your focus.');
});

test("the two games sit on itch.io under one account, with the days they were published", () => {
  const { works } = data();
  for (const id of ['thelastboar', 'eggcrush']) {
    const w = work(works, id);
    const want = WORKS.find(x => x.id === id);
    assert.ok(new RegExp('^https://muntvanes\\.itch\\.io/' + id + '$').test(w.url), `${id} links to muntvanes.itch.io/${id}`);
    assert.strictEqual(w.status, 'shelf');
    assert.strictEqual(w.since, want.since);
  }
  const boar = work(works, 'thelastboar'), egg = work(works, 'eggcrush');
  assert.ok(boar.notes.some(n => /Windows/.test(n)) && boar.notes.some(n => /gamepad/i.test(n)), 'The Last Boar: for Windows, keyboard and mouse or a gamepad');
  assert.ok(/ten levels/i.test(boar.about.join(' ')) && /Koala King/.test(boar.about.join(' ')), 'The Last Boar: ten levels and the Koala King');
  assert.strictEqual(boar.line, 'Now the boar wants revenge.');
  assert.ok(egg.notes.some(n => /browser/i.test(n)) && egg.notes.some(n => /Windows/.test(n)), 'Egg Crush: in the browser and for Windows');
  assert.ok(egg.notes.includes('Free'), 'Egg Crush says it is free (its itch.io page says Free)');
  assert.ok(boar.notes.includes('Paid on itch.io'), 'The Last Boar says it is paid on itch.io');
  assert.ok(!PRICE_SIGN_RX.test(boar.notes.join('\n')) && !/\d/.test(boar.notes.find(n => /^paid\b/i.test(n))), 'The Last Boar names no price: the price on itch.io moves with its sales');
  assert.strictEqual(egg.line, 'Crack them before they crack you.');
});

test('every card follows the contract: one to three short paragraphs, up to four short notes, one to three subject headings, a title that fits, and no paragraph or line used twice', () => {
  const { works } = data();
  const seen = new Map();
  for (const w of works) {
    assert.ok(w.about.length >= 1 && w.about.length <= 3, `${w.id}: about is one to three short paragraphs`);
    w.about.forEach((p, i) => { assert.ok(p.length <= 320, `${w.id}: about[${i}] is ${p.length} characters, at most 320`); assert.ok(sentences(p).length <= 4, `${w.id}: about[${i}] is more than four sentences`); });
    assert.ok(w.notes.length <= 4 && w.notes.every(n => n.length <= 60 && !/[.!]$/.test(n)), `${w.id}: no notes, or up to four of at most 60 characters, no full stop`);
    assert.ok(w.subjects.length >= 1 && w.subjects.length <= 3 && w.subjects.every(s => s.length <= 40 && /^[A-Z]/.test(s) && !/[.!?]$/.test(s)), `${w.id}: one to three subject headings, capitalised, no full stop`);
    assert.ok(w.title.length <= TITLE_MAX && w.kind.length <= 60 && w.line.length <= 90, `${w.id}: title (at most ${TITLE_MAX}), kind (60) or line (90) is too long`);
    const lacks = FACE_LACKS[w.spine.face] || '';
    assert.deepStrictEqual([...w.title].filter(ch => lacks.includes(ch)), [], `${w.id}: the lettering ${w.spine.face} has no ${lacks}, so the title may not use them`);
    assert.ok(/^[A-Z]/.test(w.kind) && !/[.!?]$/.test(w.kind), `${w.id}: kind is a capitalised phrase without a full stop`);
    for (const [where, s] of [...w.about.map((t, i) => [`${w.id}.about[${i}]`, t]), [`${w.id}.line`, w.line]]) {
      assert.ok(!seen.has(s), `${where} repeats ${seen.get(s)}: "${s}"`);
      seen.set(s, where);
    }
  }
});

test('spine colours: ink reads on the cover (4.5:1) and on the band (3:1), the band and the covers stand apart', () => {
  const { works } = data();
  for (const w of works) {
    const { cover, ink, band } = w.spine;
    assert.ok(contrast(cover, ink) >= 4.5, `${w.id}: ink ${ink} on cover ${cover} is ${contrast(cover, ink).toFixed(2)}:1, needs 4.5:1`);
    assert.ok(contrast(ink, band) >= 3, `${w.id}: ink ${ink} on band ${band} is ${contrast(ink, band).toFixed(2)}:1, needs 3:1 so a mark set on the band stays readable`);
    assert.ok(contrast(cover, band) >= 1.5 && deltaE(cover, band) >= 40, `${w.id}: band ${band} is not clearly different from cover ${cover} (contrast ${contrast(cover, band).toFixed(2)}, colour distance ${deltaE(cover, band).toFixed(0)})`);
  }
  const shelf = works.slice().sort((a, b) => b.no - a.no);                 // newest first, the order on the shelf
  for (let i = 0; i + 1 < shelf.length; i++) assert.ok(deltaE(shelf[i].spine.cover, shelf[i + 1].spine.cover) >= 60, `${shelf[i].id} and ${shelf[i + 1].id} stand next to each other with covers that look alike`);
  for (let i = 0; i < works.length; i++) for (let j = i + 1; j < works.length; j++) assert.ok(deltaE(works[i].spine.cover, works[j].spine.cover) >= 25, `${works[i].id} and ${works[j].id} have covers that look alike`);
});

test('spines differ in width and height like real books and keep the lettering of their work', () => {
  const { works } = data();
  const ws = works.map(w => w.spine.w), hs = works.map(w => w.spine.h);
  assert.strictEqual(new Set(ws).size, works.length, 'every spine has its own width');
  const shelf = works.slice().sort((a, b) => b.no - a.no);                 // newest first, the order on the shelf
  for (let i = 0; i + 1 < shelf.length; i++) assert.notStrictEqual(shelf[i].spine.h, shelf[i + 1].spine.h, `${shelf[i].id} and ${shelf[i + 1].id} stand side by side with the same height`);
  assert.ok(Math.max(...ws) - Math.min(...ws) >= 0.4, 'the widths of the spines span at least 0.4');
  assert.ok(Math.max(...hs) - Math.min(...hs) >= 0.15, 'the heights of the spines span at least 0.15');
  for (const w of works) assert.ok(FACES.includes(w.spine.face), `${w.id}: unknown lettering ${w.spine.face}`);
});

test('every mark is a plain drawing on one square grid, in currentColor or its work\'s own #rrggbb colours, and no mark file is left over', () => {
  const { works } = data();
  const dir = path.join(ROOT, 'content', 'marks');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.svg')).sort();
  assert.deepStrictEqual(files, works.map(w => w.mark + '.svg').sort(), 'content/marks holds exactly one file per work');
  const grids = new Set();
  for (const w of works) {
    const svg = fs.readFileSync(path.join(dir, w.mark + '.svg'), 'utf8').trim();
    assert.strictEqual(markProblem(svg), '', `${w.mark}.svg fails the build's mark check: ${markProblem(svg)}`);
    assert.deepStrictEqual(shapeProblems(svg, { hex: true }), [], `${w.mark}.svg: ${shapeProblems(svg, { hex: true }).join('; ')}`);
    const box = /\sviewBox="([\d.\s-]+)"/.exec(svg);
    const [x, y, bw, bh] = box[1].trim().split(/\s+/).map(Number);
    assert.ok(bw > 0 && bh > 0 && bw === bh, `${w.mark}.svg: the viewBox must be a square, got ${box[1]}`);
    assert.ok(x === 0 && y === 0, `${w.mark}.svg: the viewBox starts at 0 0`);
    assert.ok(/aria-hidden="true"/.test(svg), `${w.mark}.svg is decoration next to the title: aria-hidden="true"`);
    /* an emblem is a small drawing, written into the page once per book: it stays light, and it is made of a handful of flat colours */
    assert.ok(svg.length <= 4200, `${w.mark}.svg is ${svg.length} characters, at most 4200: an emblem is a small drawing`);
    const paints = new Set(svg.match(/#[0-9a-f]{6}|currentColor/g) || []);
    assert.ok(paints.size >= 1 && paints.size <= 5, `${w.mark}.svg paints with ${paints.size} colours (${[...paints].join(', ')}): one to five flat colours`);
    grids.add(box[1].trim());
  }
  assert.strictEqual(grids.size, 1, `the marks are drawn on one grid (they look alike), got: ${[...grids].join(' | ')}`);
});

test('every picture has an honest alt text and the size it says it has', () => {
  const { works } = data();
  const PRAISE = /\b(?:beautiful(?:ly)?|stunning|gorgeous|amazing|lovely|vibrant|striking|epic|cute|adorable|fun|exciting|charming|delightful|colou?rful)\b/i;
  for (const w of works) {
    if (!w.plate) continue;                                      // a picture is optional (docs/CONTRACT.md section 5)
    const p = w.plate;
    assert.ok(typeof p.alt === 'string' && p.alt.length >= 40 && p.alt.length <= 200, `${w.id}: alt is ${(p.alt || '').length} characters, needs 40 to 200`);
    assert.ok(!/^(?:an? )?(?:image|picture|photo|screenshot|graphic)\b/i.test(p.alt), `${w.id}: alt must not begin by naming the medium`);
    assert.ok(!PRAISE.test(p.alt), `${w.id}: alt says what is in the picture, with no praise (${(PRAISE.exec(p.alt) || [])[0]})`);
    assert.ok(/[.]$/.test(p.alt), `${w.id}: alt ends with a full stop`);
    const buf = fs.readFileSync(path.join(ROOT, 'content', 'plates', p.file));
    const size = jpegSize(buf) || pngSize(buf) || webpSize(buf);
    assert.ok(size, `${w.id}: cannot read the size of ${p.file}`);
    assert.deepStrictEqual({ w: p.w, h: p.h }, size, `${w.id}: plate.w and plate.h must be the real size of ${p.file}`);
  }
});

test('the favicon is the mark of the sign, in the cyan of the sign, with no ground, nothing outside and no font', () => {
  const svg = text('public/favicon.svg').trim();
  assert.ok(/^<svg\s/.test(svg), 'favicon.svg is one <svg>');
  assert.ok(/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svg), 'favicon.svg needs its xmlns to work as a stand-alone image');
  const noXmlns = svg.replace(/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '');
  assert.ok(!/<script|<style|<text|<tspan|<image|<use[\s>]|<foreignObject|<defs|<filter|<linearGradient|<radialGradient|font|href\s*=|url\(|data:|@import|<!--|https?:|\son[a-z]+\s*=|\sstyle\s*=/i.test(noXmlns), 'favicon.svg may hold shapes only: no text, font, script, style, gradient, image, link or outside reference');
  assert.deepStrictEqual(shapeProblems(svg, { hex: true }), [], 'favicon.svg: ' + shapeProblems(svg, { hex: true }).join('; '));
  const box = /\sviewBox="([\d.\s-]+)"/.exec(svg);
  assert.ok(box, 'favicon.svg has a viewBox');
  const [x, y, w, h] = box[1].trim().split(/\s+/).map(Number);
  assert.ok(x === 0 && y === 0 && w === h && w >= 16, 'the viewBox is a square starting at 0 0');

  /* one colour, and it is the cyan of the sign on the wall (src/site.css names it once, as --cyan) */
  const cyan = /--cyan:\s*(#[0-9a-f]{6})\b/.exec(text('src/site.css'));
  assert.ok(cyan, 'src/site.css names the cyan of the sign as --cyan, a #rrggbb colour');
  assert.deepStrictEqual([...new Set(svg.match(/#[0-9a-f]{6}/g) || [])], [cyan[1]], 'the favicon is painted with the cyan of the sign and with nothing else');
  assert.ok(!/<rect\b/.test(svg), 'the favicon has no ground: the tab strip shows through, and tools/make-og.js puts the mark on the wall colour for the touch icon');
  /* so the mark has to be seen on whatever a browser puts behind a tab, pale or dark. A drawing wants 3:1 (WCAG 1.4.11), and one
     colour without a ground cannot do better than 3.03:1 on both the pale strip #dee1e6 and the dark tab #35363a at once. The four
     below are Chrome's light and dark tab strips, and the bar on them is 2.9:1. The cyan of the sign clears it on all four
     (4.03, 3.07, 3.00 and 4.00); on a mid-grey tab such as #3c3c3c it stands 2.74:1, and the mark stays one colour all the same.
     A darker or a paler colour fails here. */
  for (const strip of ['#ffffff', '#dee1e6', '#35363a', '#202124']) assert.ok(contrast(cyan[1], strip) >= 2.9, `the cyan ${cyan[1]} on a tab strip of ${strip} is ${contrast(cyan[1], strip).toFixed(2)}:1, needs 2.9:1`);

  /* the same drawing as the logo in the sign, so the two cannot drift apart */
  const drawn = s => [...s.matchAll(/<path\b[^>]*?\sd="([^"]+)"/g)].map(m => m[1]);
  const logo = text('src/_logo.html');
  assert.strictEqual(drawn(logo).length, 4, 'src/_logo.html draws the mark with four paths (tests/page.test.js says which)');
  assert.deepStrictEqual(drawn(svg), drawn(logo), 'favicon.svg draws the paths of src/_logo.html, in the same order');
  assert.strictEqual((svg.match(/<(?:rect|path|circle|ellipse|polygon|polyline|line)\b/g) || []).length, 4, 'the favicon draws the four paths of the mark and no other shape');
  /* the mark is as tall as the square and stands in the middle of it */
  const size = /\sviewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(logo);
  assert.ok(size, 'src/_logo.html has a viewBox that starts at 0 0');
  const [lw, lh] = [Number(size[1]), Number(size[2])];
  assert.strictEqual(lh, h, 'the square of the favicon is as tall as the mark, so the mark fills a tab icon from top to bottom');
  const moved = /<g fill="#[0-9a-f]{6}" transform="translate\(([\d.]+) 0\)">/.exec(svg);
  assert.ok(moved, 'the paths stand in one <g> that carries the colour and moves the mark sideways: transform="translate(x 0)"');
  assert.ok(Math.abs(Number(moved[1]) - (w - lw) / 2) <= 0.01, `the mark stands in the middle: translate(${((w - lw) / 2).toFixed(2)} 0), got ${moved[1]}`);
});

test('the files are UTF-8 with LF line endings, no byte order mark, and end with a newline', () => {
  const dir = path.join(ROOT, 'content', 'marks');
  const files = ['content/site.json', 'content/works.json', 'public/favicon.svg', 'tests/content.test.js', ...fs.readdirSync(dir).map(f => 'content/marks/' + f)];
  for (const rel of files) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.ok(!(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf), `${rel} starts with a byte order mark`);
    assert.ok(!buf.includes(13), `${rel} has a carriage return: use LF line endings`);
    assert.ok(buf[buf.length - 1] === 10, `${rel} must end with a newline`);
    assert.ok(!buf.toString('utf8').includes(EM_DASH), `${rel} holds an em dash`);
  }
});

run();
