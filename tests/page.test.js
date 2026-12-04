/* The pages as text, no browser: the hooks other parts rely on (docs/CONTRACT.md section 6), nothing the host's
   policy forbids (section 7), the six letterings (section 8), the head and the three pages' parts.
   Run: node run.js page */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, run, assert, ROOT, built, read } = require('./lib');
const { FACES, ORNAMENTS, build } = require('../tools/build');
const { makeDist } = require('../tools/make-dist');
const { escapeHtml: esc } = require('../tools/template');

const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'site.json'), 'utf8'));
const works = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'works.json'), 'utf8')).slice().sort((a, b) => b.no - a.no);
const copy = site.copy;
const PAGES = ['index.html', 'privacy.html', '404.html'];
const FAMILY = { house: 'Libre Franklin', typed: 'Courier Prime', pixel: 'Pixelify Sans', round: 'Grandstander', candy: 'Lilita One', slab: 'Alfa Slab One' };
const FILE = { house: 'libre-franklin', typed: 'courier-prime', pixel: 'pixelify-sans', round: 'grandstander', candy: 'lilita-one', slab: 'alfa-slab-one' };
const RANGE = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
};
const EM_DASH = String.fromCharCode(0x2014);

/* the site's mark, as every page's sign carries it in front of the name (src/_logo.html) */
const LOGO = fs.readFileSync(path.join(ROOT, 'src', '_logo.html'), 'utf8');
const cache = {};
const page = name => cache[name] || (cache[name] = read(name));
const count = (text, part) => text.split(part).length - 1;
const bare = url => url.replace(/\/$/, '');

