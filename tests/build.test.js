/* Tests of the build (tools/build.js and tools/template.js). No browser.

   Almost everything here runs on a small project of its own, written into tests/.tmp-fx-NAME/ for the length of one test: a fixture
   with four works and templates that follow docs/CONTRACT.md section 6. So these tests do not depend on today's wording of the
   pages, and they keep passing while the pages change. The one test on the real tree checks that no work is named in
   src/ or public/.

   This file also exports the fixture (fixture, withFixture, png, WORKS, stripComments), which tests/shell.test.js uses. The tests
   are registered only when this file is run itself, so requiring it from another test file adds none. */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { test, run, assert, ROOT } = require('./lib');
const { build, markProblem } = require('../tools/build');
const { render } = require('../tools/template');
const { parseHtml, findAll, findOne, textOf, hasClass } = require('../tools/make-dist');

const EM = String.fromCharCode(0x2014);

/* ------------------------------------------------------------------------------------------------ a PNG of any size */
const CRC_TABLE = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/* a real PNG file of one flat colour, w by h pixels */
function png(w, h, rgb = [32, 30, 28]) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) { row[1 + x * 3] = rgb[0]; row[2 + x * 3] = rgb[1]; row[3 + x * 3] = rgb[2]; }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
let og = null, icon = null;   // made once per process
const OG = () => og || (og = png(1200, 630));
const ICON = () => icon || (icon = png(180, 180));

/* ------------------------------------------------------------------------------------------------ the fixture project */
const WORKS = () => [
  { id: 'alpha', no: 4, title: 'Alpha', kind: 'A test of a shelf work', line: 'The newest one.', about: ['First paragraph of alpha.', 'Second paragraph of alpha.'], notes: ['Free', 'No sign-up'], subjects: ['Tests', 'Shelves'], status: 'shelf', since: '2026-11-29', year: 2026, url: 'https://alpha.fixture.test/', spine: { cover: '#1f2a5c', ink: '#f6e7b0', band: '#c03a32', face: 'pixel', w: 1, h: 1 }, mark: 'm-alpha', featured: true, plate: { file: 'alpha.jpg', w: 600, h: 480, alt: 'The start page of Alpha.' } },
  { id: 'beta', no: 3, title: 'Beta', kind: 'A test of a work that is not out yet', line: 'Not out.', about: ['The paragraph of beta.'], notes: [], subjects: ['Waiting'], status: 'soon', year: 2026, url: 'https://beta.fixture.test/', spine: { cover: '#ffb020', ink: '#0a0b0e', band: '#45234b', face: 'round', w: 0.95, h: 0.92 }, mark: 'm-beta', plate: { file: 'beta.jpg', w: 600, h: 480, alt: 'The forecast of Beta.' } },
  { id: 'gamma', no: 2, title: 'Gamma', kind: 'A test of a work on a shared host', line: 'Shares a host.', about: ['The paragraph of gamma.'], notes: ['Free'], subjects: ['Hosts'], status: 'shelf', since: '2026-11-26', year: 2026, url: 'https://shared.fixture.test/gamma', spine: { cover: '#ff9ad5', ink: '#2a1b3d', band: '#e8590c', face: 'candy', w: 0.85, h: 0.8 }, mark: 'm-gamma' },
  { id: 'delta', no: 1, title: 'Delta', kind: 'A test of the oldest work', line: 'The oldest one.', about: ['The paragraph of delta.'], notes: [], subjects: ['Age'], status: 'shelf', since: '2026-11-21', year: 2026, url: 'https://shared.fixture.test/delta', spine: { cover: '#0b1018', ink: '#e9e4d8', band: '#c8261e', face: 'slab', w: 1.15, h: 1 }, mark: 'm-delta' },
];
const SITE = () => ({
  name: 'Fixture Works', by: 'Ada Test', city: 'İzmir', url: 'https://fixture.test', contact: 'hi@fixture.test', lang: 'en', updated: '2026-01-02',
  description: 'A fixture site for the tests.',
  copy: { pageTitle: 'Fixture Works: a test shelf', skipLink: 'Skip to the shelf', takeOut: 'Take it out', soonLine: 'Not out yet. It will stand at', stampLive: 'On the shelf', catalogueTitle: 'Catalogue', privacyTitle: 'Privacy', privacyBody: 'Nothing is kept.', privacyLink: 'Privacy', backToShelf: 'Back to the shelf', notFoundTitle: 'No item at this call number', notFoundBody: 'The link is old.' },
});
const MARK = '<svg viewBox="0 0 10 10" aria-hidden="true" focusable="false"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg>\n';
const TEMPLATES = {
  'src/index.html': `<!doctype html>
<html lang="{{site.lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{copy.pageTitle}}</title>
<meta name="description" content="{{site.description}}">
<link rel="canonical" href="{{site.url}}/">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="stylesheet" href="site.css">
<link rel="stylesheet" href="works.css">
<script src="shelf.js" defer></script>
<script type="application/ld+json">{{{jsonLd}}}</script>
</head>
<body>
<a class="skip" href="#shelf">{{copy.skipLink}}</a>
<header><h1>{{site.name}}</h1></header>
<main>
<ol id="shelf">
{{#each works}}{{> book}}{{/each}}</ol>
<h2>{{copy.catalogueTitle}}</h2>
<ul id="catalogue">
{{#each works}}{{> row}}{{/each}}</ul>
</main>
<footer><a href="privacy.html">{{copy.privacyLink}}</a> <!--email_off--><a href="mailto:{{site.contact}}">{{site.contact}}</a><!--/email_off--></footer>
</body>
</html>
`,
  'src/_book.html': `<li class="book {{wClass}} {{fClass}}" data-work="{{id}}">
<details id="{{id}}" name="shelf"{{#if featured}} open{{/if}}>
<summary class="spine">{{{markSvg}}}<span class="spine-title">{{title}}</span></summary>
<section class="card">
<h2>{{title}}</h2>
<p class="kind">{{kind}}</p>
<p class="line">{{line}}</p>
{{#each about}}<p class="about">{{text}}</p>
{{/each}}{{#if hasNotes}}<ul class="notes">{{#each notes}}<li>{{text}}</li>{{/each}}</ul>
{{/if}}{{#if hasPlate}}<img src="{{plate.src}}" width="{{plate.w}}" height="{{plate.h}}" alt="{{plate.alt}}">
{{/if}}{{#if isLive}}<p><a class="take" href="{{url}}">{{copy.takeOut}}</a> <span class="host">{{host}}</span></p>
{{/if}}{{#if isSoon}}<p>{{copy.soonLine}} <span class="host">{{host}}</span></p>
{{/if}}</section>
</details>
</li>
`,
  'src/_row.html': `<li data-work="{{id}}">{{#if isLive}}<a href="{{url}}">{{title}}</a>{{/if}}{{#unless isLive}}<span class="plain">{{title}}</span>{{/unless}} <span class="no">{{no3}}</span></li>
`,
  'src/privacy.html': `<!doctype html>
<html lang="{{site.lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{copy.privacyTitle}}</title>
<link rel="canonical" href="{{site.url}}/privacy">
<link rel="stylesheet" href="site.css">
</head>
<body>
<main>
<h1>{{copy.privacyTitle}}</h1>
<p>{{copy.privacyBody}}</p>
<p><a href="index.html">{{copy.backToShelf}}</a> <a href="index.html#shelf">shelf</a></p>
</main>
</body>
</html>
`,
  'src/404.html': `<!doctype html>
<html lang="{{site.lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>{{copy.notFoundTitle}}</title>
<link rel="stylesheet" href="/site.css">
</head>
<body>
<main>
<h1>{{copy.notFoundTitle}}</h1>
<p>{{copy.notFoundBody}}</p>
<p><a href="/">{{copy.backToShelf}}</a></p>
</main>
</body>
</html>
`,
  'src/site.css': `@font-face{font-family:'Fixture';src:url(fonts/f.woff2) format('woff2');font-display:swap}
body{font-family:Fixture,sans-serif}
.spine{background:var(--cover);color:var(--ink)}
.f-house,.f-typed,.f-pixel,.f-round,.f-candy,.f-slab{font-weight:700}
`,
  'src/shelf.js': `document.addEventListener('DOMContentLoaded', function () { document.documentElement.className = 'js'; });\n`,
};
const WRANGLER = `{
  // the fixture's host settings
  "name": "mxaworks",
  "compatibility_date": "2026-11-01",
  "assets": { "directory": "./dist", "html_handling": "auto-trailing-slash", "not_found_handling": "404-page" },
  "routes": [{ "pattern": "fixture.test", "custom_domain": true }],
}
`;

