/* The pages in a real Chromium, served the way the host serves them (tests/lib.js serve(): _headers applied, /privacy,
   a 404 page with status 404). What a visitor does: arrive, pull books out, put them back, use the keyboard, switch
   the script off, use a phone, ask for less motion. Also: no console error, no policy violation, no request to another
   origin, every spine in its own lettering, Turkish letters in the house and typed faces, and the page opened from disk.
   Screenshots go to tests/shots/ (ignored by git).
   Run: node run.js page */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { test, run, assert, sleep, until, ROOT, built, serve, pw } = require('../lib');
const { build } = require('../../tools/build');

const works = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'works.json'), 'utf8')).slice().sort((a, b) => b.no - a.no);
const featured = works.find(w => w.featured === true);
const other = works.find(w => w.featured !== true);                       // the first book that is not out on the desk
const boar = works.find(w => w.id === 'thelastboar') || works[works.length - 1];
const liveOther = works.find(w => w.status === 'shelf' && w.featured !== true) || featured;
const lead = featured || works[0];                                        // the book the tests look at when one of them needs an open card (there may be no featured work)
const ensureOpen = async (page, id) => { if (!(await isOpen(page, id))) { await page.click('#' + id + ' > summary'); await until(() => isOpen(page, id)); } };
const FAMILY = { house: 'Libre Franklin', typed: 'Courier Prime', pixel: 'Pixelify Sans', round: 'Grandstander', candy: 'Lilita One', slab: 'Alfa Slab One' };
/* docs/CONTRACT.md section 7, word for word; used only if the build ever comes without public/_headers */
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SHOTS = path.join(ROOT, 'tests', 'shots');
const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const wall = () => /--wall\s*:\s*(#[0-9a-f]{6})/.exec(fs.readFileSync(path.join(built(), 'site.css'), 'utf8'))[1];

let base = null, browser = null;
async function start() {
  if (base) return;
  base = await serve();
  browser = await pw().chromium.launch();
  fs.mkdirSync(SHOTS, { recursive: true });
}

/* a fresh tab on the local host: { page, ctx, log, res, close() } */
async function visit(address, opts = {}) {
  await start();
  const ctx = await browser.newContext({
    viewport: { width: opts.width || 1280, height: opts.height || 800 },
    javaScriptEnabled: opts.js !== false,
    reducedMotion: opts.reduce ? 'reduce' : 'no-preference',
    hasTouch: !!opts.touch, isMobile: !!opts.touch,     /* a phone: no pointer to hover with, a tap instead */
  });
  const log = { errors: [], offsite: [] };
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.origin !== base.url) { log.offsite.push(u.href); return route.abort(); }
    try {
      const res = await route.fetch();
      const headers = res.headers();
      if (!headers['content-security-policy'] && /text\/html/.test(headers['content-type'] || '')) headers['content-security-policy'] = POLICY;
      return await route.fulfill({ response: res, headers });
    } catch (e) { /* the tab was closed while a file was still on its way: nobody is waiting for it */ }
  });
  const page = await ctx.newPage();
  if (opts.before) await opts.before(page);   /* a test may answer for a file of the build (works.css, site.css) before the page asks for it */
  await page.addInitScript(() => {
    window.__violations = [];
    window.__moves = 0;      /* everything that starts to move, except the librarian */
    window.__lib = [];       /* the names of the librarian's animations, as they start */
    document.addEventListener('securitypolicyviolation', e => window.__violations.push(e.violatedDirective + ' ' + e.blockedURI));
    document.addEventListener('transitionrun', () => { window.__moves++; }, true);
    document.addEventListener('animationstart', e => { if (e.target.closest && e.target.closest('.librarian')) window.__lib.push(e.animationName); else window.__moves++; }, true);
  });
  page.on('console', m => { if (m.type() === 'error') log.errors.push({ text: m.text(), url: (m.location() || {}).url || '' }); });
  page.on('pageerror', e => log.errors.push({ text: 'pageerror: ' + e.message, url: '' }));
  const res = await page.goto(base.url + address);
  if (opts.js !== false) await page.evaluate(() => document.fonts.ready.then(() => true));
  return { ctx, page, log, res, close: () => ctx.close() };
}
const isOpen = (page, id) => page.evaluate(i => document.getElementById(i).open, id);
const openIds = page => page.$$eval('#shelf details[open]', ds => ds.map(d => d.id));
async function settle(page) {
  await until(() => page.evaluate(() => document.getAnimations().length === 0), 3000);
  await sleep(60);
}
/* everything that moves or is about to, apart from the librarian: the one figure the page lets move (docs/CONTRACT.md section 11) */
const moving = page => page.evaluate(() => window.__moves + document.getAnimations().filter(a => !(a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.librarian'))).length);
/* the librarian: where he stands (cell and row of the strip, as the style sheet shows it), what he is doing, and the box that answers the pointer */
const librarian = page => page.evaluate(() => {
  const fig = document.querySelector('.librarian-figure'), cs = getComputedStyle(fig);
  const hit = document.querySelector('.librarian').getBoundingClientRect(), f = fig.getBoundingClientRect(), a = getComputedStyle(document.querySelector('.librarian'), '::after');
  const x = parseFloat(cs.backgroundPositionX), y = parseFloat(cs.backgroundPositionY);
  return { x, y, cell: y === 0 ? Math.round(x / 100 * 29) : null, names: document.getAnimations().filter(an => an.effect && an.effect.target && an.effect.target.closest && an.effect.target.closest('.librarian')).map(an => an.animationName), cls: document.querySelector('.librarian').className, fig: { x: f.left, y: f.top, w: f.width, h: f.height }, box: { x: hit.left, y: hit.top, w: hit.width, h: hit.height }, after: { left: a.left, top: a.top, width: a.width, height: a.height } };
});
/* a point on the standing figure (his chest): where the pointer must be to "be on him" */
const onHim = async page => { const l = await librarian(page); return { x: l.fig.x + l.fig.w * 0.5, y: l.fig.y + l.fig.h * 0.55 }; };
async function noSidewaysScroll(page, what) {
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, win: innerWidth }));
  assert.ok(m.doc <= m.win && m.body <= m.win, `${what}: the page scrolls sideways (${m.doc} px wide in a ${m.win} px window)`);
}
/* links a visitor can see right now (not the skip link, which waits off screen until it has focus) */
const visibleLinks = page => page.$$eval('a[href]', as => as
  .filter(a => !a.classList.contains('skip') && a.checkVisibility({ checkVisibilityCSS: true }))
  .map(a => { const r = a.getBoundingClientRect(); return { text: a.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height) }; }));

test('on arrival at 1280 px the featured book (if there is one) is out and its card lies on the desk beside the shelf', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    const spinesEnd = Math.max(...await page.$$eval('#shelf .spine', ss => ss.map(s => s.getBoundingClientRect().right)));
    if (featured) {
      assert.deepStrictEqual(await openIds(page), [featured.id], 'only the featured book is open on arrival');
      const card = await page.locator(`#${featured.id} > .card`).boundingBox();
      assert.ok(card, 'the featured card is shown');
      assert.ok(card.x >= spinesEnd + 16, `the card (from x ${Math.round(card.x)}) lies beside the shelf (whose spines end at x ${Math.round(spinesEnd)})`);
      assert.ok(card.y >= 0 && card.y < 200, 'the card starts in the first screen');
      const take = await page.locator(`#${featured.id} a.take`).boundingBox();
      assert.ok(take && take.y + take.height < 800, 'its way out, "Take it out", is on the first screen (800 px high)');
      assert.strictEqual(await page.locator('.libcard').isVisible(), false, "the library's own card waits under the open one");
    } else {
      assert.deepStrictEqual(await openIds(page), [], 'no work is featured, so no book is open on arrival');
      assert.ok(await page.locator('.libcard').isVisible(), "the library's own card is on the desk");
    }
    assert.strictEqual(await moving(page), 0, 'nothing moves on arrival');
    await noSidewaysScroll(page, '1280 px');
    await page.screenshot({ path: path.join(SHOTS, 'page-1280.png') });
  } finally { await v.close(); }
});

test("choosing another spine opens it and puts the first back; with every book back, the library's own card is on the desk", async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await page.click(`#${other.id} > summary`);
    await until(() => isOpen(page, other.id));
    assert.deepStrictEqual(await openIds(page), [other.id], 'only the chosen book is open');
    assert.ok(await page.locator(`#${other.id} > .card`).isVisible(), 'its card is on the desk');
    await page.click(`#${boar.id} > summary`);
    await until(() => isOpen(page, boar.id));
    assert.deepStrictEqual(await openIds(page), [boar.id], 'choosing a third book puts the second back');
    await settle(page);
    await page.screenshot({ path: path.join(SHOTS, 'page-1280-boar.png') });
    await page.click(`#${boar.id} > summary`);
    await until(async () => (await openIds(page)).length === 0);
    await page.mouse.move(1, 1);
    await settle(page);
    assert.ok(await page.locator('.libcard').isVisible(), "with every book on the shelf the library's own card shows");
    await page.screenshot({ path: path.join(SHOTS, 'page-1280-closed.png') });
  } finally { await v.close(); }
});

test('Escape puts the open book back and returns focus to its spine', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await page.focus(`#${liveOther.id} > summary`);
    await page.keyboard.press('Enter');
    await until(() => isOpen(page, liveOther.id));
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement.matches('a.take')), 'Tab goes from the spine into its card, to "Take it out"');
    await page.keyboard.press('Escape');
    await until(async () => !(await isOpen(page, liveOther.id)));
    assert.strictEqual(await page.evaluate(() => { const a = document.activeElement; return a.matches('summary.spine') ? a.parentElement.id : a.tagName; }), liveOther.id, 'focus is back on its spine');
    assert.deepStrictEqual(await openIds(page), [], 'no book is open');
    await page.keyboard.press('Enter');
    await until(() => isOpen(page, liveOther.id));
    await page.keyboard.press('Escape');
    await until(async () => !(await isOpen(page, liveOther.id)));
    assert.ok(await page.evaluate(id => document.activeElement === document.querySelector(`#${id} > summary`), liveOther.id), 'Escape on the spine itself puts the book back too');
  } finally { await v.close(); }
});

test('the Tab key reaches the skip link first, then the spines in the order of the data', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await page.keyboard.press('Tab');
    assert.deepStrictEqual(await page.evaluate(() => [document.activeElement.className, document.activeElement.getAttribute('href')]), ['skip', '#shelf'], 'the skip link comes first');
    const box = await page.locator('a.skip').boundingBox();
    assert.ok(box && box.y >= 0 && box.height >= 44 && box.width >= 44, 'the focused skip link is on screen and at least 44 px');
    const seen = [];
    for (let i = 0; i < 60 && seen.length < works.length; i++) {
      await page.keyboard.press('Tab');
      const id = await page.evaluate(() => { const a = document.activeElement; return a && a.matches('summary.spine') ? a.parentElement.id : null; });
      if (id) seen.push(id);
    }
    assert.deepStrictEqual(seen, works.map(w => w.id), 'the spines come in the order of the data, newest first');
    await page.goto(base.url + '/');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.strictEqual(await page.evaluate(() => document.activeElement.matches('summary.spine') && document.activeElement.parentElement.id), works[0].id, 'after the skip link, the next Tab lands on the first spine');
  } finally { await v.close(); }
});

test('with the script switched off every book opens and every work on the shelf can be reached', async () => {
  const v = await visit('/', { js: false });
  try {
    const { page } = v;
    if (featured) assert.ok(await page.locator(`#${featured.id} > .card`).isVisible(), 'the featured card is out on arrival without the script');
    else assert.strictEqual(await page.locator('#shelf details[open]').count(), 0, 'no work is featured, so no card is out on arrival without the script');
    for (const w of works) {
      if (!(await page.locator(`#${w.id}[open]`).count())) await page.click(`#${w.id} > summary`);
      await until(() => page.locator(`#${w.id} > .card`).isVisible());
      assert.strictEqual(await page.locator('#shelf details[open]').count(), 1, `${w.id}: one book open at a time without the script`);
      if (w.status === 'shelf') {
        const take = page.locator(`#${w.id} a.take`);
        assert.ok(await take.isVisible(), `${w.id}: "Take it out" can be reached`);
        assert.strictEqual(await take.getAttribute('href'), w.url, `${w.id}: it goes to ${w.url}`);
      } else assert.strictEqual(await page.locator(`#${w.id} a`).count(), 0, `${w.id} is not out yet and has no link`);
    }
    for (const w of works.filter(x => x.status === 'shelf')) assert.ok(await page.locator(`#catalogue a[href="${w.url}"]`).isVisible(), `${w.id}: the catalogue link is there without the script`);
    await page.focus(`#${other.id} > summary`);
    await page.keyboard.press('Enter');
    await until(() => page.locator(`#${other.id} > .card`).isVisible());
    assert.ok(true, 'Enter on a spine opens the book without the script');
  } finally { await v.close(); }
});

for (const width of [375, 320]) {
  test(`at ${width} px: no sideways scroll, slabs and links of 44 px or more, titles across, the open card under its slab`, async () => {
    const v = await visit('/', { width, height: 800 });
    try {
      const { page } = v;
      await noSidewaysScroll(page, `${width} px on arrival`);
      const slabs = await page.$$eval('#shelf .spine', ss => ss.map(s => { const r = s.getBoundingClientRect(); return { id: s.parentElement.id, w: r.width, h: r.height }; }));
      for (const s of slabs) assert.ok(s.w >= 44 && s.h >= 44, `${s.id}: the slab is ${Math.round(s.w)} x ${Math.round(s.h)} px`);
      const modes = await page.$$eval('#shelf .spine-title', ts => ts.map(t => getComputedStyle(t).writingMode));
      assert.ok(modes.length === works.length && modes.every(m => m === 'horizontal-tb'), `the titles read across on a phone (${modes.join(', ')})`);
      const under = id => page.evaluate(i => {
        const d = document.getElementById(i);
        const s = d.querySelector('summary').getBoundingClientRect(), c = d.querySelector('.card').getBoundingClientRect();
        const next = d.closest('li').nextElementSibling;
        return { gap: c.top - s.bottom, right: c.right, left: c.left, nextTop: next ? next.querySelector('summary').getBoundingClientRect().top : null, bottom: c.bottom, win: innerWidth };
      }, id);
      const check = async id => {
        const u = await under(id);
        assert.ok(u.gap >= 0 && u.gap < 40, `${id}: its card sits right under its slab (gap ${Math.round(u.gap)} px)`);
        assert.ok(u.nextTop === null || u.nextTop >= u.bottom, `${id}: the next slab comes after the card`);
        assert.ok(u.left >= 0 && u.right <= u.win, `${id}: the card fits the screen`);
      };
      if (featured) await check(featured.id);
      for (const l of await visibleLinks(page)) assert.ok(l.w >= 44 && l.h >= 44, `the link "${l.text}" is ${l.w} x ${l.h} px`);
      await page.screenshot({ path: path.join(SHOTS, `page-${width}.png`), fullPage: true });
      await page.click(`#${boar.id} > summary`);
      await until(() => isOpen(page, boar.id));
      await settle(page);
      await check(boar.id);
      assert.deepStrictEqual(await openIds(page), [boar.id], 'one book out at a time');
      for (const l of await visibleLinks(page)) assert.ok(l.w >= 44 && l.h >= 44, `the link "${l.text}" is ${l.w} x ${l.h} px`);
      await noSidewaysScroll(page, `${width} px with ${boar.id} out`);
    } finally { await v.close(); }
  });
}

