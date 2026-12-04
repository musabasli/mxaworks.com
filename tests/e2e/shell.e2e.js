/* Real-browser checks of the shell: the host's policy and headers proven live in Chromium, nothing stored and no cookie, the
   right content types, the 404 page at any depth, /privacy, and the share-picture tool (tools/make-og.js) on a project of its own.

   The site is built into a folder of this file's own (dist-e2e-PID, removed at the end) and served by serve() of tests/lib.js, which
   applies public/_headers the way the host does, so a policy violation here is one a visitor would hit. Every request that is not
   to that server is aborted before it leaves the machine, and any attempt is recorded and checked: no test needs the network. */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, run, assert, serve, pw, ROOT, sleep, parseHeaders } = require('../lib');
const { build } = require('../../tools/build');
const og = require('../../tools/make-og');
const dist = require('../../tools/make-dist');
const { withFixture, TEMPLATES: T } = require('../build.test.js');

const RULES = parseHeaders(path.join(ROOT, 'public', '_headers'));
const SECURITY = Object.fromEntries(RULES.find(r => r.pattern === '/*').headers.map(h => [h.name, h.value]));
const SITE = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'site.json'), 'utf8'));

let env = null;
async function getEnv() {
  if (!env) {
    const r = build({ root: ROOT, out: 'dist-e2e-' + process.pid });
    if (!r.ok) throw new Error('the site does not build:\n  ' + r.problems.join('\n  '));
    env = { out: r.out, base: await serve({ root: r.out }), browser: await pw().chromium.launch() };
  }
  return env;
}
process.on('exit', () => { try { if (env) { env.browser.close(); env.base.close(); fs.rmSync(env.out, { recursive: true, force: true }); } } catch (e) { /* the process is ending anyway */ } });

/* a page that records console errors, page errors, every request attempted, every response and every policy violation */
async function open(viewport = { width: 1000, height: 800 }) {
  const { browser, base } = await getEnv();
  const ctx = await browser.newContext({ viewport });
  // `requests` holds every request the page tried, also those the policy stopped; `failed` says how each failed;
  // `aborted` holds those that got as far as this network guard, which the policy should never let happen
  const seen = { errors: [], requests: [], responses: [], failed: [], aborted: [] };
  await ctx.route(u => !u.href.startsWith(base.url), route => { seen.aborted.push(route.request().url()); route.abort(); });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') seen.errors.push(m.text()); });
  page.on('pageerror', e => seen.errors.push('page error: ' + e.message));
  page.on('request', r => seen.requests.push(r.url()));
  page.on('requestfailed', r => seen.failed.push([r.url(), (r.failure() || {}).errorText || '']));
  page.on('response', r => seen.responses.push({ url: r.url(), status: r.status(), headers: r.headers() }));
  await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
  return { page, ctx, seen };
}
const url = p => env.base.url + p;
const outside = seen => seen.requests.filter(u => !u.startsWith(env.base.url));
const violations = page => page.evaluate(() => window.__csp || []);
const builtFile = rel => fs.readFileSync(path.join(env.out, rel), 'utf8');