/* every start tag of a page: [{ name, attrs: { name: value }, at }] */
function tags(html) {
  const out = [];
  const clean = html.replace(/<!--[\s\S]*?-->/g, m => ' '.repeat(m.length)).replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, (m, a, b) => a + ' '.repeat(m.length - a.length - b.length) + b);
  const rx = /<([a-zA-Z][\w-]*)((?:\s+[^\s=>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g;
  let m;
  while ((m = rx.exec(clean))) {
    const attrs = {};
    const ra = /([^\s=>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let a;
    while ((a = ra.exec(m[2]))) attrs[a[1].toLowerCase()] = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : '';
    out.push({ name: m[1].toLowerCase(), attrs, at: m.index });
  }
  return out;
}
/* the inside of the list with id=shelf, cut into one piece per book */
function books() {
  const html = page('index.html');
  const start = html.indexOf('<ol id="shelf">');
  assert.ok(start >= 0, 'index.html has no <ol id="shelf">');
  const end = html.indexOf('</ol>', start);
  return html.slice(start, end).split('<li class="book ').slice(1).map(s => '<li class="book ' + s);
}
function catalogueRows() {
  const html = page('index.html');
  const start = html.indexOf('<ol id="catalogue">');
  assert.ok(start >= 0, 'index.html has no <ol id="catalogue">');
  return html.slice(start, html.indexOf('</ol>', start)).split('<li data-work="').slice(1).map(s => '<li data-work="' + s);
}
const cardOf = block => { const a = block.indexOf('<section class="card"'); return a < 0 ? '' : block.slice(a, block.indexOf('</section>', a)); };
const spineOf = block => { const a = block.indexOf('<summary class="spine">'); return a < 0 ? '' : block.slice(a, block.indexOf('</summary>', a)); };

/* the rules of site.css: [{ selectors, body, media }] (one level of @media; @font-face kept as its own kind) */
function cssRules(text) {
  const out = [];
  const src = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
  let i = 0;
  const walk = (until, media) => {
    while (i < src.length) {
      const open = src.indexOf('{', i), close = src.indexOf('}', i);
      if (close >= 0 && (open < 0 || close < open)) { i = close + 1; if (until) return; continue; }
      if (open < 0) { i = src.length; return; }
      const head = src.slice(i, open).trim();
      i = open + 1;
      if (/^@keyframes/.test(head)) { let depth = 1; while (i < src.length && depth > 0) { const c = src[i++]; if (c === '{') depth++; else if (c === '}') depth--; } continue; }
      if (/^@media/.test(head) || /^@supports/.test(head)) { walk(true, head); continue; }
      const end = src.indexOf('}', i);
      out.push({ selectors: head, body: src.slice(i, end), media });
      i = end + 1;
    }
  };
  walk(false, '');
  return out;
}
/* every block of a style sheet whose head matches rx, at any depth: [{ head, inner, path }] (path: the heads of the blocks around it) */
function blocks(text, rx) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length));
  const out = [];
  const scan = (from, to, path) => {
    let i = from;
    while (i < to) {
      const open = src.indexOf('{', i);
      if (open < 0 || open >= to) return;
      const head = src.slice(i, open).trim();
      let d = 1, j = open + 1;
      while (j < to && d > 0) { const c = src[j++]; if (c === '{') d++; else if (c === '}') d--; }
      if (rx.test(head)) out.push({ head, inner: src.slice(open + 1, j - 1), path });
      if (head.startsWith('@')) scan(open + 1, j - 1, path.concat(head));
      i = j;
    }
  };
  scan(0, src.length, []);
  return out;
}
const decl = (body, prop) => { const m = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)').exec(body); return m ? m[1].trim() : null; };
function tokens() {
  const root = cssRules(read('site.css')).find(r => r.selectors === ':root' && !r.media);
  assert.ok(root, 'site.css has no :root rule');
  const t = {};
  for (const m of root.body.matchAll(/--([\w-]+)\s*:\s*([^;]+)/g)) t[m[1]] = m[2].trim();
  return t;
}
const rgbOf = hex => [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16));
function contrast(a, b) {
  const lum = hex => { const [r, g, bl] = rgbOf(hex).map(v => v / 255).map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/* ---------------------------------------------------------------- the build */

test('the site builds, and its three pages, style sheets and script are there', () => {
  const out = built();
  for (const f of PAGES.concat(['site.css', 'works.css', 'shelf.js'])) assert.ok(fs.existsSync(path.join(out, f)), f + ' is missing from the build');
  assert.ok(works.length > 0, 'works.json lists no work');
});

/* ---------------------------------------------------------------- contract section 6 */

test('contract 6: every work is one book on the shelf, in the order of the data, with its details, spine and card', () => {
  const list = books();
  assert.strictEqual(list.length, works.length, `the shelf holds ${list.length} books, works.json ${works.length}`);
  works.forEach((w, i) => {
    const b = list[i];
    /* the featured book's <li> also says so (book-flagged): the pile gives its flag room without :has (docs/CONTRACT.md section 12) */
    assert.ok(b.startsWith(`<li class="book w-${w.id} f-${w.spine.face}${w.featured === true ? ' book-flagged' : ''}" data-work="${w.id}">`), `book ${i + 1} should be ${w.id}, starting with its exact <li>; it starts ${b.slice(0, 90)}`);
    const d = tags(b).find(t => t.name === 'details');
    assert.ok(d, `${w.id}: no <details>`);
    assert.strictEqual(d.attrs.id, w.id, `${w.id}: details id`);
    assert.strictEqual(d.attrs.name, 'shelf', `${w.id}: details name`);
    assert.strictEqual('open' in d.attrs, w.featured === true, `${w.id}: open must be there exactly when the work is featured`);
    const s = b.indexOf('<summary class="spine">'), c = b.indexOf('<section class="card"');
    assert.ok(s > 0 && c > s, `${w.id}: needs <summary class="spine"> and then <section class="card"> inside its details`);
    assert.ok(c < b.indexOf('</details>'), `${w.id}: the card must sit inside the details`);
  });
  assert.ok(works.filter(w => w.featured).length <= 1, 'at most one featured work');
});

test('contract 6: a work on the shelf has exactly one take link; a work not out yet is linked nowhere', () => {
  const index = page('index.html');
  const list = books();
  works.forEach((w, i) => {
    const card = cardOf(list[i]);
    if (w.status === 'shelf') {
      assert.strictEqual(count(card, `<a class="take" href="${esc(w.url)}">`), 1, `${w.id}: its card needs exactly one <a class="take" href="${w.url}">`);
      assert.strictEqual(count(card, 'class="take"'), 1, `${w.id}: one take link only`);
    } else {
      for (const p of PAGES) for (const t of tags(page(p))) {
        const href = t.attrs.href || '';
        assert.ok(href !== w.url && bare(href) !== bare(w.url), `${p} links ${w.id}, which is not out yet: ${href}`);
      }
      assert.strictEqual(count(card, '<a '), 0, `${w.id} is not out yet, so its card holds no link`);
    }
  });
  assert.strictEqual(count(index, 'class="take"'), works.filter(w => w.status === 'shelf').length, 'one take link per work on the shelf, no more');
});

test('contract 6: the catalogue repeats every work, linked when it is on the shelf', () => {
  const rows = catalogueRows();
  assert.strictEqual(rows.length, works.length, 'one catalogue row per work');
  works.forEach((w, i) => {
    const r = rows[i];
    assert.ok(r.startsWith(`<li data-work="${w.id}">`), `catalogue row ${i + 1} should be ${w.id}`);
    if (w.status === 'shelf') assert.ok(r.includes(`<a href="${esc(w.url)}">`), `${w.id}: the catalogue links ${w.url}`);
    else assert.strictEqual(count(r, '<a '), 0, `${w.id}: not out yet, so its row has no link`);
    const host = new URL(w.url).host + new URL(w.url).pathname.replace(/\/$/, '');
    assert.ok(r.includes(esc(host)), `${w.id}: its row shows the address ${host}`);
  });
});

test('contract 6: the skip link to #shelf is the first thing the Tab key reaches', () => {
  const html = page('index.html');
  const body = html.indexOf('<body');
  const focusable = tags(html).filter(t => t.at > body && ((t.name === 'a' && 'href' in t.attrs) || ['summary', 'button', 'input', 'select', 'textarea', 'iframe'].includes(t.name) || 'tabindex' in t.attrs));
  assert.ok(focusable.length > 0, 'nothing on the page can take focus');
  assert.strictEqual(focusable[0].name, 'a', 'the first focusable element is a link');
  assert.strictEqual(focusable[0].attrs.href, '#shelf', 'the first focusable element is the skip link to #shelf');
  assert.ok(html.includes(`>${esc(copy.skipLink)}</a>`), 'the skip link says copy.skipLink');
});

test('contract 6: one <h1> per page, and <main> holds the shelf and the catalogue', () => {
  for (const p of PAGES) assert.strictEqual(count(page(p), '<h1'), 1, `${p} needs exactly one <h1>`);
  const html = page('index.html');
  const main = html.indexOf('<main'), shelf = html.indexOf('id="shelf"'), cat = html.indexOf('id="catalogue"'), end = html.indexOf('</main>');
  assert.strictEqual(count(html, '<main'), 1, 'one <main>');
  assert.ok(main >= 0 && main < shelf && shelf < cat && cat < end, '<main> must hold #shelf and then #catalogue');
  assert.ok(html.includes(`<h1 class="sign-name">${LOGO}${esc(site.name)}</h1>`), 'the shelf page\'s <h1> is the site name on the wall, behind its mark');
});

test('contract 6: index and privacy use relative addresses, 404 uses absolute ones', () => {
  const local = v => v && !/^(https?:|mailto:|#)/.test(v);
  for (const p of ['index.html', 'privacy.html']) {
    for (const t of tags(page(p))) for (const k of ['href', 'src']) {
      const v = t.attrs[k];
      if (!local(v)) continue;
      assert.ok(!v.startsWith('/') && !v.includes('://'), `${p}: ${t.name} ${k}="${v}" must be relative so the page opens from disk`);
    }
  }
  const index = page('index.html');
  for (const need of ['href="site.css"', 'href="works.css"', 'src="shelf.js"', 'href="privacy.html"', 'href="favicon.svg?v=3"']) assert.ok(index.includes(need), `index.html needs ${need}`);
  assert.ok(page('privacy.html').includes('href="index.html"'), 'privacy.html links back with href="index.html"');
  assert.ok(page('privacy.html').includes('href="site.css"'), 'privacy.html uses href="site.css"');
  const nf = page('404.html');
  let seen = 0;
  for (const t of tags(nf)) for (const k of ['href', 'src']) {
    const v = t.attrs[k];
    if (!local(v)) continue;
    seen++;
    assert.ok(v.startsWith('/'), `404.html: ${t.name} ${k}="${v}" must be absolute, because the host serves this page at any depth`);
  }
  assert.ok(seen >= 2 && nf.includes('href="/site.css"') && nf.includes('href="/"'), '404.html needs href="/site.css" and a link to "/"');
});

test('contract 6: every mail address sits between <!--email_off--> and <!--/email_off-->', () => {
  for (const p of PAGES) {
    const html = page(p);
    const rx = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
    let m;
    while ((m = rx.exec(html))) {
      const before = html.slice(0, m.index);
      const on = before.lastIndexOf('<!--email_off-->'), off = before.lastIndexOf('<!--/email_off-->');
      const closes = html.indexOf('<!--/email_off-->', m.index);
      assert.ok(on >= 0 && on > off && closes > 0, `${p}: ${m[0]} is not inside <!--email_off--> ... <!--/email_off-->`);
    }
  }
  for (const p of ['index.html', 'privacy.html']) assert.ok(page(p).includes(`href="mailto:${esc(site.contact)}"`), `${p} gives the contact address as a mailto link`);
});

/* ---------------------------------------------------------------- contract section 7 */

test('contract 7: no style, no inline script, no handler, no data: or blob:, nothing loaded from another origin', () => {
  for (const p of PAGES) {
    const html = page(p);
    assert.ok(!/<style[\s>]/i.test(html), `${p}: has a <style> element`);
    const all = tags(html);
    for (const t of all) {
      for (const [k, v] of Object.entries(t.attrs)) {
        assert.ok(k !== 'style', `${p}: <${t.name}> carries a style attribute`);
        assert.ok(!/^on[a-z]+$/.test(k), `${p}: <${t.name}> carries an ${k} handler`);
        assert.ok(!/^\s*(data|blob|javascript):/i.test(v), `${p}: <${t.name} ${k}> holds a ${v.split(':')[0]}: address`);
      }
      if (t.name === 'script') assert.ok(t.attrs.src !== undefined || t.attrs.type === 'application/ld+json', `${p}: an inline <script> (only the JSON-LD data block may be inline)`);
      if (t.name === 'link') {
        const rel = (t.attrs.rel || '').toLowerCase();
        assert.ok(!/(^|\s)(preconnect|prefetch|dns-prefetch|preload|modulepreload|prerender|manifest)(\s|$)/.test(rel), `${p}: <link rel="${rel}"> is not allowed (no preload or prefetch, and the policy has no manifest-src)`);
        if (rel !== 'canonical') assert.ok(!/^(https?:)?\/\//.test(t.attrs.href || ''), `${p}: <link rel="${rel}"> loads from another origin: ${t.attrs.href}`);
      }
      for (const k of ['src', 'srcset', 'poster', 'data']) if (t.attrs[k] !== undefined) assert.ok(!/(^|,\s*)(https?:)?\/\//.test(t.attrs[k]), `${p}: <${t.name} ${k}> loads from another origin: ${t.attrs[k]}`);
      assert.ok(!['iframe', 'object', 'embed', 'form', 'base', 'frame', 'applet', 'button'].includes(t.name), `${p}: has a <${t.name}>`);
      if (t.name === 'meta') assert.ok(!/refresh|set-cookie/i.test(t.attrs['http-equiv'] || ''), `${p}: a meta http-equiv ${t.attrs['http-equiv']}`);
    }
    const scripts = all.filter(t => t.name === 'script' && t.attrs.src !== undefined);
    if (p === 'index.html') {
      assert.strictEqual(scripts.length, 1, 'index.html loads one script');
      assert.strictEqual(scripts[0].attrs.src, 'shelf.js', 'the one script is shelf.js');
      assert.ok('defer' in scripts[0].attrs, 'shelf.js is loaded with defer');
      const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
      assert.ok(ld, 'index.html has its JSON-LD data block');
      JSON.parse(ld[1]);
    } else assert.strictEqual(scripts.length, 0, `${p} needs no script`);
  }
  const css = read('site.css');
  assert.ok(!/@import/i.test(css), 'site.css imports nothing');
  /* the fonts, and the one picture outside plates/: the librarian's strip (docs/CONTRACT.md section 11) */
  for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)/g)) assert.ok(/^fonts\/[a-z0-9-]+\.woff2$/.test(m[1]) || m[1] === 'mascot.webp', `site.css: url(${m[1]}) must be one of the fonts or mascot.webp, relative to the style sheet`);
  assert.ok(!/data:|blob:|https?:/i.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'site.css names no data:, blob: or other address');
  const js = read('shelf.js');
  for (const bad of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'eval(', 'new Function', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'import(', 'alert(', 'confirm(', 'prompt(', 'setAttribute(', '.style', 'Worker(']) assert.ok(!js.includes(bad), `shelf.js must not use ${bad}`);
});

/* ---------------------------------------------------------------- contract section 8 */

test('contract 8: one rule per lettering, each naming its own family first', () => {
  const rules = cssRules(read('site.css'));
  for (const face of FACES) {
    assert.ok(FAMILY[face], `a lettering this test does not know: ${face}`);
    const mine = rules.filter(r => r.selectors.split(',').map(s => s.trim()).some(s => new RegExp(`\\.f-${face}(?![\\w-])`).test(s)));
    assert.strictEqual(mine.length, 1, `site.css needs exactly one rule for .f-${face}, found ${mine.length}`);
    assert.strictEqual(mine[0].media, '', `.f-${face} belongs at the top level, not in ${mine[0].media}`);
    const family = decl(mine[0].body, 'font-family');
    assert.ok(family && family.startsWith(`'${FAMILY[face]}'`), `.f-${face} must name '${FAMILY[face]}' first, not ${family}`);
  }
});

test('contract 8: every family has its latin and latin-ext file, the usual ranges, swap, and no preload', () => {
  const css = read('site.css');
  const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(m => m[1]);
  for (const face of FACES) {
    const mine = faces.filter(b => decl(b, 'font-family') === `'${FAMILY[face]}'`);
    assert.strictEqual(mine.length, 2, `${FAMILY[face]} needs two @font-face rules (latin and latin-ext), found ${mine.length}`);
    for (const sub of ['latin', 'latin-ext']) {
      const b = mine.find(x => x.includes(`url(fonts/${FILE[face]}-${sub}.woff2)`));
      assert.ok(b, `${FAMILY[face]}: no rule for fonts/${FILE[face]}-${sub}.woff2`);
      assert.ok(fs.existsSync(path.join(built(), 'fonts', `${FILE[face]}-${sub}.woff2`)), `fonts/${FILE[face]}-${sub}.woff2 is not in the build`);
      assert.strictEqual(decl(b, 'unicode-range'), RANGE[sub], `${FAMILY[face]} ${sub}: unicode-range`);
      assert.strictEqual(decl(b, 'font-display'), 'swap', `${FAMILY[face]} ${sub}: font-display`);
    }
  }
  for (const p of PAGES) assert.ok(!/rel="preload"/.test(page(p)), `${p}: no font preload`);
});

/* ---------------------------------------------------------------- the head and the three pages */

test('the head of the shelf page: title, description, canonical, share tags, icons, styles in order, deferred script', () => {
  const html = page('index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  const has = s => assert.ok(head.includes(s), 'the head needs ' + s);
  has(`<title>${esc(copy.pageTitle)}</title>`);
  assert.ok(html.startsWith(`<!doctype html>\n<html lang="${esc(site.lang)}">`), 'the page starts with the doctype and <html lang>');
  has(`<meta name="description" content="${esc(site.description)}">`);
  has(`<link rel="canonical" href="${esc(site.url)}/">`);
  has(`<meta property="og:image" content="${esc(site.url)}/og.png">`);
  has('<meta property="og:image:width" content="1200">');
  has('<meta property="og:image:height" content="630">');
  has(`<meta property="og:title" content="${esc(copy.pageTitle)}">`);
  has(`<meta property="og:url" content="${esc(site.url)}/">`);
  has('<meta name="twitter:card" content="summary_large_image">');
  has(`<meta name="twitter:image" content="${esc(site.url)}/og.png">`);
  has('<link rel="icon" href="favicon.svg?v=3" type="image/svg+xml">');
  has('<link rel="apple-touch-icon" href="apple-touch-icon.png?v=3">');
  /* and every page links the tab icon, and links each icon as this page does (the "not found" page with a leading slash), so a new ?v= reaches all three */
  const icons = p => tags(page(p)).filter(t => t.name === 'link' && /^(icon|apple-touch-icon)$/.test(t.attrs.rel)).map(t => t.attrs.rel + ' ' + String(t.attrs.href).replace(/^\//, ''));
  for (const p of PAGES) {
    assert.ok(icons(p).some(l => l.startsWith('icon ')), `${p} needs <link rel="icon">: every page links the tab icon`);
    assert.deepStrictEqual(icons(p).filter(l => !icons('index.html').includes(l)), [], `${p} links the tab icon and the touch icon with the address of the front page`);
  }
  has('<meta name="viewport" content="width=device-width, initial-scale=1">');
  assert.ok(head.indexOf('href="site.css"') > 0 && head.indexOf('href="site.css"') < head.indexOf('href="works.css"'), 'site.css comes before works.css');
  assert.ok(head.includes('<script src="shelf.js" defer></script>'), 'shelf.js with defer');
  const wall = tokens().wall;
  for (const p of PAGES) assert.ok(page(p).includes(`<meta name="theme-color" content="${wall}">`), `${p}: the theme colour is the wall, ${wall}`);
});

test('the sign: the site name painted large, "by" the maker, and the typed line', () => {
  const html = page('index.html');
  assert.ok(html.includes(`<p class="sign-by">by ${esc(site.by)}</p>`), 'the sign says who made the works');
  assert.ok(html.includes(`<p class="sign-line">${esc(copy.signLine)}</p>`), 'the typed line under the sign');
  const rules = cssRules(read('site.css'));
  const name = rules.find(r => r.selectors === '.sign-name' && !r.media);
  assert.ok(name && /900/.test(decl(name.body, 'font')) && decl(name.body, 'text-transform') === 'uppercase', 'the sign is Libre Franklin at its heaviest, in capitals');
  /* the colour of the sign: cyan, as bright as the wall lets large letters be read */
  assert.strictEqual(decl(name.body, 'color'), 'var(--cyan)', 'the name is painted in the sign\'s cyan');
  const css = read('site.css'), hexOf = v => (new RegExp('--' + v + '\\s*:\\s*(#[0-9a-f]{6})').exec(css) || [])[1];
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (lum(hexOf('wall')) + 0.05) / (lum(hexOf('cyan')) + 0.05);
  assert.ok(hexOf('cyan') && ratio >= 3, `the cyan (${hexOf('cyan')}) stands ${ratio.toFixed(2)}:1 against the wall, at least 3:1 as large letters need`);
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hexOf('cyan').slice(i, i + 2), 16));
  assert.ok(g > r + 60 && b > r + 60 && Math.abs(g - b) < 60, `the colour is a cyan: little red, green and blue close together (${hexOf('cyan')})`);
});

test('the mark: one small drawing in the name\'s own colour, in front of the name on all three pages, hidden from a screen reader', () => {
  assert.ok(/^<svg class="sign-logo" viewBox="0 0 [\d.]+ 100" width="[\d.]+" height="100" aria-hidden="true" focusable="false"><g fill="currentColor">(<path [^>]*d="[MLCz\d. -]+"\/>)+<\/g><\/svg>$/.test(LOGO), 'src/_logo.html is one <svg> of plain paths, drawn with currentColor, with its size written on it');
  assert.ok(LOGO.length <= 2500, `the mark is ${LOGO.length} characters, a small drawing`);
  assert.ok(!/style=|<script|href|url\(|#[0-9a-f]{3,6}/i.test(LOGO), 'no colour of its own, no style, nothing fetched');
  for (const p of PAGES) {
    const html = page(p);
    assert.strictEqual(count(html, 'class="sign-logo"'), 1, `${p} carries the mark once`);
    assert.ok(new RegExp('<(h1|a) class="sign-name"[^>]*>' + LOGO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + esc(site.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '</(h1|a)>').test(html), `${p}: the mark stands inside the sign's name, in front of the words`);
  }
  const rules = cssRules(read('site.css'));
  const logo = rules.find(r => r.selectors === '.sign-logo' && !r.media);
  assert.ok(logo && /em$/.test(decl(logo.body, 'height')) && decl(logo.body, 'flex') === 'none', 'the mark is sized in em, so it follows the letters');
});

/* The left half of the mark is its right half in a mirror: a V at the top, a bar with an arm on each side, a peak at the
   bottom. This test holds it on the numbers of the drawing: every line and every curve of it has its mirror image in it (the
   mirror stands on the middle of the viewBox). tests/e2e/page.e2e.js looks at the painted mark. */
test('the mark: four closed outlines, and the left half is the right half in a mirror', () => {
  const width = Number((/viewBox="0 0 ([\d.]+) 100"/.exec(LOGO) || [])[1]);
  assert.ok(width > 0, 'src/_logo.html has a viewBox that starts at 0 0 and is 100 high');
  assert.strictEqual(count(LOGO, '<path'), 4, 'the mark is four paths: the V, the two side pieces and the peak');
  const paths = [...LOGO.matchAll(/<path\b[^>]*?\sd="([^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(paths.length, 4, 'each of the four paths of the mark carries a d');
  /* the mirror below is compared to two decimals, so a number written finer could round the other way than its mirror partner (0.025 and 66.275) and make a mirror look broken */
  const finer = [...LOGO.matchAll(/(?:viewBox|\sd)="([^"]*)"/g)].flatMap(m => m[1].match(/[\d.]+/g) || []).filter(n => /\.\d{3}/.test(n));
  assert.ok(!finer.length, `every number of the mark is written with at most two decimals, because the mirror is compared to two decimals (a finer number can round the other way than its mirror partner); these are finer: ${finer.join(' ')}`);
  const at = n => (Math.round(n * 100) / 100).toFixed(2);
  const takes = { M: 2, L: 2, C: 6, z: 0 };
  /* the lines and curves of one path, each written from the end that sorts first, so that a stroke reads the same from both ends */
  const strokes = (d, mirror) => {
    assert.ok(/^M[\d. ]+(?:[LC][\d. ]+)+z$/.test(d), `a path of the mark is one closed outline of lines and curves: ${d}`);
    const out = [];
    let here = null, first = null;
    for (const m of d.matchAll(/([MLCz])([\d. ]*)/g)) {
      const v = m[2].trim() ? m[2].trim().split(/ +/).map(Number) : [];
      assert.ok(v.length === takes[m[1]] && v.every(Number.isFinite), `${m[1]} takes ${takes[m[1]]} numbers: "${m[0]}" in ${d}`);
      const points = [];
      for (let i = 0; i < v.length; i += 2) points.push(at(mirror ? width - v[i] : v[i]) + ',' + at(v[i + 1]));
      if (m[1] === 'M') { here = first = points[0]; continue; }
      const stroke = m[1] === 'z' ? [here, first] : [here, ...points];
      here = stroke[stroke.length - 1];
      if (m[1] === 'z' && stroke[0] === stroke[1]) continue;       /* the outline had come home already */
      const there = stroke.join(' '), back = stroke.slice().reverse().join(' ');
      out.push(there < back ? there : back);
    }
    return out;
  };
  const drawn = paths.flatMap(d => strokes(d, false)).sort(), mirrored = paths.flatMap(d => strokes(d, true)).sort();
  assert.ok(drawn.length >= 20, `the mark has its lines and curves (${drawn.length})`);
  assert.deepStrictEqual(mirrored.filter(s => !drawn.includes(s)), [], 'seen in a mirror, every line and curve of the mark is a line or curve of the mark; these are not');
  assert.deepStrictEqual(mirrored, drawn, 'the mark in a mirror is the mark');
});

test('the shelf: plank label, the librarian\'s label, bookend, and each spine with band, mark, title, sticker and (when featured) the flag', () => {
  const html = page('index.html');
  assert.ok(html.includes(`<p class="shelf-label"><span>${esc(copy.shelfLabel)}</span></p>`), 'the typed label on the plank');
  assert.ok(html.includes(`<span class="room-note">${esc(copy.librarianLabel)}</span>`), 'the typed label on the free plank, at the librarian\'s feet');
  assert.ok(/<p class="shelf-end" aria-hidden="true"><span class="bookend"><\/span><\/p>/.test(html), 'the bookend closes the row');
  const list = books();
  works.forEach((w, i) => {
    const s = spineOf(list[i]);
    assert.ok(/<span class="spine-band"><svg[\s\S]*?<\/svg><\/span>/.test(s), `${w.id}: the band holds the mark`);
    assert.ok(s.includes(`<span class="spine-title">${esc(w.title)}</span>`), `${w.id}: the title on the spine`);
    assert.ok(s.includes(`<span class="spine-sticker" aria-hidden="true"><span>MXA</span> <span>${String(w.no).padStart(3, '0')}</span></span>`), `${w.id}: the call number sticker`);
    assert.strictEqual(s.includes('class="spine-flag"'), w.featured === true, `${w.id}: the paper flag is there exactly when the work is featured`);
    if (w.featured) assert.ok(s.includes(`<span class="spine-flag">${esc(copy.featuredFlag)}</span>`), 'the flag says copy.featuredFlag');
    assert.ok(s.indexOf('spine-band') < s.indexOf('spine-title') && s.indexOf('spine-title') < s.indexOf('spine-sticker'), `${w.id}: band, title, sticker, from the top`);
    /* the ornament under the title: the one of the spine's lettering, decoration only, between the title and the call number */
    const ornament = `<span class="spine-ornament" aria-hidden="true">${ORNAMENTS[w.spine.face]}</span>`;
    assert.ok(s.includes(ornament), `${w.id}: the ornament of the lettering ${w.spine.face}, hidden from a screen reader`);
    assert.ok(s.indexOf('spine-title') < s.indexOf('spine-ornament') && s.indexOf('spine-ornament') < s.indexOf('spine-sticker'), `${w.id}: title, ornament, sticker, from the top`);
    const mark = fs.readFileSync(path.join(ROOT, 'content', 'marks', w.mark + '.svg'), 'utf8').trim();
    assert.ok(s.includes(`<span class="spine-band">${mark}</span>`), `${w.id}: the band holds this work's own emblem, as it is in content/marks`);
  });
  for (const face of FACES) assert.ok(/^<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="currentColor">.+<\/g><\/svg>$/.test(ORNAMENTS[face] || ''), `the lettering ${face} has its ornament, drawn in the spine's ink`);
  assert.strictEqual(new Set(FACES.map(f => ORNAMENTS[f])).size, FACES.length, 'no two letterings share an ornament');
});

test('the catalogue card of every work, set like a library card', () => {
  const list = books();
  works.forEach((w, i) => {
    const c = cardOf(list[i]);
    const no3 = String(w.no).padStart(3, '0');
    const has = (s, what) => assert.ok(c.includes(s), `${w.id}: the card needs ${what}: ${s}`);
    has(`<span>MXA</span> <span>${no3}</span> <span>${w.year}</span>`, 'the call number stacked in the margin');
    has(`<p class="card-author">${esc(copy.cardAuthor)}</p>`, 'the main entry');
    assert.ok(new RegExp(`<h2 class="card-title" id="${w.id}-title">.*${esc(w.title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</h2>`).test(c), `${w.id}: the title is the card's <h2>`);
    assert.ok(new RegExp(`</h2>\\s*<p class="card-line">${esc(w.line).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</p>`).test(c), `${w.id}: its own line (works.json "line") sits right under its title`);
    has(`<p class="card-imprint">${esc(site.city)} : ${esc(site.name)}, ${w.year}.</p>`, 'the imprint line');
    has(`<p class="card-kind">${esc(w.kind)}.</p>`, 'the kind line');
    for (const a of w.about) has(`<p class="card-about">${esc(a)}</p>`, 'every about paragraph');
    for (const n of w.notes) has(`<li>${esc(n)}</li>`, 'every note');
    has(`<p class="card-tracing">${w.subjects.map((s, k) => `${k + 1}. ${esc(s)}. `).join('')}${esc(copy.cardTracingEnd)}</p>`, 'the tracing line');
    if (w.plate) {
      has(`<img src="plates/${w.plate.file}" width="${w.plate.w}" height="${w.plate.h}" alt="${esc(w.plate.alt)}"`, 'the plate with its size and alt text');
      /* on the shelf the picture also leads to the work, by a second link that is not the "take" link, that no key reaches and no screen
         reader reads. The link is empty and lies over the picture: the picture is never inside it, or its alt text would be hidden too. */
      has('<figure class="card-plate"><img src="plates/' + w.plate.file + '"', 'the plate comes first in its figure, inside no link');
      const figure = new RegExp(`<figure class="card-plate"><img src="plates/${w.plate.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>(.*?)</figure>`).exec(c);
      assert.ok(figure, `${w.id}: the figure holds the plate and nothing before it`);
      if (w.status === 'shelf') assert.strictEqual(figure[1], `<a href="${esc(w.url)}" tabindex="-1" aria-hidden="true"></a>`, `${w.id}: after the plate, an empty second link to the work (tabindex -1, aria-hidden)`);
      else assert.strictEqual(figure[1], '', `${w.id}: the plate with no link, because the work is not out yet`);
    }
    if (w.status === 'shelf') {
      const [y, m, d] = w.since.split('-').map(Number);
      const stamp = `${d} ${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][m - 1]} ${y}`;
      has(`<p class="stamp stamp-live"><span>${esc(copy.stampLive)}</span> <time datetime="${w.since}">${stamp}</time></p>`, 'the red stamp with the date');
      has(`${esc(copy.takeOut)}<span class="vh">: ${esc(w.title)}</span></a>`, 'the way out, "Take it out"');
    } else {
      has(`<p class="stamp stamp-soon"><span>${esc(copy.stampSoon)}</span></p>`, 'the violet stamp');
      has(`${esc(copy.soonLine)} <span class="card-host">`, 'the sentence for a work not out yet');
      assert.ok(!c.includes('stamp-live'), `${w.id}: not out yet, so no "on the shelf" stamp`);
    }
  });
  const html = page('index.html');
  assert.ok(html.includes(`<h2 id="desk-title">${esc(copy.libraryCardTitle)}</h2>`) && html.includes(esc(copy.libraryCardBody1)) && html.includes(esc(copy.libraryCardBody2)), 'the library\'s own card on the desk');
  const t = tokens();
  const css = cssRules(read('site.css'));
  const stampSoon = css.find(r => r.selectors === '.stamp-soon' && !r.media), stamp = css.find(r => r.selectors === '.stamp' && !r.media);
  assert.ok(stamp && decl(stamp.body, 'color') === 'var(--red)' && stampSoon && decl(stampSoon.body, 'color') === 'var(--violet)', 'stamps: red on the shelf, violet when not out yet');
  assert.ok(/^#[0-9a-f]{6}$/.test(t.red) && /^#[0-9a-f]{6}$/.test(t.violet), 'the two stamp inks are colours');
});

test('the catalogue rows carry number, title, leaders, address and when the work came', () => {
  const rows = catalogueRows();
  works.forEach((w, i) => {
    const r = rows[i];
    assert.ok(r.includes(`<span class="cat-no">${String(w.no).padStart(3, '0')}</span>`), `${w.id}: its number`);
    assert.ok(r.includes('<span class="cat-dots" aria-hidden="true"></span>'), `${w.id}: the dot leaders`);
    if (w.status === 'shelf') assert.ok(r.includes(`${esc(copy.cardSince)} `), `${w.id}: since when it is on the shelf`);
    else assert.ok(r.includes(esc(copy.catalogueSoon)), `${w.id}: not out yet`);
  });
  const html = page('index.html');
  assert.ok(html.includes(`<h2 id="catalogue-title">${esc(copy.catalogueTitle)}</h2>`) && html.includes(esc(copy.catalogueIntro)), 'the catalogue heading and its line');
});

test('the colophon: who, the privacy sentence, the contact address and the privacy link', () => {
  const html = page('index.html');
  const foot = html.slice(html.indexOf('<footer class="colophon">'), html.indexOf('</footer>'));
  for (const s of [copy.colophonWho, copy.colophonPrivacy, copy.colophonContact]) assert.ok(foot.includes(esc(s)), 'the colophon says ' + s);
  assert.ok(foot.includes(`<a href="privacy.html">${esc(copy.privacyLink)}</a>`), 'the colophon links privacy.html');
  assert.ok(foot.includes(`href="mailto:${esc(site.contact)}"`), 'the colophon gives the contact address');
});

test('privacy.html: the small sign links back, one typed card with the four paragraphs, the address and the date', () => {
  const html = page('privacy.html');
  assert.ok(html.includes(`<a class="sign-name" href="index.html">${LOGO}${esc(site.name)}</a>`), 'the small sign, mark and name, links back to the shelf');
  assert.ok(html.includes(`<h1 id="privacy-title">${esc(copy.privacyTitle)}</h1>`), 'the page title is the <h1>');
  for (const k of ['privacyP1', 'privacyP2', 'privacyP3', 'privacyP4']) assert.ok(html.includes(`<p>${esc(copy[k])}</p>`), 'privacy.html says copy.' + k);
  assert.ok(html.includes(`${esc(copy.privacyUpdated)}: <time datetime="${site.updated}">`), 'the date it was last updated');
  assert.ok(html.includes(`<a class="back" href="index.html">${esc(copy.backToShelf)}</a>`), 'a link back to the shelf');
  assert.ok(html.includes(`<link rel="canonical" href="${esc(site.url)}/privacy">`), 'its canonical address');
});

test('404.html: noindex, the plank with a gap between two bookends, the card with the stamp and the way back', () => {
  const html = page('404.html');
  assert.ok(html.includes('<meta name="robots" content="noindex">'), 'noindex');
  assert.ok(html.includes(`<title>${esc(copy.notFoundPageTitle)}</title>`), 'its title');
  assert.ok(/<div class="gap-shelf" aria-hidden="true"><span class="bookend bookend-left"><\/span><span class="gap-space"><\/span><span class="bookend"><\/span><\/div>/.test(html), 'a gap between two bookends');
  assert.ok(html.includes(`<h1 id="missing-title">${esc(copy.notFoundTitle)}</h1>`) && html.includes(`<p>${esc(copy.notFoundBody)}</p>`), 'the card says what happened');
  assert.ok(html.includes(`<p class="stamp stamp-missing"><span>${esc(copy.stampMissing)}</span></p>`), 'the "missing" stamp');
  assert.ok(html.includes(`<a class="back" href="/">${esc(copy.backToShelf)}</a>`), 'the way back to "/"');
});

/* ---------------------------------------------------------------- colours */

test('every text colour pair reaches 4.5:1', () => {
  const t = tokens();
  const pairs = [['text', 'wall'], ['muted', 'wall'], ['green', 'wall'], ['text', 'card'], ['muted', 'card'], ['green', 'card'], ['red', 'card'], ['violet', 'card'], ['text', 'paper'], ['green', 'paper']];
  for (const [a, b] of pairs) {
    assert.ok(/^#[0-9a-f]{6}$/.test(t[a] || '') && /^#[0-9a-f]{6}$/.test(t[b] || ''), `--${a} and --${b} must be colours like #1f4636`);
    const r = contrast(t[a], t[b]);
    assert.ok(r >= 4.5, `--${a} on --${b} is ${r.toFixed(2)}:1, at least 4.5:1 is needed`);
  }
});

/* ---------------------------------------------------------------- type, pictures and movement (docs/CONTRACT.md sections 10 and 11) */

test('type: no page sets a typeface of its own, and site.css asks only for the six letterings and their fallbacks', () => {
  for (const p of PAGES) assert.ok(!/font-family|<link[^>]+fonts\.(googleapis|bunny)/i.test(page(p)), `${p} sets no typeface of its own; only site.css does`);
  const families = new Set();
  for (const r of cssRules(read('site.css'))) for (const k of ['font-family', 'font']) { const v = decl(r.body, k); if (v) for (const m of v.matchAll(/'([^']+)'/g)) families.add(m[1]); }
  const ok = new Set(Object.values(FAMILY).concat(['Courier New', 'Arial Rounded MT Bold', 'Arial Black']));
  for (const f of families) assert.ok(ok.has(f), `site.css asks for '${f}', which is not one of the site's letterings or their plain fallbacks`);
});

test('pictures: no <img> but the works\' plates, and the librarian is the one strip the style sheet draws', () => {
  for (const p of PAGES) {
    const html = page(p);
    for (const t of tags(html).filter(x => x.name === 'img')) assert.ok(/^plates\/[a-z0-9-]+\.(jpg|webp|png)$/.test(t.attrs.src || ''), `${p}: the only <img> pictures are the works' plates, not ${t.attrs.src}`);
  }
  /* The one exception, on purpose (docs/CONTRACT.md section 11): the librarian, a picture the style sheet draws as a background, from exactly one file. */
  const css = read('site.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.strictEqual(count(css, 'mascot.webp'), 1, 'site.css names mascot.webp exactly once (the librarian\'s strip)');
  assert.ok(/\.librarian-figure\{[^}]*background:url\(mascot\.webp\)/.test(css), 'and it is the background of .librarian-figure');
  const strip = path.join(built(), 'mascot.webp');
  assert.ok(fs.existsSync(strip), 'mascot.webp is in the build');
  const b = fs.readFileSync(strip);
  assert.ok(b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 16).toString() === 'WEBPVP8X', 'mascot.webp is a WebP picture with a header the test can read');
  assert.deepStrictEqual([1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))], [7920, 1056], 'mascot.webp is 7920 by 1056 px: 30 cells by 3 rows of 264 by 352 px');
  assert.ok(/background:url\(mascot\.webp\) 100% 0% \/ 3000% 300% no-repeat/.test(css), 'the strip is sized at 3000% by 300% (30 cells by 3 rows) and rests on cell 29 of the top row, the standing figure');
});

test('nothing set to move on its own but the librarian (exactly two keyframe rules, both behind prefers-reduced-motion: no-preference; every transition too; no scroll or timer code)', () => {
  const css = read('site.css');
  const noPref = /prefers-reduced-motion\s*:\s*no-preference/;
  /* The one exception, on purpose and only this (docs/CONTRACT.md section 11): the librarian's backflip and his dance. */
  const frames = blocks(css, /^@keyframes\b/);
  assert.deepStrictEqual(frames.map(f => f.head).sort(), ['@keyframes librarian-dance', '@keyframes librarian-flip'], 'exactly two keyframe rules, the flip and the dance');
  for (const f of frames) assert.ok(f.path.some(p => noPref.test(p)), `${f.head} sits inside @media (prefers-reduced-motion:no-preference)`);
  const flip = frames.find(f => /flip/.test(f.head)).inner.replace(/\s+/g, ''), dance = frames.find(f => /dance/.test(f.head)).inner.replace(/\s+/g, '');
  assert.strictEqual(flip, 'from{background-position:0%0%}to{background-position:100%0%}', 'the flip steps from cell 0 to cell 29 of the top row');
  /* the dance fills two rows: thirty steps along the middle row, a stop that holds its last cell, thirty steps along the bottom row (docs/CONTRACT.md section 14) */
  const m = /^from\{background-position:0%50%\}([\d.]+)%\{background-position:100%50%;animation-timing-function:step-end\}50%\{background-position:0%100%\}to\{background-position:100%100%\}$/.exec(dance);
  assert.ok(m, 'the dance steps from cell 0 to cell 29 of the middle row, then from cell 0 to cell 29 of the bottom row, and holds still (step-end) where it crosses from one row to the other: ' + dance);
  const stop = 50 - parseFloat(m[1]);
  assert.ok(stop > 0 && stop <= 0.001 + 1e-9, `the crossing takes ${stop.toFixed(4)}% of the dance: more than nothing (two keyframes cannot share a place) and at most a thousandth of a percent, far less than one picture of a screen`);
  const animated = cssRules(css).filter(r => /animation\s*:/.test(r.body));
  assert.deepStrictEqual(animated.map(r => r.selectors).sort(), ['.librarian.flip .librarian-figure', '.librarian.tap .librarian-figure', '.librarian:hover .librarian-figure'], 'only the librarian is animated: the flip, the tap and the hover');
  for (const r of animated) {
    assert.ok(noPref.test(r.media), `${r.selectors}: an animation outside @media (prefers-reduced-motion:no-preference)`);
    assert.ok(/steps\(\s*\d+\s*,\s*jump-none\s*\)/.test(decl(r.body, 'animation')), `${r.selectors}: the librarian moves in steps through the cells, with no easing`);
  }
  assert.ok(/librarian-flip 1\.25s steps\(30,\s*jump-none\) 1\}/.test(css) && /librarian-dance 4\.5s steps\(30,\s*jump-none\) infinite\}/.test(css) && /librarian-dance 4\.5s steps\(30,\s*jump-none\) 1\}/.test(css), 'the flip is 30 cells in 1.25 s, once; the dance is twice 30 cells in 4.5 s, for as long as the pointer is on him, and once through after a click');
  /* the flip's rule is written after the other two, so a click's flip also plays while the pointer rests on him (docs/CONTRACT.md section 13) */
  const order = ['.librarian:hover .librarian-figure', '.librarian.tap .librarian-figure', '.librarian.flip .librarian-figure'].map(sel => css.indexOf(sel + '{'));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2], 'the rules stand in this order: under the pointer, after a click, the flip');
  for (const r of cssRules(css)) {
    if (!/transition\s*:/.test(r.body)) continue;
    assert.ok(noPref.test(r.media), `${r.selectors}: a transition outside @media (prefers-reduced-motion:no-preference)`);
  }
  assert.ok(!/scroll-behavior\s*:\s*smooth/.test(css), 'no smooth scrolling');
  const js = read('shelf.js');
  for (const bad of ['IntersectionObserver', "'scroll'", '"scroll"', 'requestAnimationFrame', 'setTimeout', 'setInterval', 'animate(']) assert.ok(!js.includes(bad), `shelf.js uses ${bad}`);
  assert.ok(!/position\s*:\s*(fixed|sticky)/.test(css), 'nothing is pinned to the screen (no sticky bar)');
});

/* ---------------------------------------------------------------- the rules of docs/CONTRACT.md section 11 */

test('the librarian: one figure inside the element that holds the shelf, not a link, not on the other two pages', () => {
  const html = page('index.html');
  const figure = `<p class="librarian" role="img" aria-label="${esc(copy.mascotAlt)}"><span class="librarian-figure"></span></p>`;
  assert.strictEqual(count(html, figure), 1, 'index.html holds exactly this one figure');
  const shelf = html.slice(html.indexOf('<div class="shelf'), html.indexOf('<div class="desk">'));
  const at = shelf.indexOf(figure);
  assert.ok(at > 0, 'the figure sits inside <div class="shelf">, the element that holds the shelf');
  /* the element that holds the shelf says when its first book carries the flag (the pile's rules read this, not :has) */
  assert.ok(html.includes(`<div class="shelf${works[0] && works[0].featured === true ? ' shelf-first-flagged' : ''}">`), 'the shelf carries shelf-first-flagged exactly when its first book is the featured one');
  assert.ok(shelf.indexOf('class="shelf-end"') < at && at < shelf.indexOf('class="room"') && shelf.indexOf('class="room"') < shelf.indexOf('class="shelf-label"'), 'the order of the plank: the books, the bookend, the librarian, his label, the label of the plank');
  const mine = tags(figure);
  assert.ok(mine.every(t => !('href' in t.attrs) && !('tabindex' in t.attrs) && !/^(a|button|summary|input)$/.test(t.name)), 'he is not a link and takes no keyboard focus');
  assert.ok(copy.mascotAlt && copy.librarianLabel, 'the words for him (copy.mascotAlt, copy.librarianLabel) exist');
  for (const p of ['privacy.html', '404.html']) assert.ok(!/librarian|mascot/.test(page(p)), `${p} has no librarian`);
  assert.ok(!/mascot\.webp/.test(html), 'the page names the picture nowhere: the style sheet draws it');
});

test('a shelf with no work at all: the plank, the bookend and the librarian are there, the label "Newest first" is not', () => {
  /* the real templates with an empty list of works, built in a folder of its own */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mxaworks-empty-'));
  try {
    for (const d of ['content', 'src', 'public']) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, 'content', 'works.json'), '[]\n');
    const r = build({ root: dir, out: 'dist' });
    assert.strictEqual(r.ok, true, 'the site builds with no work:\n  ' + r.problems.join('\n  '));
    const html = fs.readFileSync(path.join(dir, 'dist', 'index.html'), 'utf8');
    assert.ok(html.includes('<div class="shelf shelf-empty">'), 'the shelf says it is empty (in the pile he and his label are not shown then)');
    const shelf = html.slice(html.indexOf('<div class="shelf'), html.indexOf('<div class="desk">'));
    assert.ok(/<ol id="shelf">\s*<\/ol>/.test(shelf), 'the list is there and empty');
    assert.ok(!shelf.includes('shelf-label') && !html.includes(`>${esc(copy.shelfLabel)}<`), 'no label about the order of books that are not there');
    assert.ok(shelf.includes('<p class="shelf-end" aria-hidden="true"><span class="bookend"></span></p>'), 'the bookend');
    assert.ok(shelf.includes(`<p class="librarian" role="img" aria-label="${esc(copy.mascotAlt)}"><span class="librarian-figure"></span></p>`), 'the librarian');
    assert.ok(shelf.includes(`<span class="room-note">${esc(copy.librarianLabel)}</span>`), 'his label');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/* A work that is not out yet. While all the real works are on the shelf nothing runs the soon branch of the real templates,
   of their style sheet or of the release gate, so a made-up work is added to a copy of the real content, templates and
   style sheet, in a folder of its own that the caller removes. (tests/e2e/page.e2e.js builds the same one for a browser.) */
const SOON_HOST = 'zetapredictorapp.mxaworks.com';   // as long as the longest real address (29 characters)
function soonProject(dir) {
  for (const d of ['content', 'src', 'public']) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'wrangler.jsonc'), path.join(dir, 'wrangler.jsonc'));
  const file = path.join(dir, 'content', 'works.json'), list = JSON.parse(fs.readFileSync(file, 'utf8')), model = list.find(w => w.plate);
  list.push({
    id: 'zeta', no: Math.max(...list.map(w => w.no)) + 1, title: 'Zeta Planner', kind: 'A planner that does not exist', line: 'Made up, and not out yet.',
    about: ['A made-up work, here only to try the page of a work that is not out yet.'], notes: [], subjects: ['Waiting, of works', 'Planners, imaginary'],
    status: 'soon', year: 2026, url: `https://${SOON_HOST}/`,
    spine: Object.assign({}, model.spine), mark: 'zeta', plate: Object.assign({}, model.plate, { alt: 'A made-up picture, for a work that is not out yet.' }),
  });
  fs.writeFileSync(file, JSON.stringify(list, null, 2) + '\n');
  fs.copyFileSync(path.join(dir, 'content', 'marks', model.mark + '.svg'), path.join(dir, 'content', 'marks', 'zeta.svg'));
}

test('a work that is not out yet (made up, in a copy of the real templates): the stamp "Not out yet", its address printed and never linked, no link in its catalogue row, and a link to it makes the release gate refuse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mxaworks-soon-'));
  try {
    soonProject(dir);
    const r = makeDist({ root: dir, out: 'dist' });
    assert.strictEqual(r.ok, true, `the release gate lets a work that is not out yet through (refused by ${r.by}):\n  ` + r.problems.join('\n  '));
    const html = fs.readFileSync(path.join(r.out, 'index.html'), 'utf8');
    const list = id => { const a = html.indexOf(`<ol id="${id}">`); return html.slice(a, html.indexOf('</ol>', a)); };
    const book = list('shelf').split('<li class="book ').find(s => s.includes('data-work="zeta"'));
    const row = list('catalogue').split('<li data-work="').find(s => s.startsWith('zeta"'));
    assert.ok(book && row, 'the made-up work has its book on the shelf and its row in the catalogue');
    const card = cardOf('<li class="book ' + book);
    assert.ok(card.includes(`<p class="stamp stamp-soon"><span>${esc(copy.stampSoon)}</span></p>`), `the card carries the stamp "${copy.stampSoon}"`);
    assert.ok(card.includes(`<p class="card-out card-out-soon">${esc(copy.soonLine)} <span class="card-host">${SOON_HOST}</span></p>`), `the card says "${copy.soonLine}" and prints the address`);
    assert.ok(!/stamp-live|<time|class="take"/.test(card), 'the card has no live stamp, no date of release and no "Take it out"');
    assert.deepStrictEqual(tags(card).filter(t => t.name === 'a'), [], 'no link anywhere in the card');
    assert.ok(/<figure class="card-plate"><img [^>]*><\/figure>/.test(card), 'the picture stands alone in its figure, so nothing lies over it');
    assert.ok(row.includes('<span class="cat-title">Zeta Planner</span>') && row.includes(`<span class="cat-host">${SOON_HOST}</span>`) && row.includes(`<span class="cat-state">${esc(copy.catalogueSoon)}</span>`), `the catalogue row names the work, prints its address and says "${copy.catalogueSoon}"`);
    assert.deepStrictEqual(tags(row).filter(t => t.name === 'a'), [], 'no link in the catalogue row');
    assert.strictEqual(count(html, 'class="take"'), works.filter(w => w.status === 'shelf').length, 'the work that is not out added no "Take it out"');
    for (const f of fs.readdirSync(r.out).filter(f => /\.(html|xml|txt)$/.test(f))) assert.ok(!fs.readFileSync(path.join(r.out, f), 'utf8').includes('https://' + SOON_HOST), `${f} holds the address with https://, so it is a link or could become one`);
    /* a link put into the soon branch of the real templates (on the address, over the picture, on the title in the catalogue) is refused by the gate */
    for (const [file, from, to, where] of [
      ['src/_book.html', '<span class="card-host">{{host}}</span>', '<a href="{{url}}"><span class="card-host">{{host}}</span></a>', 'the address in the card'],
      ['src/_book.html', '{{#if isLive}}<a href="{{url}}" tabindex="-1" aria-hidden="true"></a>{{/if}}', '<a href="{{url}}" tabindex="-1" aria-hidden="true"></a>', 'the picture'],
      ['src/index.html', '{{#if isSoon}}{{title}}{{/if}}', '{{#if isSoon}}<a href="{{url}}">{{title}}</a>{{/if}}', 'the title in the catalogue'],
    ]) {
      const f = path.join(dir, file), good = fs.readFileSync(f, 'utf8');
      assert.strictEqual(good.split(from).length - 1, 1, `${file} holds this text of the soon branch once (when the template changes, change this test with it): ${from}`);
      fs.writeFileSync(f, good.replace(from, () => to));
      try {
        const bad = makeDist({ root: dir, out: 'dist-linked' });
        assert.ok(!bad.ok && bad.by === 'gate' && bad.problems.some(p => p.includes('zeta is not out yet')), `a link on ${where} must make the gate refuse (ok ${bad.ok}, by ${bad.by}, first problem: ${bad.problems[0]})`);
        assert.ok(!fs.existsSync(path.join(dir, 'dist-linked')), 'a build the gate refuses writes nothing');
      } finally { fs.writeFileSync(f, good); }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the style sheet rules of section 11: the flag, the card in order, the pile, the title that fits, the notes\' dash', () => {
  const css = read('site.css'), rules = cssRules(css);
  const rem = v => parseFloat(v);
  /* the flag lies across its spine and is never smaller than .8rem */
  const flag = rules.find(r => r.selectors === '.spine-flag' && !r.media);
  assert.ok(flag && rem(decl(flag.body, 'font').split(/\s+/)[1]) >= 0.8 && !/writing-mode/.test(flag.body), 'the flag is set across its spine, at least .8rem');
  assert.ok(!rules.some(r => /\.spine-flag/.test(r.selectors) && /writing-mode\s*:\s*vertical/.test(r.body)), 'no rule turns the flag on its side');
  /* the way out and the stamp come before the long text; the picture is as wide as the text */
  const order = sel => { const r = rules.find(x => x.selectors === sel && !x.media); assert.ok(r, `a rule for ${sel}`); return parseInt(decl(r.body, 'order'), 10); };
  assert.ok(order('.card>.card-title') < order('.card>.card-line') && order('.card>.card-line') < order('.card>.card-imprint') && order('.card>.card-imprint') < order('.card>.card-kind') && order('.card>.card-kind') < order('.card>.card-foot') && order('.card>.card-foot') < order('.card>.card-plate') && order('.card>.card-plate') < order('.card>*'), 'a card reads: title, its line, imprint, kind, the way out and the stamp, the picture, then the long text');
  const plate = rules.find(r => r.selectors === '.card>.card-plate' && !r.media);
  assert.ok(/float\s*:\s*none/.test(plate.body) && /width\s*:\s*auto/.test(plate.body), 'the picture is not a small float: it takes the width of the text');
  /* the dash in front of a note is drawn, not read aloud */
  assert.ok(css.includes('.card-notes li::before{content:"- ";content:"- " / ""}'), 'the dash before a note has an empty text alternative (and a plain line for browsers that do not know it)');
  /* one long word must not widen the page */
  const phone = blocks(css, /^@media \(max-width:47\.99em\)$/);
  assert.ok(phone.length >= 1 && phone.some(b => /\.shelf\{[^}]*flex-wrap:nowrap/.test(b.inner)), 'the pile\'s .shelf does not wrap');
  const catTitle = rules.find(r => r.selectors === '.cat-title' && !r.media);
  assert.ok(/overflow-wrap\s*:\s*anywhere/.test(catTitle.body), 'a long word in a catalogue title breaks');
  /* a long title gets smaller; works.css brings --title-len; the size follows the room, standing and lying */
  const fit = blocks(css, /^@supports \(font-size:calc\(1rem \* sqrt\(4\)\)\)$/);
  assert.ok(fit.length >= 3, 'the title fit exists for the standing title, the lying title and its copy');
  for (const b of fit) assert.ok(/var\(--title-len,\s*\d+\)/.test(b.inner) && /var\(--spine-w/.test(b.inner) && /var\(--spine-h/.test(b.inner) && /sqrt\(/.test(b.inner), 'the fit reads --title-len, --spine-w and --spine-h');
  for (const b of fit) assert.ok(/var\(--title-word,/.test(b.inner) && /var\(--title-wide,/.test(b.inner), 'the fit also keeps the longest word on one line (--title-word, --title-wide)');
  const works_css = read('works.css');
  for (const w of works) {
    const word = Math.max(...w.title.split(/\s+/).map(s => [...s].length));
    assert.ok(new RegExp(`\\.w-${w.id}\\{[^}]*--title-len:${[...w.title].length};--title-word:${word}\\}`).test(works_css), `${w.id}: works.css carries --title-len:${[...w.title].length} and --title-word:${word}`);
  }
  /* a card lies on the desk only where the browser can also hide the library's own card (:has) */
  for (const b of blocks(css, /^[^@].*$/)) {
    if (!/(^|[ ,])(\.desk|\.book \.card)(\{|[ ,]|$)/.test(b.head) || !/position\s*:\s*absolute/.test(b.inner)) continue;
    assert.ok(b.path.some(p => p === '@supports selector(:has(*))'), `${b.head}: placed absolutely outside @supports selector(:has(*))`);
  }
});

test('the phone\'s rules and their copy for a browser that does not know :has are one text', () => {
  const css = read('site.css');
  const piles = [...css.matchAll(/\/\*pile-start\*\/([\s\S]*?)\/\*pile-end\*\//g)].map(m => m[1]);
  assert.strictEqual(piles.length, 2, 'two copies of the pile: one for narrow screens, one for a browser without :has');
  assert.strictEqual(piles[0], piles[1], 'the two copies are the same text: change one, change the other');
  const heads = blocks(css, /^@(media \(max-width:47\.99em\)|supports not selector\(:has\(\*\)\))$/).map(b => b.head);
  assert.ok(heads.includes('@supports not selector(:has(*))') && heads.includes('@media (max-width:47.99em)'), 'one copy is under @media (max-width:47.99em), the other under @supports not selector(:has(*))');
});

test('no em dash anywhere, and no "!" in a heading', () => {
  for (const p of PAGES) {
    const html = page(p);
    assert.ok(!html.includes(EM_DASH), `${p} holds an em dash`);
    for (const m of html.matchAll(/<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/g)) {
      const text = m[2].replace(/<span class="vh">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").trim();
      assert.ok(!text.includes('!'), `${p}: a heading shouts: ${text}`);
    }
  }
  for (const f of ['site.css', 'shelf.js', 'works.css']) assert.ok(!read(f).includes(EM_DASH), `${f} holds an em dash`);
  const mine = ['src/index.html', 'src/privacy.html', 'src/404.html', 'src/site.css', 'src/shelf.js', 'tests/page.test.js', 'tests/e2e/page.e2e.js']
    .concat(fs.readdirSync(path.join(ROOT, 'src')).filter(f => /^_.*\.html$/.test(f)).map(f => 'src/' + f));
  for (const f of mine) { const p = path.join(ROOT, f); if (fs.existsSync(p)) assert.ok(!fs.readFileSync(p, 'utf8').includes(EM_DASH), `${f} holds an em dash`); }
});

run();