test('at 768 px the desk lies under the shelf and the card covers nothing else', async () => {
  const v = await visit('/', { width: 768, height: 1024 });
  try {
    const { page } = v;
    await ensureOpen(page, lead.id);
    const r = await page.evaluate(id => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const shelf = box('.shelf'), card = box(`#${id} > .card`), cat = box('.catalogue');
      return { shelfBottom: shelf.bottom, shelfLeft: shelf.left, cardTop: card.top, cardBottom: card.bottom, cardLeft: card.left, catTop: cat.top };
    }, lead.id);
    assert.ok(r.cardTop >= r.shelfBottom, 'the card lies under the shelf');
    assert.ok(Math.abs(r.cardLeft - r.shelfLeft) < 2, 'the card lines up with the shelf');
    assert.ok(r.cardBottom <= r.catTop, 'the card does not cover the catalogue');
    await noSidewaysScroll(page, '768 px');
    for (const l of await visibleLinks(page)) assert.ok(l.h >= 44, `the link "${l.text}" is ${l.h} px tall`);
    await page.screenshot({ path: path.join(SHOTS, 'page-768.png'), fullPage: true });
  } finally { await v.close(); }
});

test('motion answers the visitor only: on arrival nothing moves at all, not even the librarian, and under reduced motion nothing moves whatever the visitor does', async () => {
  let v = await visit('/');
  try {
    const { page } = v;
    await sleep(1800);
    assert.strictEqual(await moving(page), 0, 'nothing moves on arrival');
    assert.deepStrictEqual(await page.evaluate(() => window.__lib), [], 'the librarian does not move either: his backflip waits for a click (docs/CONTRACT.md section 13)');
    await page.click(`#${other.id} > summary`);
    await until(() => page.evaluate(() => window.__moves > 0), 2000);
    assert.ok(true, 'with motion allowed, pulling a book out moves it');
  } finally { await v.close(); }
  v = await visit('/', { reduce: true });
  try {
    const { page } = v;
    await page.hover(`#${boar.id} > summary`);
    await page.click(`#${other.id} > summary`);
    await page.click(`#${boar.id} > summary`);
    await page.keyboard.press('Escape');
    await sleep(400);
    assert.strictEqual(await page.evaluate(() => window.__moves + document.getAnimations().length), 0, 'no transition ran under reduced motion');
    assert.deepStrictEqual(await page.evaluate(() => window.__lib), [], 'the librarian did not move either');
    const durations = await page.$$eval('*', els => [...new Set(els.map(e => getComputedStyle(e).transitionDuration))]);
    assert.deepStrictEqual(durations, ['0s'], 'every transition is switched off under reduced motion');
  } finally { await v.close(); }
});

for (const [label, address, status] of [['the shelf page', '/', 200], ['the privacy page', '/privacy', 200], ['a missing deep path', '/no/such/shelf/here', 404]]) {
  test(`${label}: no console error, no policy violation, no request to another origin`, async () => {
    const v = await visit(address);
    try {
      const { page, log, res } = v;
      assert.strictEqual(res.status(), status, `${address} answers ${status}`);
      assert.ok(res.headers()['content-security-policy'], `${address} is served under a content security policy`);
      if (address === '/') {
        for (const w of works) { if (!(await isOpen(page, w.id))) await page.click(`#${w.id} > summary`); await until(() => isOpen(page, w.id)); }
        await page.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => null))).then(() => true));
      }
      await sleep(250);
      assert.strictEqual(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), rgb(wall()), `${address}: the style sheet reached the page (the wall colour)`);
      const errors = log.errors.filter(e => !(status === 404 && /status of 404/.test(e.text) && e.url === page.url()));
      assert.deepStrictEqual(errors.map(e => e.text), [], `${address}: console errors`);
      assert.deepStrictEqual(await page.evaluate(() => window.__violations), [], `${address}: policy violations`);
      assert.deepStrictEqual(log.offsite, [], `${address}: requests to another origin`);
      assert.strictEqual(await page.locator('h1').count(), 1, `${address}: one <h1>`);
    } finally { await v.close(); }
  });
}

test('each spine is set in its own lettering, and ğ ş ı İ draw in the house and typed faces', async () => {
  const v = await visit('/');
  try {
    const { page, ctx } = v;
    await ensureOpen(page, lead.id);
    await page.evaluate(() => {
      for (const cls of ['f-house', 'f-typed']) { const p = document.createElement('p'); p.className = cls + ' tr-probe'; p.textContent = 'ğ ş ı İ Ğ Ş'; document.body.appendChild(p); }
      return Promise.all([document.fonts.load('16px "Libre Franklin"', 'ğşıİĞŞ'), document.fonts.load('16px "Courier Prime"', 'ğşıİĞŞ')]).then(() => document.fonts.ready).then(() => true);
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const fontsOf = async selector => {
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
      const out = [];
      for (const nodeId of nodeIds) out.push((await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts);
      return out;
    };
    const titles = await fontsOf('#shelf .spine-title');
    assert.strictEqual(titles.length, works.length, 'one spine title per work');
    works.forEach((w, i) => {
      const names = titles[i].map(f => f.familyName);   /* a variable font names its default instance, e.g. "Grandstander Thin" */
      assert.ok(names.length > 0 && names.every(n => n === FAMILY[w.spine.face] || n.startsWith(FAMILY[w.spine.face] + ' ')), `${w.id}: its spine should draw only in ${FAMILY[w.spine.face]}, it uses ${names.join(', ')}`);
      assert.ok(titles[i].every(f => f.isCustomFont), `${w.id}: its lettering is the site's own font file, not one from the computer`);
    });
    for (const [selector, family] of [['.tr-probe.f-house', 'Libre Franklin'], ['.tr-probe.f-typed', 'Courier Prime'], ['.sign-by', 'Libre Franklin'], [`#${lead.id} .card-author`, 'Courier Prime'], [`#${lead.id} .card-imprint`, 'Courier Prime']]) {
      const [fonts] = await fontsOf(selector);
      assert.ok(fonts && fonts.length, `${selector} draws something`);
      assert.ok(fonts.every(f => f.isCustomFont && (f.familyName === family || f.familyName.startsWith(family + ' '))), `${selector}: the Turkish letters should draw in ${family}, not in a fallback (${fonts.map(f => f.familyName).join(', ')})`);
    }
  } finally { await v.close(); }
});

test('an address ending in #id opens that book, also when the address changes later', async () => {
  const v = await visit('/#' + other.id);
  try {
    const { page } = v;
    await until(() => isOpen(page, other.id));
    assert.deepStrictEqual(await openIds(page), [other.id], `#${other.id} opens that book and puts the featured one back`);
    await page.evaluate(id => { location.hash = id; }, boar.id);
    await until(() => isOpen(page, boar.id));
    assert.deepStrictEqual(await openIds(page), [boar.id], 'a new #id opens that book instead');
    await page.evaluate(() => { location.hash = 'catalogue'; });
    await sleep(100);
    assert.deepStrictEqual(await openIds(page), [boar.id], 'an #id that is not a book changes nothing');
  } finally { await v.close(); }
});

test('the privacy page at 375 px and the missing page at 1280 px wear the same wall', async () => {
  let v = await visit('/privacy', { width: 375, height: 812 });
  try {
    const { page } = v;
    await noSidewaysScroll(page, 'privacy at 375 px');
    assert.ok(await page.locator('h1').isVisible(), 'the privacy card shows its title');
    assert.strictEqual(await page.locator('a.sign-name').getAttribute('href'), 'index.html', 'the sign leads back to the shelf');
    for (const l of await visibleLinks(page)) assert.ok(l.w >= 44 && l.h >= 44, `the link "${l.text}" is ${l.w} x ${l.h} px`);
    await page.screenshot({ path: path.join(SHOTS, 'privacy-375.png'), fullPage: true });
  } finally { await v.close(); }
  v = await visit('/no/such/deep/path', { width: 1280, height: 800 });
  try {
    const { page } = v;
    assert.ok(await page.locator('h1').isVisible(), 'the missing page shows its card');
    assert.strictEqual(await page.locator('main a.back').getAttribute('href'), '/', 'the way back goes to "/"');
    assert.strictEqual(await page.locator('.gap-shelf .bookend').count(), 2, 'two bookends with a gap between them');
    await page.screenshot({ path: path.join(SHOTS, 'notfound-1280.png') });
  } finally { await v.close(); }
});

test('the built index.html opens straight from disk with no console error, and still works', async () => {
  await start();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', r => errors.push('failed: ' + r.url()));
  try {
    await page.goto(pathToFileURL(path.join(built(), 'index.html')).href);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await sleep(200);
    assert.deepStrictEqual(errors, [], 'console errors from disk');
    if (featured) assert.ok(await page.locator(`#${featured.id} > .card`).isVisible(), 'the featured card is out');
    assert.strictEqual(await page.evaluate(id => getComputedStyle(document.querySelector(`#${id} > summary`)).backgroundColor, lead.id), rgb(lead.spine.cover), 'works.css reached the page: the spine wears its cover');
    assert.ok(await page.evaluate(() => [...document.fonts].some(f => f.family === 'Courier Prime' && f.status === 'loaded')), 'the fonts load from disk');
    await page.focus(`#${lead.id} > summary`);
    if (!featured) await page.keyboard.press('Enter');
    await until(() => isOpen(page, lead.id));
    await page.keyboard.press('Escape');
    await until(async () => !(await isOpen(page, lead.id)));
    assert.deepStrictEqual(errors, [], 'still no console error after using the shelf');
  } finally { await ctx.close(); }
});

/* ---------------------------------------------------------------- the rules of docs/CONTRACT.md section 11 */

/* the standing cell of the strip (cell 29 of the top row) as the style sheet rests on it: x 100%, y 0% */
const STANDING = [100, 0];
/* the box that answers the pointer, in the page: the ::after of .librarian */
const hitRect = l => ({ x: l.box.x + parseFloat(l.after.left), y: l.box.y + parseFloat(l.after.top), w: parseFloat(l.after.width), h: parseFloat(l.after.height) });
/* he stands from the first moment (no backflip on arrival, docs/CONTRACT.md section 13): wait until nothing of him runs */
const atRest = async page => { await until(async () => (await librarian(page)).names.length === 0, 5000); };
/* what his strip shows, frame by frame, for ms milliseconds: [x in percent, y in percent, the names of his running animations] */
const watchHim = (page, ms) => page.evaluate(ms => new Promise(res => {
  const out = [], t0 = performance.now(), fig = document.querySelector('.librarian-figure');
  (function tick() {
    const cs = getComputedStyle(fig);
    out.push([parseFloat(cs.backgroundPositionX), parseFloat(cs.backgroundPositionY), fig.getAnimations().map(a => a.animationName).join(',')]);
    if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res(out);
  }());
}), ms);
const cellOf = x => x / (100 / 29);
/* The dance fills the middle and the bottom row of the strip (y 50% and 100%, docs/CONTRACT.md section 14): the number of the
   dance cell a watched frame shows, 0 to 59, or -1 for a position that is no dance cell (the top row, or between two rows). */
const danceCell = f => (f[1] === 50 || f[1] === 100) ? (f[1] === 50 ? 0 : 30) + Math.round(cellOf(f[0])) : -1;
/* does his class list hold one of these names? (whole names: "can-flip" is not "flip") */
const marked = (cls, ...names) => String(cls).split(/\s+/).some(c => names.includes(c));
const wholeCells = frames => frames.every(f => Math.abs(cellOf(f[0]) - Math.round(cellOf(f[0]))) < 0.02);
/* the animation a rule of the style sheet sets, as the browser writes it */
const ruleOf = (page, selector) => page.evaluate(sel => { const walk = rules => { for (const r of rules) { if (r.selectorText === sel) return r.style.animation; if (r.cssRules) { const f = walk(r.cssRules); if (f) return f; } } return null; }; for (const sh of document.styleSheets) { const f = walk(sh.cssRules); if (f) return f; } return null; }, selector);
/* answer for a file of the build with another text (the browser asks the test, not the disk) */
const answer = (file, change) => async page => {
  await page.route('**/' + file, async route => { const res = await route.fetch(); await route.fulfill({ response: res, body: change(await res.text()) }); });
};
const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;

test('when the page opens he stands still: no backflip, nothing of him moves however long the visitor waits, and the pointer shows a hand over him', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await sleep(2600);
    assert.deepStrictEqual(await page.evaluate(() => window.__lib), [], 'nothing of him started in the first seconds');
    const s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y, s.names.length], [...STANDING, 0], 'he stands on cell 29 of the top row and nothing runs');
    assert.ok(!marked(s.cls, 'flip', 'tap'), `no movement is waiting (class "${s.cls}")`);
    assert.ok(marked(s.cls, 'can-flip'), 'shelf.js marks him as something a click answers');
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.librarian'), '::after').cursor), 'pointer', 'so the pointer becomes a hand over him');
    assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector('.librarian-figure')).backgroundImage.includes('mascot.webp')), 'and he is there');
    assert.strictEqual(await moving(page), 0, 'nothing else moves either');
  } finally { await v.close(); }
});