test('the policy is live: an injected inline script, handler or style attribute does nothing, and a picture or script from another origin is blocked before it is even asked for', async () => {
  const { page, seen } = await open();
  await getEnv();
  const home = await page.goto(url('/'));
  assert.strictEqual(home.headers()['content-security-policy'], SECURITY['content-security-policy']);
  const r = await page.evaluate(async () => {
    const out = {};
    window.__ran = 0;
    const s = document.createElement('script'); s.textContent = 'window.__ran = 1'; document.head.appendChild(s); out.inline = window.__ran;
    const b = document.createElement('button'); b.setAttribute('onclick', 'window.__ran = 2'); document.body.appendChild(b); b.click(); out.handler = window.__ran;
    const d = document.createElement('div'); d.setAttribute('style', 'width:123px'); document.body.appendChild(d); out.styleAttribute = getComputedStyle(d).width === '123px';
    const settle = (el, set) => new Promise(res => { el.onload = () => res('loaded'); el.onerror = () => res('blocked'); set(); setTimeout(() => res('timeout'), 4000); });
    const img = new Image(); out.image = await settle(img, () => { img.src = 'https://other.example/x.png'; });
    const sc = document.createElement('script'); out.script = await settle(sc, () => { sc.src = 'https://other.example/a.js'; document.head.appendChild(sc); });
    const lk = document.createElement('link'); lk.rel = 'stylesheet'; out.sheet = await settle(lk, () => { lk.href = 'https://other.example/a.css'; document.head.appendChild(lk); });
    return out;
  });
  assert.strictEqual(r.inline, 0, 'an inline script ran');
  assert.strictEqual(r.handler, 0, 'an inline handler ran');
  assert.strictEqual(r.styleAttribute, false, 'an inline style attribute was applied');
  assert.strictEqual(r.image, 'blocked'); assert.strictEqual(r.script, 'blocked'); assert.strictEqual(r.sheet, 'blocked');
  const v = await violations(page);
  for (const directive of ['script-src-elem', 'script-src-attr', 'style-src-attr', 'img-src', 'style-src-elem']) assert.ok(v.some(x => x.startsWith(directive + ' ')), `no ${directive} violation was reported: ${v.join(', ')}`);
  for (const u of ['https://other.example/x.png', 'https://other.example/a.js', 'https://other.example/a.css']) {
    const f = seen.failed.find(x => x[0] === u);
    assert.ok(f && /csp/i.test(f[1]), `${u} was not stopped by the policy (${f ? f[1] : 'no failure seen'})`);   // Chromium says blockedReason "csp"
  }
  assert.deepStrictEqual(seen.aborted, [], 'a request got as far as the network: the policy should stop it first');
});

test('the policy lets the site\'s own files through: the three pages load with no violation, no console error and no request to another origin', async () => {
  for (const [route, status] of [['/', 200], ['/privacy', 200], ['/no/such/page', 404]]) {
    const { page, seen } = await open();
    await getEnv();
    const resp = await page.goto(url(route));
    assert.strictEqual(resp.status(), status, route);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    assert.deepStrictEqual(await violations(page), [], route + ': policy violations');
    assert.deepStrictEqual(seen.errors.filter(e => !(status === 404 && /status of 404/.test(e))), [], route + ': console errors');
    assert.deepStrictEqual(outside(seen), [], route + ': requests to another origin');
    assert.ok(seen.responses.some(x => x.url === url('/site.css') && x.status === 200), route + ': site.css loaded');
    assert.strictEqual((await page.textContent('h1')).trim().length > 0, true, route + ': a heading');
  }
});

test('security headers: every response carries the policy and the rest, none sets a cookie, and cache times follow public/_headers', async () => {
  const { page } = await open();
  await getEnv();
  const paths = ['/', '/privacy', '/no/such/page', '/site.css', '/works.css', '/ads.txt', '/robots.txt', '/sitemap.xml', '/og.png', '/favicon.svg'];
  const font = fs.readdirSync(path.join(env.out, 'fonts')).find(f => f.endsWith('.woff2'));
  const plate = fs.existsSync(path.join(env.out, 'plates')) ? fs.readdirSync(path.join(env.out, 'plates'))[0] : null;
  paths.push('/fonts/' + font); if (plate) paths.push('/plates/' + plate);
  const cache = { '/og.png': 86400, '/favicon.svg': 86400 };
  cache['/fonts/' + font] = 2592000; if (plate) cache['/plates/' + plate] = 86400;
  for (const p of paths) {
    const res = await page.request.get(url(p));
    const h = res.headers();
    for (const [name, value] of Object.entries(SECURITY)) assert.strictEqual(h[name], value, `${p}: ${name}`);
    assert.strictEqual(h['set-cookie'], undefined, p + ' sets a cookie');
    if (cache[p]) assert.strictEqual(h['cache-control'], 'public, max-age=' + cache[p], p);
    else assert.strictEqual(h['cache-control'], undefined, p + ' has no rule of its own');
  }
  assert.strictEqual((await page.request.get(url('/_headers'))).status(), 404, '_headers is read by the host, not served');
});