/* every file of the fixture project, as { relative path: text or Buffer } */
function FILES() {
  const files = {
    'content/site.json': JSON.stringify(SITE(), null, 2) + '\n',
    'content/works.json': JSON.stringify(WORKS(), null, 2) + '\n',
    'wrangler.jsonc': WRANGLER,
    'public/_headers': fs.readFileSync(path.join(ROOT, 'public', '_headers')),   // the real policy and the real ads.txt run through the gate
    'public/ads.txt': fs.readFileSync(path.join(ROOT, 'public', 'ads.txt')),
    'public/og.png': OG(),
    'public/apple-touch-icon.png': ICON(),
    'public/favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#222"/></svg>\n',
    'public/fonts/f.woff2': Buffer.from('wOF2 fixture font'),
    'content/plates/alpha.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    'content/plates/beta.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  };
  for (const w of WORKS()) files[`content/marks/${w.mark}.svg`] = MARK;
  return Object.assign(files, TEMPLATES);
}

/* a project of its own in tests/.tmp-fx-NAME/. `change` is { relative path: new content, or null to delete the file }. */
function fixture(change = {}) {
  for (const f of fs.readdirSync(__dirname)) {   // clear what a stopped run left, but never what a run in parallel may still use
    if (f.startsWith('.tmp-fx-') && Date.now() - fs.statSync(path.join(__dirname, f)).mtimeMs > 10 * 60 * 1000) fs.rmSync(path.join(__dirname, f), { recursive: true, force: true });
  }
  const dir = fs.mkdtempSync(path.join(__dirname, '.tmp-fx-'));
  const abs = rel => path.join(dir, rel);
  const put = (rel, data) => { fs.mkdirSync(path.dirname(abs(rel)), { recursive: true }); fs.writeFileSync(abs(rel), data); };
  const fx = {
    dir, put,
    rm: rel => fs.rmSync(abs(rel), { recursive: true, force: true }),
    read: rel => fs.readFileSync(abs(rel), 'utf8'),
    exists: rel => fs.existsSync(abs(rel)),
    json: (rel, edit) => { const v = JSON.parse(fs.readFileSync(abs(rel), 'utf8')); const r = edit(v); put(rel, JSON.stringify(r === undefined ? v : r, null, 2) + '\n'); },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
  for (const [rel, data] of Object.entries(FILES())) put(rel, data);
  for (const [rel, data] of Object.entries(change)) { if (data === null) fx.rm(rel); else put(rel, data); }
  return fx;
}
function withFixture(change, body) {
  const fx = fixture(change);
  let result;
  try { result = body(fx); } catch (e) { fx.cleanup(); throw e; }
  if (result && typeof result.then === 'function') return result.finally(fx.cleanup);
  fx.cleanup();
  return result;
}

/* ------------------------------------------------------------------------------------------------ helpers of the tests */
const buildOk = (fx, out = 'dist') => { const r = build({ root: fx.dir, out }); assert.strictEqual(r.ok, true, 'the fixture must build:\n  ' + r.problems.join('\n  ')); return r; };
const filesOf = dir => { const out = {}; const walk = (d, rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, rel + e.name + '/'); else out[rel + e.name] = fs.readFileSync(p); } }; walk(dir); return out; };
const digest = dir => crypto.createHash('sha256').update(JSON.stringify(Object.entries(filesOf(dir)).map(([k, v]) => [k, v.toString('base64')]))).digest('hex');
const spoken = url => { const u = new URL(url); return (u.host + u.pathname).replace(/\/$/, ''); };
const byNewest = ws => ws.slice().sort((a, b) => b.no - a.no);
/* text with the comments of its language taken out, so a comment that names a work does not count as naming it */
const stripComments = (text, file) => /\.html?$/.test(file) ? text.replace(/<!--[\s\S]*?-->/g, '')
  : /\.(css|js)$/.test(file) ? text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
  : /\.txt$|^_headers$|^_redirects$/.test(file) ? text.replace(/^[ \t]*#.*$/gm, '') : text;

function register() {
  test('two builds of the same project give the same bytes', () => withFixture({}, fx => {
    buildOk(fx, 'dist-a'); buildOk(fx, 'dist-b');
    const a = filesOf(path.join(fx.dir, 'dist-a')), b = filesOf(path.join(fx.dir, 'dist-b'));
    assert.deepStrictEqual(Object.keys(a), Object.keys(b));
    for (const k of Object.keys(a)) assert.ok(a[k].equals(b[k]), k + ' differs between two builds');
    assert.ok(Object.keys(a).length > 10);
  }));

  test('the build writes the files the contract lists and nothing else: no partial, no content, no source', () => withFixture({}, fx => {
    const r = buildOk(fx);
    const expected = ['404.html', '_headers', 'ads.txt', 'apple-touch-icon.png', 'favicon.svg', 'fonts/f.woff2', 'index.html', 'og.png', 'plates/alpha.jpg', 'plates/beta.jpg', 'privacy.html', 'robots.txt', 'shelf.js', 'site.css', 'sitemap.xml', 'works.css'];
    assert.deepStrictEqual(r.files, expected);
    assert.deepStrictEqual(Object.keys(filesOf(r.out)).sort(), expected);
  }));

  test('public files are copied as they are, byte for byte', () => withFixture({ 'public/notes.txt': 'plain notes\n', 'public/blob.bin': Buffer.from([0, 1, 2, 255, 254]) }, fx => {
    const r = buildOk(fx);
    for (const f of ['notes.txt', 'blob.bin', 'og.png', '_headers', 'ads.txt', 'fonts/f.woff2']) assert.ok(fs.readFileSync(path.join(r.out, f)).equals(fs.readFileSync(path.join(fx.dir, 'public', f))), f + ' was changed');
  }));

  test('the page has exactly one data-work book per entry, newest first, with the entry\'s own text and address', () => withFixture({}, fx => {
    buildOk(fx);
    const works = byNewest(JSON.parse(fx.read('content/works.json')));
    const doc = parseHtml(fx.read('dist/index.html'));
    const shelf = findOne(doc, n => n.attrs.id === 'shelf');
    const books = findAll(shelf, n => n.tag === 'li' && n.attrs['data-work'] !== undefined);
    assert.deepStrictEqual(books.map(b => b.attrs['data-work']), works.map(w => w.id), 'one book for each entry, newest first');
    works.forEach((w, i) => {
      const b = books[i];
      assert.ok(hasClass(b, 'book') && hasClass(b, 'w-' + w.id) && hasClass(b, 'f-' + w.spine.face), w.id + ': classes');
      const d = findAll(b, n => n.tag === 'details');
      assert.strictEqual(d.length, 1);
      assert.strictEqual(d[0].attrs.id, w.id); assert.strictEqual(d[0].attrs.name, 'shelf');
      assert.strictEqual(d[0].attrs.open !== undefined, w.featured === true, w.id + ': only the featured book is open');
      assert.ok(findOne(d[0], n => n.tag === 'summary' && hasClass(n, 'spine')), w.id + ': a summary.spine');
      assert.strictEqual(findAll(b, n => n.tag === 'svg').length, 1, w.id + ': its mark');
      assert.strictEqual(textOf(findOne(b, n => n.tag === 'h2')), w.title);
      assert.strictEqual(textOf(findOne(b, n => hasClass(n, 'kind'))), w.kind);
      assert.strictEqual(textOf(findOne(b, n => hasClass(n, 'line'))), w.line);
      assert.deepStrictEqual(findAll(b, n => hasClass(n, 'about')).map(textOf), w.about);
      assert.deepStrictEqual(findAll(b, n => n.tag === 'li' && n.parent && hasClass(n.parent, 'notes')).map(textOf), w.notes);
      const takes = findAll(b, n => n.tag === 'a');
      if (w.status === 'shelf') {
        assert.strictEqual(takes.length, 1, w.id + ': one link');
        assert.ok(hasClass(takes[0], 'take')); assert.strictEqual(takes[0].attrs.href, w.url, w.id + ': the entry\'s own address');
      } else assert.strictEqual(takes.length, 0, w.id + ' is not out yet, so it has no link');
      assert.strictEqual(textOf(findOne(b, n => hasClass(n, 'host'))), spoken(w.url));
    });
    const rows = findAll(findOne(doc, n => n.attrs.id === 'catalogue'), n => n.tag === 'li');
    assert.deepStrictEqual(rows.map(r => r.attrs['data-work']), works.map(w => w.id), 'the catalogue repeats every work in the same order');
    rows.forEach((row, i) => {
      const links = findAll(row, n => n.tag === 'a');
      if (works[i].status === 'shelf') { assert.strictEqual(links.length, 1); assert.strictEqual(links[0].attrs.href, works[i].url); } else assert.strictEqual(links.length, 0);
    });
  }));

  test('a hostile entry comes out escaped: nothing in it runs, opens a tag or starts an attribute', () => withFixture({}, fx => {
    const hostile = { title: '</script><b>"x"</b> & \'q\'', kind: 'İzmir ışık ğüşiöç İĞÜŞÖÇ', line: '"quoted" <b>bold</b> &amp; done', about: ['a & b < c > d "e" \'f\'', '</details><h1>no</h1>'], notes: ['<i>note</i>'], subjects: ['x" onmouseover="y'], url: "https://alpha.fixture.test/a&b'c" };   // the build refuses quotes and angle brackets in an address, so the attribute test uses the two marks it lets through
    fx.json('content/works.json', ws => { Object.assign(ws[0], hostile); ws[0].plate.alt = 'x" onerror="alert(1)'; });
    fx.json('content/site.json', s => { s.name = 'Evil </script><script>alert(1)</script> & "Co"'; });
    buildOk(fx);
    const html = fx.read('dist/index.html');
    assert.ok(!html.includes('<script>alert('), 'a raw <script> from the data');
    assert.ok(!html.includes('</details><h1>no</h1>'), 'a raw closing tag from the data');
    assert.ok(html.includes('&lt;/script&gt;&lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; &#39;q&#39;'), 'the title is escaped (it is 25 characters, within the limit of 28)');
    assert.ok(html.includes('İzmir ışık ğüşiöç İĞÜŞÖÇ'), 'Turkish letters stay as they are');
    const doc = parseHtml(html);
    assert.deepStrictEqual(findAll(doc, n => Object.keys(n.attrs).some(k => /^on/.test(k))), [], 'no event handler');
    assert.strictEqual(findAll(doc, n => n.tag === 'h1').length, 1, 'no heading from the data');
    const book = findOne(doc, n => n.tag === 'li' && n.attrs['data-work'] === 'alpha');
    assert.strictEqual(textOf(findOne(book, n => n.tag === 'h2')), hostile.title);
    assert.strictEqual(textOf(findOne(book, n => hasClass(n, 'kind'))), hostile.kind);
    assert.strictEqual(textOf(findOne(book, n => hasClass(n, 'line'))), hostile.line);
    assert.deepStrictEqual(findAll(book, n => hasClass(n, 'about')).map(textOf), hostile.about);
    assert.strictEqual(findOne(book, n => n.tag === 'img').attrs.alt, 'x" onerror="alert(1)');
    assert.deepStrictEqual(Object.keys(findOne(book, n => n.tag === 'img').attrs).sort(), ['alt', 'height', 'src', 'width']);
    assert.strictEqual(findOne(book, n => hasClass(n, 'take')).attrs.href, hostile.url, 'the address round-trips through the attribute');
    const scripts = findAll(doc, n => n.tag === 'script');
    assert.deepStrictEqual(scripts.map(s => s.attrs.src || s.attrs.type), ['shelf.js', 'application/ld+json'], 'no script besides the page\'s own and the JSON-LD block');
    assert.strictEqual(JSON.parse(scripts[1].raw).name, 'Evil </script><script>alert(1)</script> & "Co"', 'the JSON-LD block cannot be closed from inside');
    assert.strictEqual(textOf(findOne(doc, n => n.tag === 'h1')), 'Evil </script><script>alert(1)</script> & "Co"');
  }));

  test('a fifth entry adds exactly one book and one catalogue row, and changes nothing else', () => withFixture({}, fx => {
    const before = buildOk(fx, 'dist-before');
    /* the text of one book: from its <li class="book ..."> up to the </li> that stands alone on a line */
    const bookHtml = (html, id) => html.split('<li class="book ').slice(1).map(s => '<li class="book ' + s.split('\n</li>\n')[0]).find(s => s.includes(`data-work="${id}"`));
    const html0 = fx.read('dist-before/index.html');
    fx.json('content/works.json', ws => { ws.push({ id: 'epsilon', no: 5, title: 'Epsilon', kind: 'The fifth work', line: 'New on the shelf.', about: ['The paragraph of epsilon.'], notes: ['Free'], subjects: ['Fifths'], status: 'shelf', since: '2026-12-01', year: 2026, url: 'https://epsilon.fixture.test/', spine: { cover: '#112233', ink: '#eeeeee', band: '#aa3355', face: 'typed', w: 1.1, h: 0.9 }, mark: 'm-epsilon' }); });
    fx.put('content/marks/m-epsilon.svg', MARK);
    const after = buildOk(fx, 'dist-after');
    const html1 = fx.read('dist-after/index.html');
    const books = html => findAll(findOne(parseHtml(html), n => n.attrs.id === 'shelf'), n => n.tag === 'li' && n.attrs['data-work'] !== undefined).map(b => b.attrs['data-work']);
    const rows = html => findAll(findOne(parseHtml(html), n => n.attrs.id === 'catalogue'), n => n.tag === 'li').map(b => b.attrs['data-work']);
    assert.deepStrictEqual(books(html0), ['alpha', 'beta', 'gamma', 'delta']);
    assert.deepStrictEqual(books(html1), ['epsilon', 'alpha', 'beta', 'gamma', 'delta'], 'one more book, and it comes first');
    assert.deepStrictEqual(rows(html1), ['epsilon', 'alpha', 'beta', 'gamma', 'delta'], 'one more row in the catalogue');
    for (const id of ['alpha', 'beta', 'gamma', 'delta']) assert.strictEqual(bookHtml(html1, id), bookHtml(html0, id), 'the book of ' + id + ' must not change');
    assert.ok(bookHtml(html0, 'alpha'), 'the comparison found the books');
    const lines = css => css.split('\n').filter(l => l.startsWith('.w-'));
    const css0 = lines(fx.read('dist-before/works.css')), css1 = lines(fx.read('dist-after/works.css'));
    assert.strictEqual(css1.length, css0.length + 1, 'one more rule in works.css');
    assert.ok(css1.some(l => l.startsWith('.w-epsilon{--cover:#112233;--ink:#eeeeee;--band:#aa3355;--spine-w:1.1;--spine-h:0.9;--title-len:7;--title-word:7}')));
    for (const f of ['robots.txt', 'sitemap.xml', 'privacy.html', '404.html', 'site.css']) assert.ok(fs.readFileSync(path.join(before.out, f)).equals(fs.readFileSync(path.join(after.out, f))), f + ' must not change');
    assert.deepStrictEqual(after.files, before.files, 'no new file: epsilon has no plate');
  }));

  test('works.css holds one rule per work, made from its spine fields', () => withFixture({}, fx => {
    buildOk(fx);
    const rules = fx.read('dist/works.css').split('\n').filter(l => l.startsWith('.w-'));
    const works = JSON.parse(fx.read('content/works.json')).sort((a, b) => a.no - b.no);
    assert.deepStrictEqual(rules, works.map(w => `.w-${w.id}{--cover:${w.spine.cover};--ink:${w.spine.ink};--band:${w.spine.band};--spine-w:${w.spine.w};--spine-h:${w.spine.h};--title-len:${[...w.title].length};--title-word:${Math.max(...w.title.split(/\s+/).map(s => [...s].length))}}`));
    assert.ok(!/style\s*=/.test(fx.read('dist/index.html')), 'the page carries no style attribute');
  }));

  /* a bad entry is refused with a message that names it, and nothing is written */
  const BAD = [
    ['an id used twice', ws => { ws[1].id = 'alpha'; }, /this id is used twice/],
    ['a number used twice', ws => { ws[0].no = 3; }, /no 3 is used twice/],
    ['no title', ws => { delete ws[0].title; }, /title is missing/],
    ['a title of 29 characters (at most 28, docs/CONTRACT.md section 11)', ws => { ws[0].title = 'x'.repeat(29); }, /title is 29 characters, at most 28/],
    ...['shelf', 'catalogue', 'desk', 'desk-title'].map(id => [`the id ${id}, which the page uses itself`, ws => { ws[0].id = id; }, /this id is used by the page itself \(shelf, catalogue, desk and names that end in -title are taken\)/]),
    ...[...'ĞğİŞş'].map(ch => [`a title with ${ch} in the candy lettering, which has no ${ch}`, ws => { ws[2].title = 'Ka' + ch + 'a'; }, new RegExp(`works\\.json entry 3 \\(gamma\\): the lettering candy has no ${ch}: pick another spine\\.face`)]),
    ['a colour that is not six lower-case hex digits', ws => { ws[0].spine.cover = '#FFF'; }, /spine\.cover must be a colour/],
    ['an unknown lettering', ws => { ws[0].spine.face = 'comic'; }, /spine\.face must be one of/],
    /* names every object answers to are unknown letterings like any other: the build says so and does not fall over */
    ...['constructor', '__proto__', 'toString', 'hasOwnProperty'].map(face => [`a lettering called ${face}`, ws => { ws[0].spine.face = face; }, /spine\.face must be one of/]),
    ['a spine that is too wide', ws => { ws[0].spine.w = 2; }, /spine\.w must be a number from 0\.7 to 1\.4/],
    ['an address that is not https', ws => { ws[0].url = 'http://alpha.fixture.test/'; }, /url must be an https address/],
    ['an address with a query', ws => { ws[0].url = 'https://alpha.fixture.test/?a=1'; }, /url must be an https address/],
    ['an address with a #', ws => { ws[0].url = 'https://alpha.fixture.test/#x'; }, /url must be an https address/],
    ['a mark file that is not there', ws => { ws[0].mark = 'nope'; }, /content\/marks\/nope\.svg does not exist/],
    ['a plate file that is not there', ws => { ws[0].plate.file = 'nope.jpg'; }, /content\/plates\/nope\.jpg does not exist/],
    ['an em dash in a text', ws => { ws[0].line = 'one ' + EM + ' two'; }, /holds an em dash/],
    ['a text that is not in normal form', ws => { ws[0].line = 'é'; }, /not in normal form/],
    ['a work on the shelf without since', ws => { delete ws[0].since; }, /needs since/],
    ['a featured work that is not out yet', ws => { ws[1].featured = true; }, /only a work on the shelf can be featured/],
    ['two featured works', ws => { ws[2].featured = true; }, /at most one work may be featured/],
    ['an empty about list', ws => { ws[0].about = []; }, /about must be a list of 1 to 3 texts/],
    ['a year that is not a year', ws => { ws[0].year = 26; }, /year must be a year/],
  ];
  for (const [what, edit, message] of BAD) {
    test(`a bad entry is refused with its name in the message, and nothing is written: ${what}`, () => withFixture({}, fx => {
      fx.json('content/works.json', edit);
      const r = build({ root: fx.dir, out: 'dist' });
      assert.strictEqual(r.ok, false);
      assert.ok(r.problems.some(p => message.test(p)), `no problem matches ${message}:\n  ${r.problems.join('\n  ')}`);
      assert.ok(r.problems.some(p => /works\.json(\[| entry |:)/.test(p)), 'the message says where the entry is');
      assert.ok(!fx.exists('dist'), 'nothing was written');
    }));
  }

  const BAD_FILES = [
    ['a missing site.json', { 'content/site.json': null }, /site\.json is missing/],
    ['a works.json that is not JSON', { 'content/works.json': '[{"id": ' }, /works\.json is not valid JSON/],
    ['a site address with a slash at the end', { 'content/site.json': JSON.stringify(Object.assign(SITE(), { url: 'https://fixture.test/' })) }, /site\.json url: must be https:\/\/host/],
    ['a description of 161 characters', { 'content/site.json': JSON.stringify(Object.assign(SITE(), { description: 'd'.repeat(161) })) }, /at most 160/],
    ['a name that does not exist in a template', { 'src/index.html': TEMPLATES['src/index.html'].replace('{{copy.skipLink}}', '{{copy.nope}}') }, /nothing is called copy\.nope/],
    ['a stray {{ in a template', { 'src/privacy.html': TEMPLATES['src/privacy.html'].replace('<h1>', '<h1>{{ ') }, /src\/privacy\.html|stray|tag/],
    ['a missing 404 page', { 'src/404.html': null }, /src\/404\.html is missing/],
    ['a missing style sheet', { 'src/site.css': null }, /src\/site\.css is missing/],
    ['a mark that holds a script', { 'content/marks/m-alpha.svg': '<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>' }, /may hold only plain shapes \(.*\), not <script>/],
    ['a mark with a style attribute', { 'content/marks/m-alpha.svg': '<svg viewBox="0 0 10 10"><circle style="fill:red" r="1"/></svg>' }, /may not carry the attribute style/],
  ];
  for (const [what, change, message] of BAD_FILES) {
    test(`a bad file is refused with a message and nothing is written: ${what}`, () => withFixture(change, fx => {
      const r = build({ root: fx.dir, out: 'dist' });
      assert.strictEqual(r.ok, false);
      assert.ok(r.problems.some(p => message.test(p)), `no problem matches ${message}:\n  ${r.problems.join('\n  ')}`);
      assert.ok(!fx.exists('dist'), 'nothing was written');
    }));
  }

  test('every problem is listed at once, not only the first', () => withFixture({}, fx => {
    fx.json('content/works.json', ws => { ws[0].title = ''; ws[1].spine.cover = 'red'; ws[2].url = 'ftp://x.test/'; ws[3].id = 'Bad Id'; });
    const r = build({ root: fx.dir, out: 'dist' });
    assert.strictEqual(r.ok, false);
    assert.ok(r.problems.length >= 4, r.problems.join('\n'));
    assert.ok(!fx.exists('dist'));
  }));

  test('a refused build leaves an earlier build exactly as it was', () => withFixture({}, fx => {
    buildOk(fx);
    const was = digest(path.join(fx.dir, 'dist'));
    fx.json('content/works.json', ws => { ws[0].spine.cover = 'nope'; });
    const r = build({ root: fx.dir, out: 'dist' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(digest(path.join(fx.dir, 'dist')), was, 'the earlier dist was touched');
  }));

  test('check mode writes nothing, and the output must be a folder named dist-something inside the project', () => withFixture({}, fx => {
    const r = build({ root: fx.dir, out: 'dist', check: true });
    assert.strictEqual(r.ok, true); assert.ok(!fx.exists('dist'));
    for (const bad of ['..', 'tests', 'src', '.', 'content/x', '../dist']) assert.throws(() => build({ root: fx.dir, out: bad }), /refusing to build into/, bad);
    assert.strictEqual(build({ root: fx.dir, out: 'dist-ok' }).ok, true);
  }));

  test('a public file that clashes with a generated one is refused, not silently replaced', () => withFixture({ 'public/robots.txt': 'User-agent: *\nDisallow: /\n' }, fx => {
    let refused = false;
    try { refused = build({ root: fx.dir, out: 'dist' }).ok === false; } catch (e) { refused = /two sources want to write robots\.txt/.test(e.message); }
    assert.ok(refused, 'the clash must stop the build');
    assert.ok(!fx.exists('dist/robots.txt'));
  }));

  /* the rules of docs/CONTRACT.md section 11, each test able to fail without the code behind it */
  const refusedWith = (fx, rx, out = 'dist') => {
    const r = build({ root: fx.dir, out });
    assert.strictEqual(r.ok, false, `the build let it through (expected ${rx})`);
    assert.ok(r.problems.some(p => rx.test(p)), `no problem matches ${rx}:\n  ${r.problems.join('\n  ')}`);
    assert.ok(!fx.exists(out), 'nothing was written');
  };

  test('a title may have 28 letters and not 29, and works.css gives each work --title-len, its number of letters ("İzmir" is 5), and --title-word, the letters of its longest word', () => withFixture({}, fx => {
    const t28 = 'İzmir ışığı, Şile çöğüşü ÜÖÇ';
    assert.strictEqual([...t28].length, 28, 'the test title has 28 letters');
    assert.strictEqual(t28, t28.normalize('NFC'), 'the test title is in normal form');
    fx.json('content/works.json', ws => { ws[0].title = t28; ws[3].title = 'İzmir'; });
    buildOk(fx);
    const css = fx.read('dist/works.css');
    assert.match(css, /^\.w-alpha\{[^}\n]*;--title-len:28;--title-word:6\}$/m, 'a title of 28 letters gives --title-len:28, and its longest words ("ışığı," and "çöğüşü") --title-word:6');
    assert.match(css, /^\.w-delta\{[^}\n]*;--title-len:5;--title-word:5\}$/m, '"İzmir" is 5 letters (6 bytes): --title-len:5, and one word of 5: --title-word:5');
    for (const w of JSON.parse(fx.read('content/works.json'))) assert.match(css, new RegExp(`^\\.w-${w.id}\\{[^}\\n]*;--title-len:${[...w.title].length};--title-word:${Math.max(...w.title.split(/\s+/).map(s => [...s].length))}\\}$`, 'm'), `${w.id}: --title-len and --title-word`);
    fx.json('content/works.json', ws => { ws[0].title = t28 + 'x'; });
    refusedWith(fx, /works\.json entry 1 \(alpha\): title is 29 characters, at most 28/, 'dist-29');
  }));

  test('the letters candy lacks are refused only in candy: candy keeps the Turkish letters it has, and every other lettering takes all of them', () => withFixture({}, fx => {
    fx.json('content/works.json', ws => { ws[2].title = 'Ç ç Ö ö Ü ü ı'; });
    assert.strictEqual(build({ root: fx.dir, out: 'dist', check: true }).ok, true, 'candy has Ç ç Ö ö Ü ü ı');
    for (const face of ['house', 'typed', 'pixel', 'round', 'slab']) {
      fx.json('content/works.json', ws => { ws[2].title = 'Ğ ğ İ Ş ş'; ws[2].spine.face = face; });
      const r = build({ root: fx.dir, out: 'dist', check: true });
      assert.ok(r.ok, `the title "Ğ ğ İ Ş ş" in the lettering ${face}:\n  ${r.problems.join('\n  ')}`);
    }
    fx.json('content/works.json', ws => { ws[2].title = 'Ğ ğ İ Ş ş'; ws[2].spine.face = 'candy'; });
    refusedWith(fx, /the lettering candy has no Ğ ğ İ Ş ş: pick another spine\.face/);
  }));

  test('an address with letters outside ASCII is printed decoded ("/şeker"), still escaped, while its links keep the encoded form', () => withFixture({}, fx => {
    const seker = 'https://shared.fixture.test/%C5%9Feker', tag = 'https://shared.fixture.test/a%3Cb%22c';
    fx.json('content/works.json', ws => { ws[2].url = seker; ws[3].url = tag; });
    buildOk(fx);
    const html = fx.read('dist/index.html');
    const doc = parseHtml(html);
    const book = id => findOne(doc, n => n.tag === 'li' && n.attrs['data-work'] === id);
    assert.strictEqual(textOf(findOne(book('gamma'), n => hasClass(n, 'host'))), 'shared.fixture.test/şeker', 'the address as a person says it');
    assert.strictEqual(findOne(book('gamma'), n => hasClass(n, 'take')).attrs.href, seker, 'the link keeps the encoded address');
    const row = findOne(findOne(doc, n => n.attrs.id === 'catalogue'), n => n.tag === 'li' && n.attrs['data-work'] === 'gamma');
    assert.strictEqual(findOne(row, n => n.tag === 'a').attrs.href, seker, 'the catalogue links the encoded address too');
    assert.ok(!html.includes('href="https://shared.fixture.test/şeker"'), 'no link with the decoded address');
    assert.strictEqual(textOf(findOne(book('delta'), n => hasClass(n, 'host'))), 'shared.fixture.test/a<b"c', 'a decoded < or " is shown as it is');
    assert.ok(html.includes('shared.fixture.test/a&lt;b&quot;c') && !html.includes('/a<b"c'), 'and written escaped, so it opens no tag');
  }));

  test('a wrong name is found in a branch that shows only when every work is on the shelf, only when none is out yet, or only for a work that is not out but has a date', () => {
    /* none of these three shows with the fixture's own works (one of them is not out, and that one has no date), so only the stand-ins can find the name */
    const cases = [
      ['{{#if hasWorks}}{{#unless hasSoon}}{{copy.nope}}{{/unless}}{{/if}}', 'works that are all on the shelf'],
      ['{{#if hasWorks}}{{#unless liveCount}}{{copy.nope}}{{/unless}}{{/if}}', 'works of which none is out yet'],
      ['{{#each works}}{{#if hasSince}}{{#unless isLive}}{{copy.nope}}{{/unless}}{{/if}}{{/each}}', 'a work of every kind'],
    ];
    for (const [branch, label] of cases) {
      const index = TEMPLATES['src/index.html'];
      const at = index.lastIndexOf('</main>');
      assert.ok(at > 0, 'the fixture page has a <main>');
      withFixture({ 'src/index.html': index.slice(0, at) + branch + index.slice(at) }, fx => {
        const r = build({ root: fx.dir, out: 'dist' });
        assert.strictEqual(r.ok, false, `${branch} must stop the build`);
        const found = r.problems.filter(p => /nothing is called copy\.nope/.test(p));
        assert.ok(found.length > 0, `${branch}: the wrong name is named:\n  ${r.problems.join('\n  ')}`);
        assert.ok(found.some(p => p.includes(`(found when the page was tried with ${label})`)), `${branch}: found with ${label}:\n  ${found.join('\n  ')}`);
        assert.ok(!fs.existsSync(path.join(fx.dir, 'dist')), 'and nothing is written');
      });
    }
  });

  test('the stand-ins try firstFeatured both ways: a wrong name behind it is found whether or not the real first book is featured', () => {
    /* the fixture's first book (alpha) is featured, so only a stand-in shows the "not featured" branch; with no featured book, only a stand-in shows the other */
    const index = TEMPLATES['src/index.html'], at = index.lastIndexOf('</main>');
    for (const [branch, label, unfeature] of [
      ['{{#if hasWorks}}{{#unless firstFeatured}}{{copy.nope}}{{/unless}}{{/if}}', 'works that are all on the shelf', false],
      ['{{#if firstFeatured}}{{copy.nope}}{{/if}}', 'a work of every kind', true],
    ]) {
      withFixture({ 'src/index.html': index.slice(0, at) + branch + index.slice(at) }, fx => {
        if (unfeature) fx.json('content/works.json', ws => { ws.forEach(w => { delete w.featured; }); });
        refusedWith(fx, new RegExp(`nothing is called copy\\.nope here \\(found when the page was tried with ${label}\\)`));
      });
    }
  });

  test('a wrong name in the "soon" branch stops the build while every work is on the shelf, and when there is no work at all', () => {
    const typo = T => T.replace('{{copy.soonLine}}', '{{copy.soonLyne}}');
    const allLive = ws => { ws.forEach(w => { if (w.status !== 'shelf') { w.status = 'shelf'; w.since = '2026-11-28'; } }); };
    withFixture({}, fx => { fx.json('content/works.json', allLive); buildOk(fx); });                                   // the right name builds
    withFixture({ 'content/works.json': '[]\n' }, fx => { buildOk(fx); });
    withFixture({ 'src/_book.html': typo(TEMPLATES['src/_book.html']) }, fx => {
      fx.json('content/works.json', allLive);
      refusedWith(fx, /_book\.html line \d+: nothing is called copy\.soonLyne here \(found when the page was tried with a work of every kind\)/);
    });
    withFixture({ 'src/_book.html': typo(TEMPLATES['src/_book.html']), 'content/works.json': '[]\n' }, fx => {
      refusedWith(fx, /nothing is called copy\.soonLyne/);
    });
  });

  test('a picture in public/plates with the name of a work\'s picture is a clash; two works may share one picture', () => {
    withFixture({ 'public/plates/alpha.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x00]) }, fx => refusedWith(fx, /two sources want to write plates\/alpha\.jpg/));
    withFixture({}, fx => {
      fx.json('content/works.json', ws => { ws[1].plate.file = 'alpha.jpg'; });
      const r = buildOk(fx);
      assert.deepStrictEqual(r.files.filter(f => f.startsWith('plates/')), ['plates/alpha.jpg'], 'one copy of the shared picture');
      assert.strictEqual(fx.read('dist/index.html').split('src="plates/alpha.jpg"').length - 1, 2, 'both books show it');
    });
  });

  /* a mark goes into the page as it is: the build takes only plain shapes, painted with currentColor or plain #rrggbb colours */
  const IN_MARK = inner => `<svg viewBox="0 0 10 10" aria-hidden="true" focusable="false">${inner}</svg>\n`;
  const DOT = '<circle cx="5" cy="5" r="4" fill="currentColor"/>';
  /* a mark painted with n different colours, and a mark of exactly n characters (as the build reads it, without the end of line) */
  const PAINTS = n => IN_MARK(['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'].slice(0, n).map((c, i) => `<circle cx="5" cy="5" r="${i + 1}" fill="${c}"/>`).join(''));
  const SIZED = n => { const m = IN_MARK('<path fill="currentColor" d="M0 0"/>').trim(); return m.replace('M0 0', 'M0 0' + ' '.repeat(n - m.length)) + '\n'; };
  const MARK_ATTACKS = [
    ['an <img> from another host', IN_MARK('<img src="https://x.test/p.gif" alt="">'), /not <img>/],
    ['an <iframe>', IN_MARK('<iframe src="privacy.html"></iframe>'), /not <iframe>/],
    ['markup that closes the book around it', IN_MARK(DOT + '</svg></span></summary></details></li></ol><h1>no</h1><ol><li><details><summary><span><svg viewBox="0 0 10 10">'), /not <span>/],
    ['an id', IN_MARK('<circle id="c1" cx="5" cy="5" r="4" fill="currentColor"/>'), /may not carry the attribute id/],
    ['a class', IN_MARK('<circle class="take" cx="5" cy="5" r="4" fill="currentColor"/>'), /may not carry the attribute class/],
    ['text', IN_MARK(DOT + 'MXA'), /holds text or broken markup/],
    /* an emblem may wear its work's colours, but only as six lower-case hex digits: nothing a browser has to look up or fetch */
    ...[['a named colour', 'fill', 'red'], ['a colour in three digits', 'fill', '#f00'], ['a colour in capitals', 'fill', '#FF0000'], ['a colour with a see-through part', 'fill', '#ff000080'], ['an rgb() colour', 'stroke', 'rgb(255,0,0)'], ['a paint fetched by address', 'fill', 'url(#p)']]
      .map(([what, attr, value]) => [what, IN_MARK(`<circle cx="5" cy="5" r="4" ${attr}="${value}"/>`), value.startsWith('url') ? /has a value it may not carry in fill/ : new RegExp(`must draw with currentColor or a #rrggbb colour \\(six lower-case hex digits\\), not ${attr}="${value.replace(/[()]/g, '\\$&')}"`)]),
    ['two <svg> roots', IN_MARK(DOT).trim() + IN_MARK(DOT), /may hold only one <svg>/],
    /* an emblem is a small square drawing of a few flat colours (docs/CONTRACT.md section 12) */
    ['a viewBox that is not square', IN_MARK(DOT).replace('0 0 10 10', '0 0 10 12'), /needs a square viewBox that starts at 0 0 \(like "0 0 100 100"\), not "0 0 10 12"/],
    ['a viewBox that does not start at 0 0', IN_MARK(DOT).replace('0 0 10 10', '2 0 10 10'), /needs a square viewBox that starts at 0 0 \(like "0 0 100 100"\), not "2 0 10 10"/],
    ['six colours', PAINTS(6), /paints with 6 colours \(#111111, #222222, #333333, #444444, #555555, #666666\), at most five/],
    ['4201 characters', SIZED(4201), /is 4201 characters, at most 4200/],
  ];
  for (const [what, svg, rx] of MARK_ATTACKS) {
    test(`a mark that is not plain shapes is refused: ${what}`, () => withFixture({ 'content/marks/m-alpha.svg': svg }, fx => {
      refusedWith(fx, new RegExp('content/marks/m-alpha\\.svg .*' + rx.source));
    }));
  }
  test('a mark of plain shapes builds, in currentColor or in #rrggbb colours (g, transform, fill-rule, a stroke, xmlns), and so does every mark in content/marks', () => {
    const fine = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><g fill="currentColor" transform="rotate(8 24 24)"><path fill-rule="evenodd" d="M2 2h44v44H2z M10 10h28v28H10z"/></g><circle cx="24" cy="24" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path fill="#c03a32" stroke="#1f2a5c" d="M20 20h8v8h-8z"/></svg>\n';
    withFixture({ 'content/marks/m-alpha.svg': fine }, fx => { buildOk(fx); assert.ok(fx.read('dist/index.html').includes(fine.trim()), 'the mark is on the page as it is'); });
    assert.strictEqual(markProblem(PAINTS(5).trim()), '', 'five colours are allowed');
    assert.strictEqual(markProblem(SIZED(4200).trim()), '', '4200 characters are allowed');
    assert.strictEqual(SIZED(4200).trim().length, 4200, 'the long test mark has 4200 characters');
    const dir = path.join(ROOT, 'content', 'marks');
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.svg'))) assert.strictEqual(markProblem(fs.readFileSync(path.join(dir, f), 'utf8').trim()), '', 'content/marks/' + f);
  });

  /* the template language (tools/template.js) */
  test('template: a value is escaped, an unknown name stops the build, a stray brace stops it, and only markSvg and jsonLd may be raw', () => {
    assert.strictEqual(render('<p>{{a}}</p>', { a: '<b>"&\'' }), '<p>&lt;b&gt;&quot;&amp;&#39;</p>');
    assert.throws(() => render('{{missing}}', { a: 1 }), /nothing is called missing/);
    assert.throws(() => render('x {{ y', {}), /stray/);
    assert.throws(() => render('x }} y', {}), /stray/);
    assert.throws(() => render('{{{a}}}', { a: '<b>' }), /not allowed/);
    assert.strictEqual(render('{{{markSvg}}}', { markSvg: '<svg/>' }), '<svg/>');
    assert.throws(() => render('{{#each a}}x', { a: [] }), /never closed/);
    assert.throws(() => render('{{#bogus a}}x{{/bogus}}', { a: [] }), /unknown block/);
  });

  test('template: each, if and unless follow the value; a partial sees the scope it is used in; a partial that includes itself stops', () => {
    assert.strictEqual(render('{{#each xs}}[{{n}}]{{/each}}', { xs: [{ n: 1 }, { n: 2 }] }), '[1][2]');
    assert.strictEqual(render('{{#each xs}}x{{/each}}', { xs: [] }), '');
    assert.strictEqual(render('{{#if a}}yes{{/if}}{{#unless a}}no{{/unless}}', { a: '' }), 'no');
    assert.strictEqual(render('{{#if a}}yes{{/if}}{{#unless a}}no{{/unless}}', { a: 'text' }), 'yes');
    assert.strictEqual(render('{{#if a}}yes{{/if}}{{#unless a}}no{{/unless}}', { a: [] }), 'no');
    assert.strictEqual(render('{{#each xs}}{{> p}}{{/each}}', { site: 'S', xs: [{ n: 1 }] }, { partials: { p: '{{n}}{{site}}' } }), '1S', 'the item first, then the page');
    assert.throws(() => render('{{> loop}}', {}, { partials: { loop: 'a{{> loop}}' } }), /nested too deep/);
    assert.throws(() => render('{{> nope}}', {}), /no partial _nope\.html/);
  });

  /* the one test on the real tree: the data file is the only place a work is written */
  test('no work\'s name or address is written in src/ or public/ (comments aside): the data file is the only copy', () => {
    const works = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'works.json'), 'utf8'));
    assert.ok(works.length >= 1);
    const found = [];
    const scan = dir => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { scan(p); continue; }
        if (!/\.(html|css|js|svg|json|xml|txt)$/.test(e.name) && !['_headers', '_redirects'].includes(e.name)) continue;
        if (/fonts[\\/]OFL\.txt$/.test(p)) continue;   // a licence text, not the site's writing
        const text = stripComments(fs.readFileSync(p, 'utf8'), e.name);
        for (const w of works) for (const needle of [w.title, w.url, w.url.replace(/^https:\/\//, '').replace(/\/$/, '')]) if (text.includes(needle)) found.push(`${path.relative(ROOT, p)} writes "${needle}" (${w.id})`);
      }
    };
    scan(path.join(ROOT, 'src')); scan(path.join(ROOT, 'public'));
    assert.deepStrictEqual(found, []);
  });
}

module.exports = { fixture, withFixture, png, WORKS, SITE, TEMPLATES, FILES, stripComments };
if (require.main === module) { register(); run(); }