test('a click on him plays one backflip in steps through 30 cells, also while the pointer rests on him, then the dance once through its 60 cells, then he stands', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await atRest(page);
    const p = await onHim(page);
    await page.mouse.click(p.x, p.y);
    /* the pointer stays on him: the dance that belongs to the pointer must not take the flip's place */
    const flip = await watchHim(page, 1100);
    assert.ok(flip.every(f => f[1] === 0), 'during the flip he is on the top row, although the pointer is on him');
    assert.ok(wholeCells(flip), 'every position is a whole cell: steps, no easing and nothing in between');
    const seen = new Set(flip.map(f => Math.round(cellOf(f[0]))));
    assert.ok(seen.size >= 20, `he passes through most of the 30 cells (${seen.size} seen in the first 1.1 s)`);
    assert.ok(flip.every(f => f[2] === 'librarian-flip'), `only the flip runs (${[...new Set(flip.map(f => f[2]))].join(' | ')})`);
    await page.mouse.move(2, 2);        /* now the pointer leaves: what follows is the click's doing alone */
    await until(async () => (await librarian(page)).names.includes('librarian-dance'), 2500);
    let s = await librarian(page);
    assert.ok(marked(s.cls, 'tap') && !marked(s.cls, 'flip'), `after the flip comes the dance (class "${s.cls}")`);
    /* watched to its end: the middle row from its first cell to its last, then the bottom row, never back and never anything between two rows */
    const dance = (await watchHim(page, 5200)).filter(f => f[2] === 'librarian-dance');
    const cells = dance.map(danceCell);
    assert.ok(cells.length > 100 && cells.every(c => c >= 0), `the dance is the middle row and then the bottom row, and nothing else is ever shown (${dance.filter(f => danceCell(f) < 0).map(f => f[0] + '% ' + f[1] + '%').slice(0, 3).join(', ')})`);
    assert.ok(wholeCells(dance), 'whole cells only: steps, no easing');
    assert.ok(cells.every((c, i) => i === 0 || c >= cells[i - 1]), 'the cells come in their order, once: the dance does not start over after a click');
    assert.ok(cells[0] <= 4 && cells[cells.length - 1] >= 57 && new Set(cells).size >= 50, `it runs from the first cell to the last of its 60 (${new Set(cells).size} seen, from ${cells[0]} to ${cells[cells.length - 1]})`);
    await until(async () => (await librarian(page)).names.length === 0, 3000);
    s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y], STANDING, 'when the dance is over he stands again on cell 29');
    assert.ok(!marked(s.cls, 'flip', 'tap'), 'and nothing is left waiting');
    const names = await page.evaluate(() => window.__lib);
    assert.strictEqual(names.filter(n => n === 'librarian-flip').length, 1, `one flip (${names.join(', ')})`);
    assert.ok(names.indexOf('librarian-flip') < names.lastIndexOf('librarian-dance'), 'and the dance after it');
    assert.ok(/^1\.25s steps\(30, jump-none\) 0s 1 .*librarian-flip$/.test(await ruleOf(page, '.librarian.flip .librarian-figure') || ''), 'the flip is 30 cells in 1.25 s, once');
    assert.ok(/^4\.5s steps\(30, jump-none\) 0s 1 .*librarian-dance$/.test(await ruleOf(page, '.librarian.tap .librarian-figure') || ''), 'the dance after it is twice 30 cells in 4.5 s, once');
    assert.strictEqual(await moving(page), 0, 'nothing else moved');
    assert.deepStrictEqual(v.log.errors, [], 'no console error');
  } finally { await v.close(); }
});

test('a second click while he flips changes nothing; a click while he dances starts the backflip again', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await atRest(page);
    const p = await onHim(page);
    await page.mouse.click(p.x, p.y);
    await sleep(350);
    await page.mouse.click(p.x, p.y);
    await sleep(250);
    assert.strictEqual((await page.evaluate(() => window.__lib)).filter(n => n === 'librarian-flip').length, 1, 'still the one flip');
    const mid = await librarian(page);
    assert.ok(mid.y === 0 && mid.cell > 5, `and it went on from where it was (cell ${mid.cell})`);
    await page.mouse.move(2, 2);
    await until(async () => marked((await librarian(page)).cls, 'tap'), 2500);
    await sleep(300);
    await page.mouse.click(p.x, p.y);
    await until(async () => (await page.evaluate(() => window.__lib)).filter(n => n === 'librarian-flip').length === 2, 2000);
    const s = await librarian(page);
    assert.ok(marked(s.cls, 'flip') && !marked(s.cls, 'tap'), `the dance gave way to a new flip (class "${s.cls}")`);
  } finally { await v.close(); }
});

test('his feet stand on the plank at 1280, 1152 and 768 px, he is 250 px wide (160 px from 72em to 80em), no taller than the shortest spine, and his picture comes from this site', async () => {
  /* docs/CONTRACT.md section 12: --lib-w is 15.625rem, and 10rem from 72em to 80em */
  for (const [width, wide] of [[1280, 250], [1152, 160], [768, 250]]) {
    const v = await visit('/', { width, height: 900 });
    try {
      const { page } = v;
      await atRest(page);
      const m = await page.evaluate(() => {
        const l = document.querySelector('.librarian'), f = l.querySelector('.librarian-figure').getBoundingClientRect(), r = l.getBoundingClientRect(), plank = parseFloat(getComputedStyle(l).borderBottomWidth);
        const spines = [...document.querySelectorAll('#shelf .spine')].map(s => s.getBoundingClientRect());
        return { feet: f.top + f.height * 342 / 352, plankTop: r.bottom - plank, booksBottom: Math.max(...[...document.querySelectorAll('#shelf > li')].map(li => li.getBoundingClientRect().bottom)), plank, spinesRight: Math.max(...spines.map(s => s.right)), figLeft: f.left, figRight: f.right, shelfRight: document.querySelector('.shelf').getBoundingClientRect().right, tall: f.height, w: f.width, shortest: Math.min(...spines.map(s => s.height)), bg: getComputedStyle(document.querySelector('.librarian-figure')).backgroundImage };
      });
      assert.ok(Math.abs(m.w - wide) < 1, `${width} px: he is ${wide} px wide (${m.w.toFixed(1)})`);
      assert.ok(Math.abs(m.feet - m.plankTop) < 1.5, `${width} px: his feet (y ${Math.round(m.feet)}) are on the plank (its top at y ${Math.round(m.plankTop)})`);
      assert.ok(Math.abs(m.plankTop - (m.booksBottom - m.plank)) < 1.5, `${width} px: it is the plank of the books`);
      /* the figure itself: his cell is wider than he is (he ends at x 176 of its 264 px), and its empty right side may reach past the row (site.css --over) */
      assert.ok(m.figLeft >= m.spinesRight - 1 && m.figRight - (m.figRight - m.figLeft) * 0.333 <= m.shelfRight + 1, `${width} px: he stands right of the books, inside the shelf`);
      assert.ok(m.tall * 252 / 352 <= m.shortest + 1, `${width} px: the standing figure (${Math.round(m.tall * 252 / 352)} px) is no taller than the shortest spine (${Math.round(m.shortest)} px)`);
      assert.ok(m.bg.includes('/mascot.webp') && m.bg.includes(base.url), `${width} px: the strip is mascot.webp of this site (${m.bg})`);
      assert.deepStrictEqual(v.log.offsite, [], `${width} px: no request to another origin`);
      await noSidewaysScroll(page, `${width} px with the librarian`);
      if (width === 1280) {
        await page.screenshot({ path: path.join(SHOTS, 'librarian-stand-1280.png') });
        const p = await onHim(page); await page.mouse.move(p.x, p.y); await sleep(430);
        await page.screenshot({ path: path.join(SHOTS, 'librarian-dance-1280.png') });
      }
    } finally { await v.close(); }
  }
});

test('he dances while the pointer is on him, in steps through the 60 cells of the middle and the bottom row, over and over, and stands again when it leaves', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await atRest(page);
    const l0 = await librarian(page), hit = hitRect(l0);
    await page.mouse.move(l0.box.x + 3, l0.box.y + 3);
    await sleep(300);
    assert.strictEqual((await librarian(page)).names.length, 0, 'the empty corner of his cell does not start the dance: only the standing figure does');
    const p = await onHim(page);
    assert.ok(p.x >= hit.x && p.x <= hit.x + hit.w && p.y >= hit.y && p.y <= hit.y + hit.h, 'the point on his chest is inside the box that answers the pointer');
    await page.mouse.move(p.x, p.y);
    await until(async () => (await librarian(page)).names.includes('librarian-dance'), 2000);
    /* watched for longer than one time through (4.5 s): after the last cell of the bottom row comes the first of the middle row */
    const frames = await watchHim(page, 5600);
    const cells = frames.map(danceCell);
    assert.ok(cells.every(c => c >= 0), `the dance is the middle and the bottom row, and nothing between two rows is ever shown (${frames.filter(f => danceCell(f) < 0).map(f => f[0] + '% ' + f[1] + '%').slice(0, 3).join(', ')})`);
    assert.ok(wholeCells(frames), 'whole cells only: steps, no easing');
    const seen = new Set(cells), back = cells.filter((c, i) => i > 0 && c < cells[i - 1]);
    assert.ok(seen.size >= 50, `he dances through the 60 cells (${seen.size} seen)`);
    assert.ok(back.length === 1 && back[0] <= 3 && cells.some((c, i) => i > 0 && c < cells[i - 1] && cells[i - 1] >= 57), `and starts again from the first cell after the last, with no other step backwards (back to ${back.join(', ')})`);
    assert.strictEqual((await librarian(page)).names.filter(n => n === 'librarian-dance').length, 1, 'one dance, looping, for as long as the pointer stays');
    assert.ok(/^4\.5s steps\(30, jump-none\) 0s infinite .*librarian-dance$/.test(await ruleOf(page, '.librarian:hover .librarian-figure') || ''), 'the dance is twice 30 cells in 4.5 s, for as long as the pointer stays');
    await page.mouse.move(2, 2);
    await until(async () => (await librarian(page)).names.length === 0, 2000);
    const s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y], STANDING, 'when the pointer leaves, he stands again on cell 29');
    assert.deepStrictEqual((await page.evaluate(() => window.__lib)).filter(n => n !== 'librarian-dance'), [], 'nothing else of him moved: no flip without a click');
    assert.strictEqual(await moving(page), 0, 'nothing else moved');
  } finally { await v.close(); }
});

test('a tap on a phone plays the backflip and then the dance; it ends by itself and can be started again', async () => {
  const v = await visit('/', { width: 375, height: 812, touch: true });
  try {
    const { page } = v;
    assert.ok(await page.evaluate(() => matchMedia('(hover: none)').matches), 'the test screen has nothing to hover with');
    await atRest(page);
    await page.screenshot({ path: path.join(SHOTS, 'librarian-stand-375.png') });
    const p = await onHim(page), hit = hitRect(await librarian(page));
    assert.ok(p.x >= hit.x && p.x <= hit.x + hit.w && p.y >= hit.y && p.y <= hit.y + hit.h, 'a tap on his chest lands in the box that answers');
    await page.touchscreen.tap(p.x, p.y);
    await until(async () => (await librarian(page)).names.includes('librarian-flip'), 2000);
    await sleep(500);
    await page.screenshot({ path: path.join(SHOTS, 'librarian-flip-375.png') });
    await until(async () => (await librarian(page)).names.includes('librarian-dance'), 2500);
    assert.ok(marked((await librarian(page)).cls, 'tap'), 'after the flip, shelf.js starts the dance');
    await sleep(430);
    await page.screenshot({ path: path.join(SHOTS, 'librarian-dance-375.png') });
    await until(async () => (await librarian(page)).names.length === 0, 8000);
    const s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y], STANDING, 'when the dance is through he stands again');
    assert.ok(!marked(s.cls, 'flip', 'tap'), 'and nothing is left, so a new tap can start it again');
    assert.deepStrictEqual(await page.evaluate(() => window.__lib), ['librarian-flip', 'librarian-dance'], 'one flip, then one dance');
    await page.touchscreen.tap(p.x, p.y);
    await until(async () => (await page.evaluate(() => window.__lib)).filter(n => n === 'librarian-flip').length === 2, 2000);
    assert.ok(true, 'the second tap flips too');
  } finally { await v.close(); }
});

test('under reduced motion nothing of him moves: he stands, also under the pointer, after a click and after a tap', async () => {
  let v = await visit('/', { reduce: true });
  try {
    const { page } = v;
    await sleep(1200);
    assert.deepStrictEqual(await page.evaluate(() => window.__lib), [], 'nothing of him started');
    let s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y, s.names.length], [100, 0, 0], 'he stands on cell 29');
    assert.ok(!marked(s.cls, 'can-flip'), 'shelf.js does not offer the flip');
    const p = await onHim(page); await page.mouse.move(p.x, p.y); await sleep(500);
    s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y, s.names.length], [100, 0, 0], 'the pointer on him changes nothing');
    await page.mouse.click(p.x, p.y); await sleep(600);
    s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y, s.names.length], [100, 0, 0], 'a click on him changes nothing either');
    assert.ok(!marked(s.cls, 'flip', 'tap'), 'and leaves no class behind');
    assert.strictEqual(await page.evaluate(() => document.getAnimations().length + window.__moves + window.__lib.length), 0, 'nothing runs at all');
    assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector('.librarian-figure')).backgroundImage.includes('mascot.webp')), 'but he is there');
  } finally { await v.close(); }
  v = await visit('/', { reduce: true, width: 375, height: 812, touch: true });
  try {
    const { page } = v;
    const p = await onHim(page); await page.touchscreen.tap(p.x, p.y); await sleep(500);
    assert.deepStrictEqual(await page.evaluate(() => [window.__lib.length, document.getAnimations().length]), [0, 0], 'a tap on him changes nothing under reduced motion');
  } finally { await v.close(); }
  /* a visitor can ask for reduced motion while the page is open, and take it back: the offer follows, and no click is kept for later */
  v = await visit('/');
  try {
    const { page } = v;
    await atRest(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await until(async () => !marked((await librarian(page)).cls, 'can-flip'), 2000);
    const p = await onHim(page);
    await page.mouse.click(p.x, p.y); await sleep(400);
    let s = await librarian(page);
    assert.ok(!marked(s.cls, 'flip', 'tap', 'can-flip') && s.names.length === 0, `switched on later: a click changes nothing and leaves no class behind (class "${s.cls}")`);
    await page.mouse.move(2, 2);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await until(async () => marked((await librarian(page)).cls, 'can-flip'), 2000);
    await sleep(500);
    assert.deepStrictEqual(await page.evaluate(() => window.__lib), [], 'switched off again: the click of before starts nothing now');
    await page.mouse.click(p.x, p.y);
    await until(async () => (await librarian(page)).names.includes('librarian-flip'), 2000);
    /* switched on in the middle of that flip, and off again: the flip stops at once, no class is left, and nothing of it waits for later */
    await page.mouse.move(2, 2);
    await sleep(400);
    const flipped = await page.evaluate(() => window.__lib.slice());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await until(async () => { const r = await librarian(page); return !marked(r.cls, 'flip', 'tap', 'can-flip') && r.names.length === 0; }, 2000).catch(() => null);
    s = await librarian(page);
    assert.ok(!marked(s.cls, 'flip', 'tap') && s.names.length === 0, `switched on in the middle of a flip: no class is left and nothing runs (class "${s.cls}", running ${s.names.join(', ')})`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await sleep(1500);
    const names = await page.evaluate(() => window.__lib);
    assert.ok(names.filter(n => n === 'librarian-flip').length === 1 && names.length === flipped.length, `switched off again: still only the one flip, and nothing of him started after it (${names.join(', ')})`);
  } finally { await v.close(); }
});