test('a visit leaves nothing behind: no cookie, nothing in localStorage, sessionStorage, IndexedDB, caches or service workers, before and after the visitor opens a book and uses the keyboard', async () => {
  const { page, ctx, seen } = await open();
  await getEnv();
  const state = () => page.evaluate(async () => ({
    cookie: document.cookie, local: localStorage.length, session: sessionStorage.length,
    idb: (await indexedDB.databases()).length, caches: (await caches.keys()).length, workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
  const none = { cookie: '', local: 0, session: 0, idb: 0, caches: 0, workers: 0 };
  await page.goto(url('/'));
  assert.deepStrictEqual(await state(), none, 'after arriving');
  const spines = page.locator('details[name=shelf] > summary.spine');
  assert.ok(await spines.count() > 0, 'the page has books to open (docs/CONTRACT.md section 6)');
  await spines.first().click();
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');   // no Enter: it could follow a link away, and the network is closed
  await sleep(200);
  assert.deepStrictEqual(await state(), none, 'after using the page');
  await page.goto(url('/privacy'));
  assert.deepStrictEqual(await state(), none, 'on the privacy page');
  assert.deepStrictEqual(await ctx.cookies(), [], 'the browser holds no cookie for the site');
  assert.deepStrictEqual(seen.responses.filter(r => r.headers['set-cookie'] !== undefined).map(r => r.url), [], 'a response set a cookie');
  assert.deepStrictEqual(await violations(page), []);
});

test('content types: ads.txt and robots.txt are plain text, sitemap.xml is XML, site.css is CSS, and the files are what was built', async () => {
  const { page } = await open();
  await getEnv();
  for (const [p, type] of [['/ads.txt', /^text\/plain/], ['/robots.txt', /^text\/plain/], ['/sitemap.xml', /^(application|text)\/xml/], ['/site.css', /^text\/css/], ['/works.css', /^text\/css/], ['/privacy', /^text\/html/], ['/', /^text\/html/]]) {
    const res = await page.request.get(url(p));
    assert.strictEqual(res.status(), 200, p);
    assert.match(res.headers()['content-type'], type, p);
  }
  assert.strictEqual(await (await page.request.get(url('/ads.txt'))).text(), fs.readFileSync(path.join(ROOT, 'public', 'ads.txt'), 'utf8'));
  assert.deepStrictEqual(dist.checkAdsTxt(await (await page.request.get(url('/ads.txt'))).text()), [], 'what is served is a valid ads.txt');
  assert.strictEqual(await (await page.request.get(url('/robots.txt'))).text(), `User-agent: *\nAllow: /\n\nSitemap: ${SITE.url}/sitemap.xml\n`);
});

test('an unknown address, however deep, answers 404 with the 404 page, and that page still finds its style sheet; /privacy answers 200 with the privacy page', async () => {
  const { page, seen } = await open();
  await getEnv();
  const page404 = builtFile('404.html');
  for (const p of ['/no/such/deep/path', '/x', '/fonts/nope.woff2', '/plates/nope.jpg', '/privacy/extra', '/index.htm']) {
    const res = await page.request.get(url(p));
    assert.strictEqual(res.status(), 404, p);
    assert.strictEqual(await res.text(), page404, p + ' answers with 404.html');
    assert.strictEqual(res.headers()['content-security-policy'], SECURITY['content-security-policy'], p);
  }
  const resp = await page.goto(url('/no/such/deep/path'));
  assert.strictEqual(resp.status(), 404);
  await page.waitForLoadState('networkidle');
  assert.ok(seen.responses.some(r => r.url === url('/site.css') && r.status === 200), 'the 404 page found /site.css from a deep address');
  assert.strictEqual(await page.evaluate(() => [...document.styleSheets].every(s => { try { return s.cssRules.length > 0; } catch (e) { return false; } })), true, 'the style sheet applied');
  const priv = await page.goto(url('/privacy'));
  assert.strictEqual(priv.status(), 200);
  assert.strictEqual(await priv.text(), builtFile('privacy.html'));
});

/* the share-picture tool, on a project of its own */
test('make-og draws the share picture from the built page and the touch icon from the favicon: right sizes, real pictures, no scratch folder left', async () => withFixture({}, async fx => {
  const logged = [];
  const r = await og.draw({ root: fx.dir, log: m => logged.push(m) });
  assert.deepStrictEqual(logged, ['wrote public/og.png', 'wrote public/apple-touch-icon.png']);
  assert.deepStrictEqual(og.sizeProblems(path.join(fx.dir, 'public')), []);
  assert.deepStrictEqual(dist.readPngSize(path.join(fx.dir, 'public', 'og.png')), [1200, 630]);
  assert.deepStrictEqual(dist.readPngSize(path.join(fx.dir, 'public', 'apple-touch-icon.png')), [180, 180]);
  assert.ok(fs.statSync(path.join(fx.dir, 'public', 'og.png')).size > 3000, 'a flat colour would be about 1 KB: this is a picture of a page');
  assert.ok(fs.statSync(path.join(fx.dir, 'public', 'apple-touch-icon.png')).size > 400);
  assert.strictEqual(r.icon, 'public/apple-touch-icon.png');
  assert.deepStrictEqual(fs.readdirSync(fx.dir).filter(f => f.startsWith('dist-og-')), []);
  assert.strictEqual(dist.makeDist({ root: fx.dir }).ok, true, 'the gate accepts the pictures it drew');
}));

test('make-og crops a page taller than the picture and says so; --fit shrinks it until the whole shelf is in; --scroll moves the crop', async () => withFixture({}, async fx => {
  const file = path.join(fx.dir, 'public', 'og.png');
  const plain = await og.draw({ root: fx.dir });
  assert.ok(plain.notes.some(n => /^the shelf ends \d+ px below the picture: use --fit to shrink the page, or --scroll to move it$/.test(n)), plain.notes.join('; '));
  const cropped = fs.readFileSync(file);
  const fit = await og.draw({ root: fx.dir, fit: true });
  assert.deepStrictEqual(fit.notes, []);
  const shrunk = fs.readFileSync(file);
  assert.ok(!shrunk.equals(cropped), '--fit changed nothing');
  assert.deepStrictEqual(dist.readPngSize(file), [1200, 630]);
  await og.draw({ root: fx.dir, scroll: 300 });
  const scrolled = fs.readFileSync(file);
  assert.ok(!scrolled.equals(cropped) && !scrolled.equals(shrunk), '--scroll changed nothing');
  assert.deepStrictEqual(dist.readPngSize(file), [1200, 630]);
  await og.draw({ root: fx.dir, hide: 'h1, footer' });
  const hidden = fs.readFileSync(file);
  assert.ok(!hidden.equals(cropped), '--hide changed nothing');
  assert.deepStrictEqual(dist.readPngSize(file), [1200, 630]);
}));

test('make-og still finds the end of the shelf when the list has no box of its own (display:contents, as where the books stand)', async () => withFixture({ 'src/site.css': T['src/site.css'] + '\n#shelf{display:contents}\n' }, async fx => {
  const file = path.join(fx.dir, 'public', 'og.png');
  const plain = await og.draw({ root: fx.dir });
  assert.ok(plain.notes.some(n => /^the shelf ends \d+ px below the picture: use --fit to shrink the page, or --scroll to move it$/.test(n)), 'it measured the books, not the empty box of the list: ' + JSON.stringify(plain.notes));
  const cropped = fs.readFileSync(file);
  const fit = await og.draw({ root: fx.dir, fit: true });
  assert.deepStrictEqual(fit.notes, []);
  assert.ok(!fs.readFileSync(file).equals(cropped), '--fit changed nothing');
  assert.deepStrictEqual(dist.readPngSize(file), [1200, 630]);
}));

test('at the size the share picture is drawn at (1200 by 630) the real page says where its shelf ends, by the list or by its books', async () => {
  const { page, ctx } = await open({ width: 1200, height: 630 });
  try {
    await page.goto(url('/'));
    await page.evaluate(() => document.fonts.ready.then(() => true));
    /* the same measure tools/make-og.js takes */
    const m = await page.evaluate(() => {
      const list = document.querySelector('#shelf');
      const ends = [list, ...list.children].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 || r.height > 0).map(r => r.bottom);
      const plank = document.querySelector('.shelf').getBoundingClientRect().bottom;
      return { display: getComputedStyle(list).display, end: ends.length ? Math.max(...ends) : 0, plank };
    });
    assert.ok(m.end > 200 && Math.abs(m.end - m.plank) < 2, `the shelf ends at y ${Math.round(m.end)}, the bottom of its plank (y ${Math.round(m.plank)}); the list is display:${m.display} there`);
  } finally { await ctx.close(); }
});

test('make-og draws no touch icon without a favicon, says so, and still draws the share picture', async () => withFixture({ 'public/favicon.svg': null, 'public/apple-touch-icon.png': null }, async fx => {
  const r = await og.draw({ root: fx.dir });
  assert.strictEqual(r.icon, null);
  assert.ok(r.notes.includes('public/favicon.svg is missing, so apple-touch-icon.png was not drawn'), r.notes.join('; '));
  assert.ok(fs.existsSync(path.join(fx.dir, 'public', 'og.png')) && !fs.existsSync(path.join(fx.dir, 'public', 'apple-touch-icon.png')));
}));

/* the touch icon in public/ is the favicon of today: drawn again here the way tools/make-og.js draws it (the mark, 116 px, in the
   middle of a tile of the wall colour, 180 by 180) and laid over the committed picture, so a new mark without a make-og run fails */
test('public/apple-touch-icon.png is public/favicon.svg on the wall colour, 180 by 180, as tools/make-og.js draws it', async () => {
  const { page, ctx } = await open();
  const tile = await env.browser.newPage({ viewport: { width: 180, height: 180 }, deviceScaleFactor: 1 });
  try {
    const file = name => fs.readFileSync(path.join(ROOT, 'public', name));
    assert.deepStrictEqual(dist.readPngSize(path.join(ROOT, 'public', 'apple-touch-icon.png')), [180, 180], 'the touch icon is 180 by 180');
    await page.goto(url('/'));
    const wall = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);   /* the colour make-og takes for the wall */
    await tile.setContent(`<!doctype html><body style="margin:0;height:180px;background:${wall};display:grid;place-items:center"><img alt="" width="116" height="116" src="data:image/svg+xml;base64,${file('favicon.svg').toString('base64')}"></body>`);
    await tile.evaluate(() => document.images[0].decode());
    const drawn = await tile.screenshot({ type: 'png' });
    const d = await tile.evaluate(async ([a, b]) => {
      const pixels = async src => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = 180; c.height = 180; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); return g.getImageData(0, 0, 180, 180).data; };
      const p = await pixels(a), q = await pixels(b);
      let far = 0, sum = 0;
      for (let i = 0; i < p.length; i += 4) { const m = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])); sum += m; if (m > 32) far++; }
      return { far, mean: sum / (p.length / 4) };
    }, ['data:image/png;base64,' + drawn.toString('base64'), 'data:image/png;base64,' + file('apple-touch-icon.png').toString('base64')]);
    /* the same drawing on the same browser gives the same pixels; the bars leave room for another machine's smoothing of the edges */
    assert.ok(d.far <= 100 && d.mean <= 1, `apple-touch-icon.png is not favicon.svg of today: ${d.far} of its 32400 pixels differ by more than 32, by ${d.mean.toFixed(2)} on average (allowed: 100 and 1). Run node tools/make-og.js and take og.png back only when the page looks as it did before; a new mark changes the sign too, so then run node tools/make-og.js --fit and keep both pictures (docs/CONTRACT.md sections 14 and 15)`);
  } finally { await tile.close(); await ctx.close(); }
});