test('reduced motion switched on in the middle of the dance after a click: he stands at once and the class tap is gone; switched off again, nothing of him starts by itself', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await atRest(page);
    const p = await onHim(page);
    await page.mouse.click(p.x, p.y);
    await page.mouse.move(2, 2);        /* the pointer leaves: what follows is the click's doing alone */
    await until(async () => (await librarian(page)).names.includes('librarian-dance'), 2500);
    await sleep(1000);                  /* well inside the dance, which lasts 4.5 s */
    let s = await librarian(page);
    assert.ok(marked(s.cls, 'tap') && s.names.includes('librarian-dance') && (s.y === 50 || s.y === 100), `he dances (class "${s.cls}", at ${s.x}% ${s.y}%)`);
    const danced = await page.evaluate(() => window.__lib.slice());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await until(async () => { const r = await librarian(page); return !marked(r.cls, 'tap') && r.names.length === 0; }, 2000).catch(() => null);
    s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y], STANDING, 'switched on in the middle of the dance: he stands again on cell 29');
    assert.ok(!marked(s.cls, 'flip', 'tap') && s.names.length === 0, `no class is left and nothing of him runs (class "${s.cls}", running ${s.names.join(', ')})`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await until(async () => marked((await librarian(page)).cls, 'can-flip'), 2000);
    await sleep(1500);
    s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y, s.names.length], [...STANDING, 0], 'switched off again: he still stands and nothing of him runs');
    const names = await page.evaluate(() => window.__lib);
    assert.deepStrictEqual(names, danced, `nothing of him started by itself after it (${names.join(', ')})`);
    assert.deepStrictEqual(v.log.errors, [], 'no console error');
  } finally { await v.close(); }
});

test('a page that is put away puts him at rest: a pagehide in the middle of the flip or of the dance after a click, or the page hidden, leaves no class and nothing of him running, nothing of him starts later, and a click afterwards plays the flip', async () => {
  /* the test sends these events itself (docs/CONTRACT.md section 13); the real back/forward cache is the next test */
  const v = await visit('/');
  try {
    const { page } = v;
    await atRest(page);
    const p = await onHim(page);
    const lib = () => page.evaluate(() => window.__lib.slice());
    for (const [how, during] of [['pagehide', 'flip'], ['pagehide', 'dance'], ['visibilitychange', 'flip']]) {
      const at = `a ${how} in the middle of the ${during === 'flip' ? 'flip' : 'dance after a click'}`;
      const flips = (await lib()).filter(n => n === 'librarian-flip').length;
      await page.mouse.click(p.x, p.y);
      await page.mouse.move(2, 2);                  /* the pointer leaves: what follows is the click's doing alone */
      if (during === 'flip') await sleep(400);
      else { await until(async () => marked((await librarian(page)).cls, 'tap'), 2500); await sleep(300); }
      let s = await librarian(page);
      assert.ok((await lib()).filter(n => n === 'librarian-flip').length === flips + 1 && s.names.includes('librarian-' + during), `${at}: the click played the flip, and he is in the middle of the ${during} (running ${s.names.join(', ')})`);
      /* for "hidden" the page answers document.hidden with true while the event is told */
      await page.evaluate(how => {
        if (how === 'pagehide') { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); return; }
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden; delete document.visibilityState;
      }, how);
      await until(async () => { const r = await librarian(page); return !marked(r.cls, 'flip', 'tap') && r.names.length === 0; }, 1000).catch(() => null);
      s = await librarian(page);
      assert.ok(!marked(s.cls, 'flip', 'tap') && s.names.length === 0, `${at}: no class is left and nothing of him runs (class "${s.cls}", running ${s.names.join(', ')})`);
      /* a browser tells the end of a flip that ran out while the page was away only when the page comes back: that end starts no dance */
      if (during === 'flip') await page.evaluate(() => document.querySelector('.librarian-figure').dispatchEvent(new AnimationEvent('animationend', { animationName: 'librarian-flip', bubbles: true })));
      const names = await lib();
      await sleep(1500);   /* longer than the rest of a flip: without the rest the dance would start in this time */
      s = await librarian(page);
      assert.ok(!marked(s.cls, 'flip', 'tap') && s.names.length === 0, `${at}: still nothing later (class "${s.cls}", running ${s.names.join(', ')})`);
      assert.deepStrictEqual(await lib(), names, `${at}: nothing of him started later`);
    }
    await page.mouse.click(p.x, p.y);
    await until(async () => (await librarian(page)).names.includes('librarian-flip'), 2000);
    assert.deepStrictEqual(v.log.errors, [], 'no console error');
  } finally { await v.close(); }
});

test('the back/forward cache, for real: the visitor clicks him, leaves in the middle of the flip and comes back; he stands, and nothing of him starts on the return', async () => {
  /* The browser of the other tests runs with the cache switched off (Playwright's choice), and its headless shell has none, so this
     test starts the full Chromium build itself, with the cache on. Where that build cannot be started it says so and passes. */
  await start();
  let full;
  try { full = await pw().chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] }); }
  catch (e) { console.log('        (not tried: the full Chromium build cannot be started here, so there is no back/forward cache to try: ' + String(e && e.message || e).split('\n')[0] + ')'); return; }
  try {
    const ctx = await full.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__lib = []; window.__shown = [];
      document.addEventListener('animationstart', e => { if (e.target.closest && e.target.closest('.librarian')) window.__lib.push(e.animationName); }, true);
      window.addEventListener('pageshow', e => window.__shown.push(e.persisted));
    });
    await page.goto(base.url + '/');
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const p = await onHim(page);
    await page.mouse.click(p.x, p.y);
    await page.mouse.move(2, 2);
    await until(async () => (await librarian(page)).names.includes('librarian-flip'), 2000);
    await sleep(200);
    await page.evaluate(() => { location.href = '/privacy'; });
    await page.waitForURL('**/privacy');
    await sleep(2500);                                /* longer than the rest of the flip */
    await page.goBack({ waitUntil: 'commit' });       /* a page that comes back from the cache has no load event */
    await until(() => page.evaluate(() => Array.isArray(window.__shown) && window.__shown.length > 0 && document.querySelector('.librarian') !== null).catch(() => false), 5000);
    await sleep(1000);
    const shown = await page.evaluate(() => window.__shown);
    assert.deepStrictEqual(shown, [false, true], `the page came back from the back/forward cache (pageshow persisted: ${shown.join(', ')})`);
    const s = await librarian(page);
    assert.ok(!marked(s.cls, 'flip', 'tap') && s.names.length === 0 && s.x === 100 && s.y === 0, `back: he stands on cell 29 with no class left (class "${s.cls}", running ${s.names.join(', ')})`);
    assert.deepStrictEqual(await page.evaluate(() => window.__lib), ['librarian-flip'], 'back: nothing of him started on the return, the one flip was all');
    await page.mouse.click(p.x, p.y);
    await until(async () => (await librarian(page)).names.includes('librarian-flip'), 2000);
    await ctx.close();
  } finally { await full.close(); }
});

test('with the script switched off he stands, a click does nothing, and he still dances under the pointer', async () => {
  const v = await visit('/', { js: false });
  try {
    const { page } = v;
    await sleep(1200);
    let s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y, s.names.length], [100, 0, 0], 'he stands on cell 29 and nothing runs');
    assert.ok(!marked(s.cls, 'flip', 'can-flip'), 'no script, so no flip is offered');
    assert.notStrictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.librarian'), '::after').cursor), 'pointer', 'and the pointer shows no hand');
    const p = await onHim(page);
    await page.mouse.click(p.x, p.y);
    await sleep(500);
    s = await librarian(page);
    assert.ok(!s.names.includes('librarian-flip') && s.y === 50, 'a click starts no flip: he only dances because the pointer is on him (half a second in, that is the middle row)');
    await until(async () => (await librarian(page)).names.includes('librarian-dance'), 2000);
    await page.mouse.move(2, 2);
    await until(async () => (await librarian(page)).names.length === 0, 2000);
    s = await librarian(page);
    assert.deepStrictEqual([s.x, s.y], STANDING, 'and stands again');
  } finally { await v.close(); }
});

test('however many books stand there (1 to 16), the librarian stands beside the last one on its plank, the bookend stays with its book, and the two labels never meet', async () => {
  for (const width of [1440, 1280, 1152, 1024, 768]) {
    const v = await visit('/', { width, height: 900, reduce: true });
    try {
      const { page } = v;
      for (let n = 1; n <= 16; n++) {
        const m = await page.evaluate(n => {
          const ol = document.getElementById('shelf');
          if (!window.__real) { ol.querySelectorAll('details').forEach(d => { d.open = false; }); window.__real = [...ol.children]; }
          const real = window.__real, list = [];
          for (let i = 0; i < n - real.length; i++) { const li = real[i % real.length].cloneNode(true); li.querySelectorAll('[id]').forEach(e => e.removeAttribute('id')); li.querySelectorAll('.spine-flag').forEach(f => f.remove()); list.push(li); }
          list.push(...real.slice(Math.max(0, real.length - n)));
          ol.replaceChildren(...list);
          const R = e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
          const lib = document.querySelector('.librarian'), L = R(lib), a = getComputedStyle(lib, '::after');
          const lis = [...ol.children].map(R), spines = [...ol.querySelectorAll('.spine')].map(R);
          return {
            count: lis.length, L, spines, first: lis[0], lastLi: lis[lis.length - 1], last: spines[spines.length - 1],
            body: { x: L.x + parseFloat(a.left), y: L.y + parseFloat(a.top), w: parseFloat(a.width), h: parseFloat(a.height) },
            end: R(document.querySelector('.bookend')), note: R(document.querySelector('.room-note')), label: R(document.querySelector('.shelf-label span')),
            shelf: R(document.querySelector('.shelf')), room: R(document.querySelector('.room')), plank: parseFloat(getComputedStyle(lib).borderBottomWidth),
            wide: document.documentElement.scrollWidth > innerWidth,
            /* every piece of plank that is drawn on his row: the books' (with the last one's kept room), the bookend's, the free plank's, and his own if it has a colour */
            planks: [...ol.children, document.querySelector('.shelf-end'), document.querySelector('.room'), lib].filter(e => !/^rgba\(.*,\s*0\)$|^transparent$/.test(getComputedStyle(e).borderBottomColor)).map(R).filter(r => Math.abs(r.b - L.b) < 1),
          };
        }, n);
        const at = `${width} px, ${n} book${n === 1 ? '' : 's'}`;
        assert.strictEqual(m.count, n, at);
        assert.ok(Math.abs(m.L.b - m.lastLi.b) < 1, `${at}: he stands on the plank of the last book (his plank ends at y ${Math.round(m.L.b)}, the book's at y ${Math.round(m.lastLi.b)})`);
        assert.ok(m.end.x - m.last.r > -1 && m.end.x - m.last.r < 4, `${at}: the bookend stands against the last book (${Math.round(m.end.x - m.last.r)} px from it)`);
        assert.ok(Math.abs(m.end.b - (m.lastLi.b - m.plank)) < 1.5, `${at}: the bookend stands on that book's plank`);
        assert.ok(m.body.x >= m.end.r - 1, `${at}: he stands right of the bookend`);
        assert.ok(m.body.x + m.body.w <= m.shelf.r + 1, `${at}: he stands inside the shelf`);
        for (const s of m.spines) assert.ok(!overlap(m.body, s), `${at}: he covers no spine`);
        assert.ok(Math.abs(m.room.r - m.shelf.r) < 1.5 && Math.abs(m.room.b - m.L.b) < 1, `${at}: the plank under him goes on to the end of the row`);
        assert.ok(Math.max(...m.planks.map(p => p.r)) <= m.shelf.r + 1.5, `${at}: no piece of plank sticks out past the end of the row (by ${Math.round(Math.max(...m.planks.map(p => p.r)) - m.shelf.r)} px)`);
        /* and the plank has no hole under his feet: the drawn pieces of his row cover it from the last book to the end of the row */
        const feet = [m.body.x, m.body.x + m.body.w];
        assert.ok(m.planks.some(p => p.x <= feet[0] + 0.5 && p.r >= Math.min(feet[1], m.shelf.r) - 0.5) || m.planks.filter(p => p.r > feet[0] && p.x < feet[1]).reduce((w, p) => w + Math.min(p.r, feet[1]) - Math.max(p.x, feet[0]), 0) >= feet[1] - feet[0] - 1.5, `${at}: there is plank under his feet`);
        assert.ok(m.label.y >= m.first.b - m.plank - 1 && m.label.b <= m.first.b + 1, `${at}: the shelf's label is on the front of the first plank`);
        assert.ok(!overlap(m.note, m.label), `${at}: his label and the shelf's label do not meet`);
        assert.ok(m.note.y >= m.L.b - m.plank - 2 && m.note.b <= m.L.b + 2, `${at}: his label is on the front of his plank`);
        assert.ok(m.note.r <= m.shelf.r + 1.5, `${at}: his label does not hang past the end of the plank (by ${Math.round(m.note.r - m.shelf.r)} px)`);
        assert.ok(m.note.x < m.body.x + m.body.w && m.note.r > m.body.x, `${at}: his label is under him`);
        assert.ok(!m.wide, `${at}: the page does not scroll sideways`);
      }
      if (width === 1280) { await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: path.join(SHOTS, 'librarian-sixteen-1280.png'), fullPage: true }); }
    } finally { await v.close(); }
  }
});

for (const width of [1280, 768, 375, 320]) {
  test(`at ${width} px the librarian covers no spine, no link and no stamp, and the page does not scroll sideways`, async () => {
    const v = await visit('/', { width, height: width < 700 ? 800 : 1000 });
    try {
      const { page } = v;
      await atRest(page);
      await ensureOpen(page, lead.id);
      await page.evaluate(() => scrollTo(0, 0));
      const hit = hitRect(await librarian(page));
      const wants = await page.$$eval('summary.spine, a[href], .stamp', els => els.filter(e => e.checkVisibility({ checkVisibilityCSS: true }) && !e.classList.contains('skip')).map((e, i) => { e.setAttribute('data-probe', String(i)); const r = e.getBoundingClientRect(); return { what: (e.className || e.tagName) + ' "' + (e.textContent || '').trim().slice(0, 20) + '"', x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; }));
      assert.ok(wants.length >= works.length, 'the probe found the spines, the links and the stamp');
      for (const w of wants) assert.ok(!overlap(hit, w), `${width} px: his standing figure (${JSON.stringify(hit)}) covers ${w.what} (${Math.round(w.x)}, ${Math.round(w.y)}, ${Math.round(w.w)} x ${Math.round(w.h)})`);
      const covered = await page.evaluate(() => [...document.querySelectorAll('[data-probe]')].map(e => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e.contains(top) ? null : (e.className || e.tagName) + ' is under ' + (top && (top.className || top.tagName)); }).filter(Boolean));
      assert.deepStrictEqual(covered, [], `${width} px: the element at the centre of every spine, link and stamp is that element`);
      await page.evaluate(() => scrollTo(0, 0));
      const p = await onHim(page); await page.mouse.move(p.x, p.y); await sleep(350);
      await noSidewaysScroll(page, `${width} px, while he dances`);
      await page.mouse.move(2, 2);
    } finally { await v.close(); }
  });
}