test('make-og stops with a clear message, and writes nothing, when the page has no shelf, no details[name=shelf] or no summary.spine', async () => {
  for (const [what, change, rx] of [
    ['an id', { 'src/index.html': T['src/index.html'].replace('<ol id="shelf">', '<ol id="books">') }, /no #shelf, no details\[name=shelf\], no summary\.spine/],
    ['the group name', { 'src/_book.html': T['src/_book.html'].replace(' name="shelf"', '') }, /no details\[name=shelf\], no summary\.spine \(docs\/CONTRACT\.md section 6\)/],
    ['the spine class', { 'src/_book.html': T['src/_book.html'].replace('<summary class="spine">', '<summary>') }, /no summary\.spine/],
  ]) {
    await withFixture(change, async fx => {
      const before = fs.readFileSync(path.join(fx.dir, 'public', 'og.png'));
      await assert.rejects(og.draw({ root: fx.dir }), rx, what);
      assert.ok(fs.readFileSync(path.join(fx.dir, 'public', 'og.png')).equals(before), what + ': og.png was changed');
      assert.deepStrictEqual(fs.readdirSync(fx.dir).filter(f => f.startsWith('dist-og-')), [], what + ': scratch folder left behind');
    });
  }
  await withFixture({ 'content/works.json': '[{"id":"x"}]' }, async fx => { await assert.rejects(og.draw({ root: fx.dir }), /the site does not build, so there is nothing to draw/); });
});

/* FACE_LACKS in tools/build.js says which letters a lettering's font files do not have (docs/CONTRACT.md section 11). It is
   checked here against the real style sheet and the real font files only (a page of its own, not the built site): every
   Turkish letter must be drawn by the lettering's own font unless the list names it, and the list may name nothing the font has. */
test('FACE_LACKS is the truth: each lettering draws ç Ç ğ Ğ ı İ ö Ö ş Ş ü Ü in its own font, except exactly the letters the list names', async () => {
  const { FACES, FACE_LACKS } = require('../../tools/build');
  const lacks = face => [...((FACE_LACKS || {})[face] || '')];
  const css = fs.readFileSync(path.join(ROOT, 'src', 'site.css'), 'utf8');
  const familyOf = face => {
    const m = new RegExp(`\\.f-${face}\\s*\\{[^}]*?font-family\\s*:\\s*['"]([^'"]+)['"]`).exec(css);
    assert.ok(m, `src/site.css has no .f-${face} rule that names its font family first`);
    return m[1];
  };
  const letters = face => [...new Set([...'çÇğĞıİöÖşŞüÜ', ...lacks(face)])];
  const dir = fs.mkdtempSync(path.join(ROOT, 'tests', '.tmp-fx-'));
  let base = null, browser = null;
  try {
    fs.writeFileSync(path.join(dir, 'site.css'), css);
    fs.cpSync(path.join(ROOT, 'public', 'fonts'), path.join(dir, 'fonts'), { recursive: true });
    const probe = FACES.map(face => `<p class="f-${face}">${letters(face).map(ch => `<span data-face="${face}" data-ch="${ch}">${ch}</span>`).join(' ')}</p>`).join('\n');
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html>\n<html lang="tr">\n<head><meta charset="utf-8"><link rel="stylesheet" href="site.css"></head>\n<body>\n${probe}\n</body>\n</html>\n`);
    base = await serve({ root: dir });
    browser = await pw().chromium.launch();
    const ctx = await browser.newContext();
    await ctx.route(u => !u.href.startsWith(base.url), route => route.abort());
    const page = await ctx.newPage();
    await page.goto(base.url + '/');
    await page.evaluate(() => Promise.all([...document.fonts].map(f => f.load().catch(() => null))).then(() => document.fonts.ready).then(() => true));
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'span[data-face]' });
    assert.strictEqual(nodeIds.length, FACES.reduce((n, face) => n + letters(face).length, 0), 'one probe for each letter in each lettering');
    const wrong = [];
    for (const nodeId of nodeIds) {
      const { attributes } = await cdp.send('DOM.getAttributes', { nodeId });
      const a = {};
      for (let i = 0; i < attributes.length; i += 2) a[attributes[i]] = attributes[i + 1];
      const face = a['data-face'], ch = a['data-ch'], family = familyOf(face);
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });   /* a variable font names its default instance, e.g. "Grandstander Thin" */
      const own = fonts.length > 0 && fonts.every(f => f.isCustomFont && (f.familyName === family || f.familyName.startsWith(family + ' ')));
      const listed = lacks(face).includes(ch);
      if (listed && own) wrong.push(`${face}: FACE_LACKS says it has no ${ch}, but ${family} draws it (take ${ch} off the list in tools/build.js)`);
      if (!listed && !own) wrong.push(`${face}: ${ch} is drawn in ${fonts.map(f => f.familyName).join(', ') || 'nothing'}, not in ${family} (add ${ch} to FACE_LACKS in tools/build.js)`);
    }
    assert.deepStrictEqual(wrong, []);
  } finally {
    if (browser) await browser.close();
    if (base) base.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

run();