test('in the pile, on a phone (375 and 320 px, touch), the box that answers him is at least 44 px wide and 44 px high, and the middle of the standing figure lies inside it', async () => {
  for (const width of [375, 320]) {
    const v = await visit('/', { width, height: 800, touch: true });
    try {
      const { page } = v;
      assert.ok(await page.evaluate(() => matchMedia('(hover: none)').matches), `${width} px: the test screen has nothing to hover with`);
      await atRest(page);
      await page.evaluate(() => scrollTo(0, 0));
      const l = await librarian(page), hit = hitRect(l);
      /* the middle of the standing figure: x 89 to 175 and y 92 to 341 of his 264 by 352 cell (docs/CONTRACT.md section 13) */
      const mid = { x: l.fig.x + l.fig.w * 132.5 / 264, y: l.fig.y + l.fig.h * 217 / 352 };
      assert.ok(hit.w >= 44, `${width} px: the box that answers him is ${hit.w.toFixed(1)} px wide, under 44 px`);
      assert.ok(hit.h >= 44, `${width} px: the box that answers him is ${hit.h.toFixed(1)} px high, under 44 px`);
      assert.ok(mid.x >= hit.x && mid.x <= hit.x + hit.w && mid.y >= hit.y && mid.y <= hit.y + hit.h, `${width} px: the middle of the standing figure (${Math.round(mid.x)}, ${Math.round(mid.y)}) lies inside the box (${JSON.stringify(hit)})`);
      assert.ok(Math.abs(hit.x + hit.w / 2 - mid.x) < 1.5, `${width} px: the box is centred on him (its middle is at x ${(hit.x + hit.w / 2).toFixed(1)}, his at x ${mid.x.toFixed(1)})`);
      /* his label lies against the box's left edge and over it by a few px: a tap there is still his (the label takes no tap) */
      const edge = await page.evaluate(h => {
        const note = document.querySelector('.room-note').getBoundingClientRect();
        const y = Math.min(note.bottom, h.y + h.h) - 3;
        const at = (x, yy) => { const el = document.elementFromPoint(x, yy); return el ? el.className || el.tagName : 'nothing'; };
        return { over: note.right - h.x, left: at(h.x + 0.6, y), right: at(h.x + h.w - 0.6, y) };
      }, hit);
      assert.ok(edge.left === 'librarian can-flip' && edge.right === 'librarian can-flip', `${width} px: the whole width of the box answers a tap, also where his label lies over it by ${edge.over.toFixed(1)} px (left edge: ${edge.left}, right edge: ${edge.right})`);
    } finally { await v.close(); }
  }
});

test('the librarian is not on the privacy page or the missing page', async () => {
  for (const address of ['/privacy', '/no/such/page']) {
    const v = await visit(address);
    try {
      const { page } = v;
      await sleep(600);
      assert.strictEqual(await page.locator('.librarian').count(), 0, `${address}: no librarian`);
      assert.strictEqual(await page.evaluate(() => document.getAnimations().length + window.__moves + window.__lib.length), 0, `${address}: nothing moves`);
      assert.ok(!(await page.content()).includes('mascot'), `${address}: the page does not name the picture`);
    } finally { await v.close(); }
  }
});

test('a card reads: the way out and the stamp before the long text, and the picture, as wide as the text, is on the first screen (1366x657 to 320x640)', async () => {
  for (const [width, height] of [[1366, 657], [1280, 800], [768, 1024], [375, 812], [320, 640]]) {
    const v = await visit('/', { width, height });
    try {
      const { page } = v;
      await ensureOpen(page, lead.id);
      await settle(page).catch(() => null);
      const m = await page.evaluate(id => {
        const c = document.querySelector('#' + id + ' .card');
        const q = s => { const e = c.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, w: r.width, x: r.left }; };
        const r = c.getBoundingClientRect();
        return { card: { top: r.top, w: r.width }, title: q('.card-title'), line: q('.card-line'), imprint: q('.card-imprint'), kind: q('.card-kind'), way: q('a.take') || q('.card-out-soon'), stamp: q('.stamp'), plate: q('.card-plate img'), about: q('.card-about'), vh: innerHeight };
      }, lead.id);
      const at = `${width}x${height}`;
      assert.ok(m.title.bottom <= m.line.top + 1 && m.line.bottom <= m.imprint.top + 1 && m.imprint.bottom <= m.kind.top + 1, `${at}: title, its own line, imprint and kind, in that order`);
      assert.ok(m.kind.bottom <= m.way.top + 1, `${at}: the way out comes after the kind line`);
      assert.ok(m.way.top < m.about.top && m.stamp.top < m.about.top, `${at}: the way out and the stamp come before the long text`);
      assert.ok(m.way.bottom <= m.vh, `${at}: the way out ends at y ${Math.round(m.way.bottom)}, on the first screen (${m.vh} px high)`);
      assert.ok(m.plate.w >= 240, `${at}: the picture is ${Math.round(m.plate.w)} px wide, at least 240`);
      assert.ok(m.plate.top >= m.way.bottom - 2, `${at}: the picture comes after the way out`);
      await noSidewaysScroll(page, at);
    } finally { await v.close(); }
  }
});

test('on the shelf the picture also leads to the work by a second link that is out of the Tab order and hidden from a screen reader', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    for (const w of works.filter(x => x.plate)) {
      const links = await page.$$eval(`#${w.id} .card-plate a`, as => as.map(a => ({ href: a.getAttribute('href'), cls: a.className, tab: a.getAttribute('tabindex'), hidden: a.getAttribute('aria-hidden') })));
      if (w.status === 'shelf') assert.deepStrictEqual(links, [{ href: w.url, cls: '', tab: '-1', hidden: 'true' }], `${w.id}: one second link to ${w.url}, not class take, tabindex -1, aria-hidden`);
      else assert.deepStrictEqual(links, [], `${w.id}: not out yet, so the picture leads nowhere`);
      assert.strictEqual(await page.locator(`#${w.id} a.take`).count(), w.status === 'shelf' ? 1 : 0, `${w.id}: still exactly one a.take on the shelf, none when not out`);
      /* what a screen reader is given: the picture with its alt text, and one link only. What the mouse meets on the picture: the second link. */
      await ensureOpen(page, w.id);
      assert.strictEqual(await page.locator(`#${w.id} .card`).getByRole('img', { name: w.plate.alt, exact: true }).count(), 1, `${w.id}: the picture is there for a screen reader, with its alt text`);
      assert.strictEqual(await page.locator(`#${w.id} .card`).getByRole('link').count(), w.status === 'shelf' ? 1 : 0, `${w.id}: a screen reader finds one link in the card on the shelf ("Take it out"), none when not out`);
      const hit = await page.evaluate(id => {
        const img = document.querySelector('#' + id + ' .card-plate img'), a = document.querySelector('#' + id + ' .card-plate a');
        img.scrollIntoView({ block: 'center' });
        const r = img.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), l = a && a.getBoundingClientRect();
        return { top: top === a ? 'link' : top === img ? 'picture' : String(top && top.tagName), covers: !!l && l.left <= r.left + 0.5 && l.top <= r.top + 0.5 && l.right >= r.right - 0.5 && l.bottom >= r.bottom - 0.5 };
      }, w.id);
      if (w.status === 'shelf') assert.deepStrictEqual(hit, { top: 'link', covers: true }, `${w.id}: the second link lies over the whole picture`);
      else assert.strictEqual(hit.top, 'picture', `${w.id}: nothing lies over the picture`);
    }
    await page.evaluate(() => scrollTo(0, 0));
    /* the Tab key goes from a spine to "Take it out" and skips the picture's link */
    const live = works.find(w => w.status === 'shelf' && w.plate);
    await ensureOpen(page, live.id);
    await page.focus(`#${live.id} > summary`);
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement.matches('a.take')), 'the next Tab after the spine is "Take it out", not the picture');
  } finally { await v.close(); }
});

test('the notes\' dash is drawn but not read aloud, and the flag is set across its spine at .8rem or more', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    await ensureOpen(page, lead.id);
    const li = await page.evaluate(id => { const e = document.querySelector('#' + id + ' .card-notes li'); return e ? getComputedStyle(e, '::before').content : null; }, lead.id);
    if (li !== null) assert.ok(/ \/ ""$/.test(li), `the dash before a note has an empty alternative text (${li})`);
    if (featured) {
      const f = await page.evaluate(() => { const e = document.querySelector('.spine-flag'), cs = getComputedStyle(e), r = e.getBoundingClientRect(); return { size: parseFloat(cs.fontSize), mode: cs.writingMode, w: r.width, h: r.height }; });
      assert.ok(f.size >= 12.8 && f.mode === 'horizontal-tb' && f.w > f.h, `the flag lies across (${Math.round(f.w)} x ${Math.round(f.h)} px) at ${f.size} px`);
    }
  } finally { await v.close(); }
});

test('the flag does not cover the row above when the featured book stands on a second plank (eleven works, the oldest featured)', async () => {
  const v = await visit('/');
  try {
    const { page } = v;
    const r = await page.evaluate(async () => {
      const ol = document.getElementById('shelf'), model = ol.lastElementChild, src = document.querySelector('.spine-flag');
      const flagEl = src ? src.cloneNode(true) : Object.assign(document.createElement('span'), { className: 'spine-flag', textContent: 'Start here' });
      document.querySelectorAll('#shelf details').forEach(d => { d.open = false; });
      document.querySelectorAll('.spine-flag').forEach(f => f.remove());
      for (let i = 0; i < 7; i++) { const li = model.cloneNode(true); li.querySelectorAll('[id]').forEach(e => e.removeAttribute('id')); ol.appendChild(li); }
      const last = ol.lastElementChild, first = ol.firstElementChild;
      last.querySelector('summary').appendChild(flagEl);
      last.querySelector('details').open = true;
      await document.fonts.ready;
      const f = flagEl.getBoundingClientRect(), lis = [...ol.children].map(li => ({ top: li.getBoundingClientRect().top, bottom: li.getBoundingClientRect().bottom, left: li.getBoundingClientRect().left, right: li.getBoundingClientRect().right }));
      const mine = lis[lis.length - 1];
      return { count: lis.length, secondRow: mine.top > lis[0].bottom - 1, flag: { top: f.top, bottom: f.bottom, left: f.left, right: f.right }, rowAbove: lis.filter(l => l.bottom <= mine.top + 1), mine };
    });
    assert.strictEqual(r.count, 11, 'eleven books');
    assert.ok(r.secondRow, 'the featured book stands on a second plank');
    assert.ok(r.rowAbove.length > 0, 'there is a row above');
    for (const l of r.rowAbove) assert.ok(r.flag.top >= l.bottom - 0.5 || r.flag.right <= l.left + 0.5 || r.flag.left >= l.right - 0.5, `the flag (from y ${Math.round(r.flag.top)}) does not cover a book of the row above (its plank ends at y ${Math.round(l.bottom)})`);
  } finally { await v.close(); }
});

test('no address breaks in the middle of a word on a phone (320, 360, 375 and 390 px)', async () => {
  for (const width of [320, 360, 375, 390]) {
    const v = await visit('/', { width, height: 800 });
    try {
      const { page } = v;
      for (const w of works) {
        await ensureOpen(page, w.id);
        const bad = await page.evaluate(() => {
          const out = [];
          for (const el of document.querySelectorAll('.card-host, .cat-host')) {
            if (!el.checkVisibility()) continue;
            const node = [...el.childNodes].reverse().find(n => n.nodeType === 3 && n.textContent.trim());
            if (!node) continue;
            const txt = node.textContent, range = document.createRange(); let lastTop = null;
            for (let i = 0; i < txt.length; i++) {
              range.setStart(node, i); range.setEnd(node, i + 1);
              const rc = range.getClientRects()[0];
              if (!rc) continue;
              if (lastTop !== null && Math.abs(rc.top - lastTop) > 3 && txt[i - 1] !== '/') out.push(txt.trim() + ' breaks inside a word before "' + txt.slice(i, i + 6) + '"');
              lastTop = rc.top;
            }
            if (el.getBoundingClientRect().right > innerWidth) out.push(txt.trim() + ' runs off the screen');
          }
          return out;
        });
        assert.deepStrictEqual(bad, [], `${width} px, ${w.id} open: addresses`);
      }
    } finally { await v.close(); }
  }
});

test('a 28-letter title that is one word does not make the page scroll sideways at 320 px, in the pile or in the catalogue', async () => {
  const word = 'Antidisestablishmentarianism';
  for (const width of [320, 375]) {
    const v = await visit('/', { width, height: 800 });
    try {
      const { page } = v;
      await ensureOpen(page, lead.id);
      await page.evaluate(w => {
        document.querySelectorAll('.spine-title').forEach(e => { e.textContent = w; });
        document.querySelectorAll('.card-title').forEach(e => { const vh = e.querySelector('.vh'); e.textContent = ''; if (vh) e.append(vh); e.append(w); });
        document.querySelectorAll('.cat-title a, .cat-title').forEach(e => { if (!e.querySelector('a')) e.textContent = w; });
      }, word);
      await sleep(100);
      await noSidewaysScroll(page, `${width} px, a 28-letter one-word title`);
      const out = await page.evaluate(() => [...document.querySelectorAll('.spine, .card, #catalogue li')].filter(e => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className || e.tagName));
      assert.deepStrictEqual(out, [], `${width} px: nothing reaches past the right edge`);
    } finally { await v.close(); }
  }
});

/* a work whose spine is the smallest the build allows (0.7 wide, 0.7 high) and whose title is 28 letters long */
const smallest = id => answer('works.css', css => css.replace(new RegExp(`\\.w-${id}\\{[^}]*\\}`), `.w-${id}{--cover:#1f2a5c;--ink:#f6e7b0;--band:#c03a32;--spine-w:0.7;--spine-h:0.7;--title-len:28}`));
for (const [label, width, height] of [['standing', 1280, 900], ['lying', 320, 700], ['lying', 390, 800]]) {
  test(`a 28-letter title on the smallest spine is neither cut off nor spills out (${label}, ${width} px, all six letterings)`, async () => {
    const v = await visit('/', { width, height, before: smallest(lead.id) });
    try {
      const { page } = v;
      const r = await page.evaluate(async ({ id, families, faces }) => {
        await Promise.all(families.map(f => document.fonts.load('700 20px "' + f + '"', 'Ag')));
        const li = document.getElementById(id).closest('li'), title = li.querySelector('.spine-title'), body = li.querySelector('.spine-body');
        const bad = [], sizes = {};
        for (const face of faces) for (const text of ['The Quiet Archive of Windows', 'THE QUIET ARCHIVE OF WINDOWS', 'Antidisestablishmentarianism', 'WOW MOM WIN ALL MEMO WAWAWAM']) {
          li.className = 'book w-' + id + ' f-' + face;
          title.textContent = text;
          await document.fonts.ready;
          const range = document.createRange(); range.selectNodeContents(title);
          const b = body.getBoundingClientRect(), tol = 0.6;
          const inside = [...range.getClientRects()].every(q => q.left >= b.left - tol && q.right <= b.right + tol && q.top >= b.top - tol && q.bottom <= b.bottom + tol);
          const own = title.scrollWidth <= title.clientWidth + 1 && title.scrollHeight <= title.clientHeight + 1;
          sizes[face] = parseFloat(getComputedStyle(title).fontSize);
          if (!inside || !own) bad.push(face + ' "' + text + '" at ' + sizes[face] + ' px' + (inside ? '' : ' is cut off') + (own ? '' : ' spills'));
        }
        return { bad, sizes, spine: li.querySelector('.spine').getBoundingClientRect().toJSON() };
      }, { id: lead.id, families: Object.values(FAMILY), faces: Object.keys(FAMILY) });
      assert.deepStrictEqual(r.bad, [], `${label}: titles that do not fit`);
      assert.ok(r.spine.width >= 44 && r.spine.height >= 44, `the smallest spine is still ${Math.round(r.spine.width)} x ${Math.round(r.spine.height)} px, so it can be touched`);
      for (const [face, size] of Object.entries(r.sizes)) assert.ok(size >= 8.5, `${face}: the title is still ${size} px, not smaller than 8.5`);
    } finally { await v.close(); }
  });
}

test('the real titles, stamped on their spines in capitals: each fits, can be read (13 px or more), breaks only between its words and stands between its two rules', async () => {
  for (const [width, height] of [[1280, 900], [1152, 900], [768, 1024], [375, 812], [320, 640]]) {
    const v = await visit('/', { width, height, reduce: true });
    try {
      const { page } = v;
      const r = await page.evaluate(() => [...document.querySelectorAll('#shelf > li')].map(li => {
        const t = li.querySelector('.spine-title'), body = li.querySelector('.spine-body'), cs = getComputedStyle(t), node = t.firstChild, text = t.textContent;
        const b = body.getBoundingClientRect(), range = document.createRange();
        range.selectNodeContents(t);
        const inside = [...range.getClientRects()].every(q => q.left >= b.left - 0.6 && q.right <= b.right + 0.6 && q.top >= b.top - 0.6 && q.bottom <= b.bottom + 0.6);
        /* a new line (a new column on a standing spine) may only start after a space */
        const standing = cs.writingMode.startsWith('vertical'), breaks = [];
        let last = null;
        for (let i = 0; i < text.length; i++) {
          range.setStart(node, i); range.setEnd(node, i + 1);
          const q = range.getClientRects()[0];
          if (!q || !text[i].trim()) continue;
          const line = standing ? q.left : q.top;
          if (last !== null && Math.abs(line - last) > 3 && text[i - 1] !== ' ') breaks.push(text.slice(0, i) + '|' + text.slice(i));
          last = line;
        }
        const rule = e => { const q = getComputedStyle(body, e); return parseFloat(q.borderTopWidth) + parseFloat(q.borderLeftWidth) > 0; };
        return { id: li.dataset.work, text, size: parseFloat(cs.fontSize), caps: cs.textTransform, inside, spills: t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1, breaks, rules: rule('::before') && rule('::after') };
      }));
      assert.strictEqual(r.length, works.length, 'one title per work');
      for (const x of r) {
        const at = `${width} px, ${x.id} ("${x.text}")`;
        assert.strictEqual(x.caps, 'uppercase', `${at}: stamped in capitals by the style sheet (the text itself stays as it is written)`);
        assert.ok(x.inside && !x.spills, `${at}: the title fits its spine`);
        assert.ok(x.size >= 13, `${at}: ${x.size.toFixed(1)} px can be read`);
        assert.deepStrictEqual(x.breaks, [], `${at}: a line starts in the middle of a word`);
        assert.ok(x.rules, `${at}: a rule before the title and one after it`);
      }
    } finally { await v.close(); }
  }
});

/* one book's spine set to another height (the browser asks the test for works.css, not the disk) */
const spineHeight = (id, h) => answer('works.css', css => css.replace(new RegExp(`\\.w-${id}\\{[^}]*\\}`), m => m.replace(/--spine-h:[^;}]+/, '--spine-h:' + h)));
test('a book is drawn like a library book: its emblem on a paper disc in the head band, two rules round the title, an ornament only where the spine is high enough, the call number on a label at the foot', async () => {
  const short = other || lead;                                             /* this book is made too short for an ornament: 0.8 of the full height */
  const v = await visit('/', { width: 1280, height: 900, reduce: true, before: spineHeight(short.id, 0.8) });
  try {
    const { page } = v;
    const medal = await page.evaluate(() => { const p = document.createElement('i'); p.style.color = 'var(--medal)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
    const r = await page.evaluate(() => [...document.querySelectorAll('#shelf > li')].map(li => {
      const R = e => { const q = e.getBoundingClientRect(); return { x: q.left, y: q.top, w: q.width, h: q.height, r: q.right, b: q.bottom }; };
      const q = s => li.querySelector(s), spine = q('.spine'), body = q('.spine-body'), disc = q('.spine-band svg'), orn = q('.spine-ornament');
      const before = getComputedStyle(body, '::before'), after = getComputedStyle(body, '::after'), shade = getComputedStyle(spine, '::after'), ds = getComputedStyle(disc), ss = getComputedStyle(q('.spine-sticker'));
      const mid = R(q('.spine-title')), top = document.elementFromPoint(mid.x + mid.w / 2, mid.y + mid.h / 2);
      return {
        id: li.dataset.work, spine: R(spine), band: R(q('.spine-band')), disc: R(disc), title: R(q('.spine-title')), orn: R(orn), ornShape: orn.querySelector('svg') ? R(orn.querySelector('svg')) : null, label: R(q('.spine-sticker')),
        discBg: ds.backgroundColor, discRound: ds.borderTopLeftRadius, bandBg: getComputedStyle(q('.spine-band')).backgroundColor, cover: getComputedStyle(spine).backgroundColor, ink: getComputedStyle(spine).color,
        paints: [...disc.querySelectorAll('[fill]')].map(e => e.getAttribute('fill')).filter(f => f !== 'none'),
        rules: [before, after].map(s => ({ order: s.order, line: parseFloat(s.borderTopWidth), second: parseFloat(s.borderBottomWidth), colour: s.borderTopColor, h: parseFloat(s.height) })),
        orders: [q('.spine-band'), q('.spine-title'), orn, q('.spine-sticker')].map(e => getComputedStyle(e).order),
        labelBg: ss.backgroundColor, labelText: q('.spine-sticker').textContent.replace(/\s+/g, ' ').trim(),
        shade: { events: shade.pointerEvents, shadow: shade.boxShadow !== 'none', content: shade.content },
        clickReaches: !!top && spine.contains(top),
      };
    }));
    assert.strictEqual(r.length, works.length);
    for (const b of r) {
      const w = works.find(x => x.id === b.id), at = b.id;
      assert.ok(b.band.y >= b.spine.y + 4 && b.band.y <= b.spine.y + 10, `${at}: a strip of cloth shows above the head band, like a head cap (${(b.band.y - b.spine.y).toFixed(1)} px)`);
      assert.ok(b.bandBg !== b.cover, `${at}: the head band has the work's second colour`);
      assert.ok(Math.abs(b.disc.w - b.disc.h) < 0.6 && b.discRound === '50%' && b.discBg === medal, `${at}: the emblem lies on a round paper disc (${b.disc.w.toFixed(1)} by ${b.disc.h.toFixed(1)} px, ${b.discBg})`);
      assert.ok(b.disc.x >= b.band.x + 4 && b.disc.r <= b.band.r - 4 && b.disc.y >= b.band.y + 4 && b.disc.b <= b.band.b - 4, `${at}: the disc lies inside the band with room round it`);
      assert.ok(b.disc.w >= 30, `${at}: the disc is ${b.disc.w.toFixed(1)} px wide, large enough to show an emblem`);
      assert.ok(b.paints.length > 0 && b.paints.every(p => /^(currentColor|#[0-9a-f]{6})$/.test(p)), `${at}: the emblem is drawn in flat colours (${[...new Set(b.paints)].join(', ')})`);
      assert.deepStrictEqual(b.orders, ['0', '2', '4', '5'], `${at}: band, title, ornament, label, in this order`);
      assert.deepStrictEqual(b.rules.map(x => x.order), ['1', '3'], `${at}: one rule between band and title, one between title and ornament`);
      for (const x of b.rules) assert.ok(x.line >= 1 && x.second >= 1 && x.h > x.line + x.second && x.colour === b.ink, `${at}: a rule is two lines in the spine's ink with a gap between them`);
      assert.ok(b.title.y >= b.band.b && b.label.y >= b.title.b - 0.5 && b.label.b <= b.spine.b + 0.5, `${at}: band above the title, label under it, all inside the spine`);
      assert.ok(b.labelBg === medal && b.labelText === 'MXA ' + String(w.no).padStart(3, '0'), `${at}: the call number on its paper label ("${b.labelText}")`);
      const high = b.id === short.id ? 0.8 : w.spine.h;
      if (high >= 0.83) assert.ok(b.orn.h >= 24 && b.ornShape && b.ornShape.w >= 12 && b.ornShape.y >= b.title.b - 0.5 && b.ornShape.b <= b.label.y, `${at}: an ornament under the title (the spine is ${high} high)`);
      else assert.ok(b.orn.h < 0.5, `${at}: no ornament on a spine only ${high} high (it takes ${b.orn.h.toFixed(1)} px), so the title keeps its room`);
      assert.deepStrictEqual(b.shade, { events: 'none', shadow: true, content: '""' }, `${at}: light and shade lie over the spine and take no click`);
      assert.ok(b.clickReaches, `${at}: a click on the title reaches the book`);
    }
    await page.screenshot({ path: path.join(SHOTS, 'books-1280.png') });
  } finally { await v.close(); }
});

test('the ornament is a step at spine.h 0.83: just below it no ornament and no closing rule, from 0.83 the whole ornament with its rule, and the title fits both ways', async () => {
  const book = other || lead;
  const v = await visit('/', { width: 1280, height: 900, reduce: true });
  try {
    const { page } = v;
    const r = await page.evaluate(id => [0.829, 0.83].map(h => {
      const li = document.querySelector(`#shelf > li[data-work="${id}"]`);
      li.querySelector('details').open = false;
      li.style.setProperty('--spine-h', h);
      const o = li.querySelector('.spine-ornament'), box = o.getBoundingClientRect(), shape = o.querySelector('svg').getBoundingClientRect(), rule = getComputedStyle(o, '::after');
      const t = li.querySelector('.spine-title'), b = li.querySelector('.spine-body').getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(t);
      const fits = [...range.getClientRects()].every(q => q.top >= b.top - 0.6 && q.bottom <= b.bottom + 0.6 && q.left >= b.left - 0.6 && q.right <= b.right + 0.6) && t.scrollHeight <= t.clientHeight + 1;
      const out = { h, box: box.height, shapeInside: shape.top >= box.top - 0.5 && shape.bottom <= box.bottom + 0.5, roomForRule: box.bottom - shape.bottom, rule: parseFloat(rule.marginTop) + parseFloat(rule.height), fits };
      li.style.removeProperty('--spine-h');
      return out;
    }), book.id);
    const [below, at] = r;
    assert.ok(below.box < 0.5, `spine.h 0.829: no ornament and no rule (the ornament takes ${below.box.toFixed(1)} px)`);
    assert.ok(at.box >= 32 && at.shapeInside && at.roomForRule >= at.rule - 0.5, `spine.h 0.83: the whole ornament (${at.box.toFixed(1)} px) with its closing rule (${at.roomForRule.toFixed(1)} px left for ${at.rule.toFixed(1)})`);
    assert.ok(below.fits && at.fits, 'the title fits its spine both ways');
  } finally { await v.close(); }
});

/* Ordinary titles (words of 2 to 9 letters) on spines of every allowed size, in all six letterings: a title breaks between its words,
   never inside one, unless it is already at the floor of the word cap (12 px) and its longest word still does not fit on one line. */
const ORDINARY = ['Moon Garden', 'Sea of Lanterns', 'Tiny Tactics', 'BestDay Predictor', 'Night Bus', 'Egg Crush', 'The Last Boar', 'NPClone', 'Kitchen Wizard', 'Paper Rocket', 'Monster Market', 'Hello World'];
for (const [label, width, height] of [['standing', 1280, 900], ['lying', 320, 700], ['lying', 375, 812]]) {
  test(`ordinary titles break only between their words on spines of every allowed size, in all six letterings (${label}, ${width} px)`, async () => {
    const v = await visit('/', { width, height, reduce: true });
    try {
      const { page } = v;
      const r = await page.evaluate(async ({ id, families, faces, titles }) => {
        await Promise.all(families.map(f => document.fonts.load('700 20px "' + f + '"', 'Ag')));
        await document.fonts.ready;
        document.querySelectorAll('#shelf details').forEach(d => { d.open = false; });
        const li = document.getElementById(id).closest('li'), t = li.querySelector('.spine-title'), body = li.querySelector('.spine-body');
        const bad = [];
        let cases = 0, floor = 0;
        for (const w of [0.7, 0.85, 1, 1.2, 1.4]) for (const h of [0.7, 0.75, 0.8, 0.829, 0.83, 0.86, 0.9, 1, 1.1]) for (const face of faces) for (const text of titles) {
          /* what works.css would say for this title on this spine (the build counts the letters the same way) */
          li.style.setProperty('--spine-w', w);
          li.style.setProperty('--spine-h', h);
          li.style.setProperty('--title-len', [...text].length);
          li.style.setProperty('--title-word', Math.max(...text.split(/\s+/).map(s => [...s].length)));
          li.className = 'book w-' + id + ' f-' + face;
          t.textContent = text;
          const size = parseFloat(getComputedStyle(t).fontSize), standing = getComputedStyle(t).writingMode.startsWith('vertical');
          const b = body.getBoundingClientRect(), node = t.firstChild, range = document.createRange();
          range.selectNodeContents(t);
          const fits = [...range.getClientRects()].every(q => q.left >= b.left - 0.6 && q.right <= b.right + 0.6 && q.top >= b.top - 0.6 && q.bottom <= b.bottom + 0.6) && t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1;
          /* a new line (a new column on a standing spine) may only start after a space */
          let last = null, inside = null;
          for (let i = 0; i < text.length && !inside; i++) {
            range.setStart(node, i); range.setEnd(node, i + 1);
            const q = range.getClientRects()[0];
            if (!q || !text[i].trim()) continue;
            const line = standing ? q.left : q.top;
            if (last !== null && Math.abs(line - last) > 3 && text[i - 1] !== ' ') inside = text.slice(0, i) + '|' + text.slice(i);
            last = line;
          }
          cases++;
          if (!fits) bad.push(`w ${w} h ${h} ${face}: "${text}" does not fit its spine at ${size.toFixed(1)} px`);
          if (inside && size > 12.5) bad.push(`w ${w} h ${h} ${face}: ${inside.toUpperCase()} at ${size.toFixed(1)} px`);
          else if (inside) floor++;
        }
        li.removeAttribute('style');
        return { bad, cases, floor };
      }, { id: lead.id, families: Object.values(FAMILY), faces: Object.keys(FAMILY), titles: ORDINARY });
      assert.ok(r.cases >= 3240, `${r.cases} titles tried`);
      assert.deepStrictEqual(r.bad.slice(0, 20), [], `${label}, ${width} px: ${r.bad.length} of ${r.cases} titles break inside a word above the 12 px floor or do not fit (${r.floor} break at the floor, on the shortest spines)`);
    } finally { await v.close(); }
  });
}

test('a lying book on a phone: head band and emblem at the left, the title between two upright rules, the label at the right, no ornament', async () => {
  for (const width of [375, 320]) {
    const v = await visit('/', { width, height: 800, reduce: true, touch: true });
    try {
      const { page } = v;
      await page.evaluate(() => document.querySelectorAll('#shelf details').forEach(d => { d.open = false; }));
      const r = await page.evaluate(() => [...document.querySelectorAll('#shelf > li')].map(li => {
        const R = e => { const q = e.getBoundingClientRect(); return { x: q.left, y: q.top, w: q.width, h: q.height, r: q.right, b: q.bottom }; };
        const q = s => li.querySelector(s), body = q('.spine-body'), before = getComputedStyle(body, '::before');
        return { id: li.dataset.work, spine: R(q('.spine')), band: R(q('.spine-band')), disc: R(q('.spine-band svg')), title: R(q('.spine-title')), label: R(q('.spine-sticker')), orn: getComputedStyle(q('.spine-ornament')).display, mode: getComputedStyle(q('.spine-title')).writingMode, upright: parseFloat(before.borderLeftWidth) >= 1 && parseFloat(before.borderRightWidth) >= 1 && parseFloat(before.borderTopWidth) === 0 };
      }));
      for (const b of r) {
        const at = `${width} px, ${b.id}`;
        assert.ok(b.band.x <= b.spine.x + 8 && b.band.r <= b.title.x + 0.5 && b.title.r <= b.label.x + 0.5 && b.label.r <= b.spine.r, `${at}: band, title, label, from left to right`);
        assert.ok(Math.abs(b.disc.w - b.disc.h) < 0.6 && b.disc.w >= 28 && b.disc.y >= b.spine.y && b.disc.b <= b.spine.b, `${at}: the disc (${b.disc.w.toFixed(1)} px) fits the lying spine`);
        assert.strictEqual(b.mode, 'horizontal-tb', `${at}: the title reads across`);
        assert.strictEqual(b.orn, 'none', `${at}: no ornament on a lying book`);
        assert.ok(b.upright, `${at}: the rules stand upright beside the title`);
        assert.ok(b.spine.h >= 44, `${at}: the lying spine is ${b.spine.h.toFixed(0)} px high, enough for a finger`);
      }
      if (width === 375) await page.screenshot({ path: path.join(SHOTS, 'books-375.png') });
      await noSidewaysScroll(page, `${width} px, the pile`);
    } finally { await v.close(); }
  }
});

test('on a phone the librarian is 130 px wide (112 px on the narrowest phones), his head stays clear of the sign\'s last line, and where his flip or dance passes the sign its words are painted over him', async () => {
  /* From 352 px of window he is 130 px (8.125rem); narrower than that the sign's last line runs under his place, so he is 112 px (7rem) */
  let passes = 0;
  for (const [width, wide] of [[600, 130], [414, 130], [390, 130], [375, 130], [360, 130], [320, 112]]) {
    const v = await visit('/', { width, height: 800, touch: true });
    try {
      const { page } = v;
      await atRest(page);
      const m = await page.evaluate(() => {
        const line = document.querySelector('.sign-line'), range = document.createRange(); range.selectNodeContents(line);
        const rs = [...range.getClientRects()], last = rs.reduce((a, b) => (b.bottom > a.bottom ? b : a));
        const f = document.querySelector('.librarian-figure').getBoundingClientRect();
        /* the standing figure in his cell (264 by 352): x 89 to 175, y 92 to 341 */
        return { textBottom: last.bottom, textRight: last.right, head: f.top + f.height * 92 / 352, left: f.left + f.width * 89 / 264, cellRight: f.right, win: innerWidth, w: f.width };
      });
      assert.ok(Math.abs(m.w - wide) < 1, `${width} px: he is ${wide} px wide (${m.w.toFixed(1)})`);
      assert.ok(m.head >= m.textBottom - 0.5 || m.left >= m.textRight, `${width} px: his head (from y ${Math.round(m.head)}) is under the sign's last line (to y ${Math.round(m.textBottom)}), or beside it (he starts at x ${Math.round(m.left)}, the line ends at x ${Math.round(m.textRight)})`);
      assert.ok(m.cellRight <= m.win + 0.5, `${width} px: his cell ends at the window's edge, not past it`);
      /* His flip and his dance reach higher and wider than he stands (the strip itself says how far). Where they pass the sign's
         words, the words are painted over him: for a moment the figure answers the pointer, so the browser's hit test shows what lies on top. */
      const p = await page.evaluate(async () => {
        const img = new Image(); img.src = 'mascot.webp'; await img.decode();
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        const reach = (row, cells) => {
          let x0 = 264, y0 = 352, x1 = 0, y1 = 0;
          for (let k = 0; k < cells; k++) { const d = g.getImageData(k * 264, row * 352, 264, 352).data; for (let y = 0; y < 352; y++) for (let x = 0; x < 264; x++) if (d[(y * 264 + x) * 4 + 3] > 24) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
          return { x0, y0, x1, y1 };
        };
        /* the strip itself (docs/CONTRACT.md section 14): the box of the figure in each of its 90 cells, its pixels over alpha 128 */
        const all = g.getImageData(0, 0, c.width, c.height).data, boxes = [];
        for (let row = 0; row < 3; row++) for (let k = 0; k < 30; k++) {
          let x0 = 264, y0 = 352, x1 = -1, y1 = -1;
          for (let y = 0; y < 352; y++) for (let x = 0; x < 264; x++) if (all[((row * 352 + y) * c.width + k * 264 + x) * 4 + 3] > 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
          boxes.push({ row: row + 1, cell: k, x0, x1, y0, y1 });
        }
        const fig = document.querySelector('.librarian-figure'), f = fig.getBoundingClientRect(), sx = f.width / 264, sy = f.height / 352;
        const lines = [];
        for (const el of document.querySelectorAll('.sign-name, .sign-by, .sign-line')) { const r = document.createRange(); r.selectNodeContents(el); for (const q of r.getClientRects()) if (q.width) lines.push(q); }
        const out = { checked: 0, under: [], empty: boxes.filter(b => b.x1 < 0).map(b => `row ${b.row}, cell ${b.cell}`), standing: boxes.find(b => b.row === 1 && b.cell === 29) };
        fig.style.pointerEvents = 'auto';
        for (const [name, row, cells] of [['flip', 0, 30], ['dance', 1, 30], ['dance', 2, 30]]) {
          const u = reach(row, cells), l0 = f.left + u.x0 * sx, r0 = f.left + (u.x1 + 1) * sx, t0 = f.top + u.y0 * sy, b0 = f.top + (u.y1 + 1) * sy;
          for (const q of lines) {
            const l = Math.max(l0, q.left), r = Math.min(r0, q.right), t = Math.max(t0, q.top), b = Math.min(b0, q.bottom);
            if (r - l < 1 || b - t < 1) continue;
            out.checked++;
            const top = document.elementFromPoint((l + r) / 2, (t + b) / 2);
            if (!top || !top.closest('.sign')) out.under.push(`${name} at (${Math.round((l + r) / 2)}, ${Math.round((t + b) / 2)}): ${top ? top.className || top.tagName : 'nothing'} lies on top`);
          }
        }
        fig.style.pointerEvents = '';
        return out;
      });
      passes += p.checked;
      assert.deepStrictEqual(p.empty, [], 'every one of the 90 cells of mascot.webp holds a figure (pixels over alpha 128)');
      const st = p.standing;
      assert.deepStrictEqual([st.x0, st.x1, st.y0, st.y1], [89, 175, 92, 341], `the standing figure (row 1, cell 29 of mascot.webp) is at x 89 to 175, y 92 to 341 of its cell, where the style sheet's box and these tests put him (it is at x ${st.x0} to ${st.x1}, y ${st.y0} to ${st.y1})`);
      assert.deepStrictEqual(p.under, [], `${width} px: where his flip or dance passes the sign's words (${p.checked} places), the words lie on top`);
      /* the skip link still lies over the sign when the Tab key brings it out */
      await page.focus('.skip');
      assert.ok(await page.evaluate(() => { const s = document.querySelector('.skip'), r = s.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === s; }), `${width} px: the skip link, when it has focus, lies over the sign`);
      await noSidewaysScroll(page, `${width} px with the larger librarian`);
    } finally { await v.close(); }
  }
  assert.ok(passes > 0, 'his flip or dance passes the sign somewhere, so the check above checked something');
});

test('the sign: the mark stands left of the name on one line, both in the same cyan, at every width and on all three pages', async () => {
  for (const [address, width] of [['/', 1440], ['/', 1280], ['/', 1152], ['/', 768], ['/', 375], ['/', 320], ['/privacy', 1280], ['/privacy', 320], ['/no/such/page', 320]]) {
    const v = await visit(address, { width, height: 800, reduce: true });
    try {
      const { page } = v;
      const m = await page.evaluate(() => {
        const name = document.querySelector('.sign-name'), logo = name.querySelector('svg.sign-logo'), sign = document.querySelector('.sign');
        const range = document.createRange(), text = [...name.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
        range.selectNodeContents(text);
        const rs = [...range.getClientRects()], t = { l: Math.min(...rs.map(q => q.left)), r: Math.max(...rs.map(q => q.right)), t: Math.min(...rs.map(q => q.top)), b: Math.max(...rs.map(q => q.bottom)), lines: new Set(rs.map(q => Math.round(q.top))).size };
        const l = logo.getBoundingClientRect(), s = sign.getBoundingClientRect(), cs = getComputedStyle(name);
        const wall = getComputedStyle(document.body).backgroundColor;
        return { tag: name.tagName, t, l: { l: l.left, r: l.right, t: l.top, b: l.bottom, w: l.width, h: l.height }, sign: { l: s.left, r: s.right }, colour: cs.color, paint: getComputedStyle(logo.querySelector('path')).fill, size: parseFloat(cs.fontSize), hidden: logo.getAttribute('aria-hidden'), named: name.textContent.trim(), wall };
      });
      const at = `${address} at ${width} px`;
      assert.strictEqual(m.colour, 'rgb(10, 138, 168)', `${at}: the name is cyan`);
      assert.strictEqual(m.paint, m.colour, `${at}: the mark is drawn in the name's colour`);
      assert.strictEqual(m.t.lines, 1, `${at}: the name stays on one line`);
      assert.ok(m.l.r <= m.t.l && m.t.l - m.l.r < m.size * 0.35, `${at}: the mark stands directly left of the name (${(m.t.l - m.l.r).toFixed(1)} px between them)`);
      assert.ok(Math.abs((m.l.t + m.l.b) / 2 - (m.t.t + m.t.b) / 2) < m.size * 0.12, `${at}: mark and name share one middle line`);
      assert.ok(m.l.h >= m.size * 0.7 && m.l.h <= m.size * 0.95 && m.l.w > 10, `${at}: the mark is about as high as the letters (${m.l.h.toFixed(1)} px beside ${m.size.toFixed(1)} px letters)`);
      assert.ok(m.l.l >= m.sign.l - 0.5 && m.t.r <= m.sign.r + 0.5, `${at}: mark and name fit inside the sign (they end at x ${Math.round(m.t.r)}, the sign at x ${Math.round(m.sign.r)})`);
      assert.strictEqual(m.hidden, 'true', `${at}: the mark is decoration: a screen reader gets the name only`);
      assert.strictEqual(m.named, 'MXA Works', `${at}: the name reads "${m.named}"`);
      if (address !== '/') {
        assert.strictEqual(m.tag, 'A', `${at}: on this page mark and name are the link back to the shelf`);
        const box = await page.locator('a.sign-name').boundingBox();
        assert.ok(box.height >= 44, `${at}: that link is ${Math.round(box.height)} px high`);
      }
      await noSidewaysScroll(page, at);
      if (address === '/' && width === 1280) await page.screenshot({ path: path.join(SHOTS, 'sign-1280.png'), clip: { x: 0, y: 0, width: 760, height: 220 } });
    } finally { await v.close(); }
  }
});

/* The mark is taken from the page as it is served and painted large, 10 px to each of its units (it is 100 units high), and
   looked at the way an eye does:
   - it is four pieces of ink with the wall between them, and still four when every piece is made 2 units fatter all round: each
     slit is more than 4 units wide, and none has thinned to a hairline;
   - painted through a mirror it is the same picture. One painter paints both, so the two agree pixel for pixel when the drawing
     is its own mirror image, and the bar only leaves room for another machine's rounding. (The picture beside its own flipped
     copy would not do: a painter smooths a left edge and a right edge a little differently.) */
test('the mark: four pieces that stand apart, and painted through a mirror it is the same picture', async () => {
  const v = await visit('/', { width: 1280, height: 800, reduce: true });
  try {
    const { page } = v;
    const mark = await page.evaluate(() => {
      const s = document.querySelector('.sign-name svg.sign-logo');
      return { box: s.getAttribute('viewBox'), paths: [...s.querySelectorAll('path')].map(p => p.getAttribute('d')), drawn: s.querySelectorAll('g > *').length };
    });
    const box = /^0 0 ([\d.]+) 100$/.exec(mark.box);
    assert.ok(box, `the mark's viewBox starts at 0 0 and is 100 high (it is "${mark.box}")`);
    assert.ok(mark.paths.length === 4 && mark.drawn === 4, `the mark is drawn with four paths and nothing else (${mark.paths.length} paths, ${mark.drawn} shapes)`);
    const m = await page.evaluate(({ paths, width }) => {
      const K = 10, W = Math.round(width * K), H = 100 * K;
      const paint = (grow, mirror) => {
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (mirror) g.setTransform(-K, 0, 0, K, width * K, 0); else g.setTransform(K, 0, 0, K, 0, 0);
        g.fillStyle = g.strokeStyle = '#000'; g.lineJoin = 'round'; g.lineWidth = 2 * grow;
        for (const d of paths) { const p = new Path2D(d); g.fill(p); if (grow) g.stroke(p); }
        const data = g.getImageData(0, 0, W, H).data, ink = new Uint8Array(W * H);
        for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4 + 3];
        return ink;
      };
      /* the pieces of ink: pixels more than half covered that touch, also by a corner, are one piece. Gives the size of each. */
      const pieces = ink => {
        const seen = new Uint8Array(W * H), sizes = [];
        for (let s = 0; s < ink.length; s++) {
          if (ink[s] < 128 || seen[s]) continue;
          let size = 0;
          const todo = [s];
          seen[s] = 1;
          while (todo.length) {
            const i = todo.pop(), x = i % W, y = (i - x) / W;
            size++;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const X = x + dx, Y = y + dy;
              if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
              const j = Y * W + X;
              if (ink[j] >= 128 && !seen[j]) { seen[j] = 1; todo.push(j); }
            }
          }
          sizes.push(size);
        }
        return sizes;
      };
      const plain = paint(0, false), mirrored = paint(0, true);
      let differ = 0, inked = 0;
      for (let i = 0; i < plain.length; i++) { if (Math.abs(plain[i] - mirrored[i]) > 64) differ++; if (plain[i] >= 128) inked++; }
      return { pixels: W * H, inked, pieces: pieces(plain), fat: pieces(paint(2, false)).length, differ };
    }, { paths: mark.paths, width: Number(box[1]) });
    assert.ok(m.inked > m.pixels * 0.3, `the mark was painted (${m.inked} of ${m.pixels} pixels carry ink)`);
    assert.strictEqual(m.pieces.length, 4, `the mark is four pieces of ink that do not touch (it is ${m.pieces.length})`);
    assert.ok(Math.min(...m.pieces) > m.inked * 0.05, `each of the four is a piece of the mark, not a speck (their sizes: ${m.pieces.join(', ')} pixels)`);
    assert.strictEqual(m.fat, 4, `the pieces stand apart by more than 4 units: with each of them 2 units fatter all round there are still four (there are ${m.fat})`);
    assert.ok(m.differ <= 30, `painted through a mirror, the mark is the same picture: ${m.differ} of its ${m.pixels} pixels differ (allowed: 30)`);
  } finally { await v.close(); }
});

test('without :has the cards stay in the page flow under their spines, as on a phone, also at 1280 and 768 px, and the flag keeps its room', async () => {
  for (const [width, height] of [[1280, 800], [768, 1024], [375, 812]]) {
    /* a browser that does not know :has drops every rule that names it, not only the @supports blocks, so every :has( is made unknown */
    const v = await visit('/', { width, height, before: answer('site.css', css => css.split(':has(').join(':not-a-pseudo-class(')) });
    try {
      const { page } = v;
      assert.strictEqual(await page.evaluate(() => CSS.supports('selector(:not-a-pseudo-class(*))')), false, 'the test browser does not know the stand-in selector');
      await ensureOpen(page, lead.id);
      const m = await page.evaluate(id => {
        const d = document.getElementById(id), c = d.querySelector('.card'), s = d.querySelector('summary').getBoundingClientRect(), r = c.getBoundingClientRect(), cat = document.querySelector('.catalogue').getBoundingClientRect(), lib = document.querySelector('.libcard').getBoundingClientRect();
        return { position: getComputedStyle(c).position, gap: r.top - s.bottom, bar: s.width > s.height, mode: getComputedStyle(d.querySelector('.spine-title')).writingMode, cardBottom: r.bottom, catTop: cat.top, libTop: lib.top };
      }, lead.id);
      assert.notStrictEqual(m.position, 'absolute', `${width} px: the open card is not placed on a desk`);
      assert.ok(m.gap >= 0 && m.gap < 40 && m.bar && m.mode === 'horizontal-tb', `${width} px: the pile of the phone, the card right under its slab (gap ${Math.round(m.gap)} px)`);
      assert.ok(m.libTop >= m.cardBottom - 1 && m.cardBottom <= m.catTop, `${width} px: the card covers neither the library's own card nor the catalogue`);
      /* the flag has its room (classes from the template, not :has): it meets no label and no other spine, and he stands on the first
         book; the same when the featured book is not the first one (the flag and the class are moved to the oldest book) */
      if (featured) {
        const where = () => page.evaluate(() => {
          const R = e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; };
          const meet = (a, b) => Math.min(a.r, b.r) - Math.max(a.x, b.x) > 0.5 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 0.5;
          const flag = document.querySelector('.spine-flag'), f = R(flag), mine = flag.closest('li');
          const others = [...document.querySelectorAll('#shelf > li')].filter(li => li !== mine).map(li => R(li.querySelector('.spine')));
          const labels = [...document.querySelectorAll('.shelf-label span, .room-note')].map(R);
          const fig = document.querySelector('.librarian-figure').getBoundingClientRect(), first = document.querySelector('#shelf > li .spine').getBoundingClientRect();
          return { meets: others.some(s => meet(f, s)) || labels.some(l => meet(f, l)), feet: fig.top + fig.height * 342 / 352, firstTop: first.top };
        });
        let f = await where();
        assert.ok(!f.meets, `${width} px without :has: the flag meets no other spine and no label`);
        assert.ok(Math.abs(f.feet - f.firstTop) < 2, `${width} px without :has: he stands on the first book (feet at y ${Math.round(f.feet)}, its top at y ${Math.round(f.firstTop)})`);
        await page.evaluate(() => {
          const lis = [...document.querySelectorAll('#shelf > li')], last = lis[lis.length - 1];
          lis.forEach(li => li.classList.remove('book-flagged'));
          document.querySelector('.shelf').classList.remove('shelf-first-flagged');
          last.classList.add('book-flagged');
          last.querySelector('summary').appendChild(document.querySelector('.spine-flag'));
        });
        f = await where();
        assert.ok(!f.meets, `${width} px without :has: the flag of the oldest book meets no other spine and no label`);
        assert.ok(Math.abs(f.feet - f.firstTop) < 2, `${width} px without :has: he still stands on the first book, which has no flag now`);
      }
      await noSidewaysScroll(page, `${width} px without :has`);
    } finally { await v.close(); }
  }
});

test('with no work, in the pile he and his label are not shown (there is no book to stand on); on the standing shelf they stay', async () => {
  for (const [width, shown] of [[375, false], [320, false], [768, true], [1280, true]]) {
    const v = await visit('/', { width, height: 900, reduce: true });
    try {
      const { page } = v;
      const r = await page.evaluate(() => {
        /* what the template writes when works.json is empty: no book, no label about their order, and the class shelf-empty */
        document.getElementById('shelf').replaceChildren();
        document.querySelectorAll('.shelf-label').forEach(e => e.remove());
        const shelf = document.querySelector('.shelf');
        shelf.classList.remove('shelf-first-flagged');
        shelf.classList.add('shelf-empty');
        return { him: document.querySelector('.librarian-figure').checkVisibility(), label: document.querySelector('.room-note').checkVisibility() };
      });
      assert.deepStrictEqual(r, { him: shown, label: shown }, `${width} px: he and his label ${shown ? 'still stand on the shelf' : 'are not shown in the pile'}`);
      await noSidewaysScroll(page, `${width} px with no work`);
    } finally { await v.close(); }
  }
});

test('an address ending in #id shows the top of that card, at 1280 px and on a phone', async () => {
  for (const [width, height] of [[1280, 800], [375, 812]]) {
    for (const w of works) {
      const v = await visit('/#' + w.id, { width, height });
      try {
        const { page } = v;
        await until(() => isOpen(page, w.id));
        await sleep(400);
        const r = await page.evaluate(id => { const c = document.querySelector('#' + id + ' .card').getBoundingClientRect(); return { top: c.top, bottom: c.bottom, vh: innerHeight, y: scrollY }; }, w.id);
        assert.ok(r.top >= -1 && r.top < r.vh * 0.6, `${width} px, #${w.id}: the top of the card is on the screen (at y ${Math.round(r.top)} of ${r.vh})`);
      } finally { await v.close(); }
    }
  }
  const v = await visit('/', { width: 1280, height: 800 });
  try {
    const { page } = v;
    await page.evaluate(id => { location.hash = id; }, boar.id);
    await until(() => isOpen(page, boar.id));
    await sleep(300);
    const top = await page.evaluate(id => document.querySelector('#' + id + ' .card').getBoundingClientRect().top, boar.id);
    assert.ok(top >= -1 && top < 480, `a later #${boar.id} shows the top of its card too (at y ${Math.round(top)})`);
  } finally { await v.close(); }
});

test('at 768 px no card has a scroll bar of its own, and the space kept for the card is not a dead band under the shortest one', async () => {
  const v = await visit('/', { width: 768, height: 1024 });
  try {
    const { page } = v;
    for (const w of works) {
      await ensureOpen(page, w.id);
      const r = await page.evaluate(id => { const c = document.querySelector('#' + id + ' .card'), b = c.getBoundingClientRect(); return { inner: c.scrollHeight - c.clientHeight, bottom: b.bottom + scrollY, cat: document.querySelector('.catalogue').getBoundingClientRect().top + scrollY }; }, w.id);
      assert.ok(r.inner <= 1, `${w.id}: the card scrolls inside itself by ${r.inner} px`);
      assert.ok(r.cat - r.bottom >= 40 && r.cat - r.bottom < 140, `${w.id}: ${Math.round(r.cat - r.bottom)} px between the card and the catalogue (the usual gap is 60)`);
    }
  } finally { await v.close(); }
});

test('on a phone, a tap that opens another book brings its card into view, whichever card was open before', async () => {
  const v = await visit('/', { width: 375, height: 812, touch: true });
  try {
    const { page } = v;
    for (const w of works.filter(x => x.id !== lead.id).concat([lead])) {
      await page.evaluate(id => document.querySelector('#' + id + ' > summary').scrollIntoView({ block: 'center' }), w.id);
      await sleep(150);
      const box = await page.locator(`#${w.id} > summary`).boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await until(() => isOpen(page, w.id));
      await sleep(300);
      const r = await page.evaluate(id => { const c = document.querySelector('#' + id + ' .card').getBoundingClientRect(), s = document.querySelector('#' + id + ' > summary').getBoundingClientRect(); return { cardTop: c.top, spineTop: s.top, vh: innerHeight }; }, w.id);
      assert.ok(r.cardTop >= 0 && r.cardTop < r.vh * 0.5 && r.spineTop >= -1, `${w.id}: after the tap its card starts at y ${Math.round(r.cardTop)} and its spine at y ${Math.round(r.spineTop)} (screen ${r.vh} px high)`);
    }
    await page.screenshot({ path: path.join(SHOTS, 'page-375-after-tap.png') });
  } finally { await v.close(); }
});

/* A work that is not out yet. While all the real works are on the shelf nothing shows the soon card of the real templates and
   style sheet, so a made-up work is added to a copy of them, in a folder of its own that the test removes (the same copy
   that tests/page.test.js builds for the gate). */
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

test('a work that is not out yet (made up, in a copy of the real page), at 320 px: its card does not widen the page, its address stands on one line, nothing lies over its picture, and it has no way out', async () => {
  await start();
  const copy = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'site.json'), 'utf8')).copy;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mxaworks-soon-'));
  let site = null, ctx = null;
  try {
    soonProject(dir);
    const r = build({ root: dir, out: 'dist' });
    assert.strictEqual(r.ok, true, 'the made-up site builds:\n  ' + r.problems.join('\n  '));
    site = await serve({ root: path.join(dir, 'dist') });
    ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
    const offsite = [];
    await ctx.route('**/*', route => { if (new URL(route.request().url()).origin === site.url) return route.continue(); offsite.push(route.request().url()); return route.abort(); });
    const page = await ctx.newPage();
    await page.goto(site.url + '/');
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await ensureOpen(page, 'zeta');
    const m = await page.evaluate(() => {
      const d = document.getElementById('zeta'), card = d.querySelector('.card'), address = card.querySelector('.card-host'), text = address.firstChild, range = document.createRange();
      let lines = 1, last = null;
      for (let i = 0; i < text.length; i++) {
        range.setStart(text, i); range.setEnd(text, i + 1);
        const q = range.getClientRects()[0];
        if (!q) continue;
        if (last !== null && Math.abs(q.top - last) > 3) lines++;
        last = q.top;
      }
      const a = address.getBoundingClientRect(), c = card.getBoundingClientRect(), stamp = card.querySelector('.stamp'), img = card.querySelector('.card-plate img');
      img.scrollIntoView({ block: 'center' });
      const p = img.getBoundingClientRect(), hit = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
      return { address: address.textContent.trim(), lines, addressRight: a.right, cardRight: c.right, vw: innerWidth, stamp: stamp.textContent.trim(), stampShown: stamp.checkVisibility(), links: d.querySelectorAll('a').length, takes: d.querySelectorAll('a.take').length, onPicture: hit === img };
    });
    assert.strictEqual(m.address, SOON_HOST, 'the card prints the address');
    assert.strictEqual(m.lines, 1, `the address stands on one line at 320 px (it takes ${m.lines})`);
    assert.ok(m.addressRight <= m.vw && m.cardRight <= m.vw, `the address (to x ${Math.round(m.addressRight)}) and the card (to x ${Math.round(m.cardRight)}) end inside the window (${m.vw} px)`);
    await noSidewaysScroll(page, '320 px, a work that is not out yet');
    assert.strictEqual(m.stamp, copy.stampSoon, `the stamp says "${copy.stampSoon}"`);
    assert.ok(m.stampShown, 'the stamp is shown');
    assert.strictEqual(m.takes, 0, 'no a.take: a work that is not out yet has no way out');
    assert.strictEqual(m.links, 0, 'no link at all in the book of a work that is not out yet');
    assert.ok(m.onPicture, 'nothing lies over the picture');
    assert.strictEqual(await page.locator('#catalogue li[data-work="zeta"] a').count(), 0, 'no link in its catalogue row either');
    assert.deepStrictEqual(offsite, [], 'the page asks nothing of another origin');
  } finally {
    if (ctx) await ctx.close();
    if (site) site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

run();
