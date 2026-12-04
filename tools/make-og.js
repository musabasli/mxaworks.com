#!/usr/bin/env node
// Draws the two pictures that a shared link and a phone's home screen ask for, from the real thing:
//
//   public/og.png                  1200 x 630: a picture of the built page itself, the wall sign and the shelf with every book
//                                  closed (no card open). It is what a chat app shows under a link to mxaworks.com.
//   public/apple-touch-icon.png    180 x 180: public/favicon.svg centred on the wall colour of the page.
//
//   node tools/make-og.js                draw both
//   node tools/make-og.js --check        draw nothing; exit 1 unless both files exist with exactly those sizes
//   node tools/make-og.js --hide ".desk" leave out what a CSS selector names (it stays invisible but keeps its place), for example a card
//   node tools/make-og.js --scroll 120   scroll the page 120 px down before the og picture is taken
//   node tools/make-og.js --fit          shrink the page until the whole shelf is in the og picture (it is cropped by default)
//   node tools/make-og.js --root <dir>   another project folder (the tests use this on fixtures)
//
// It builds the site into a scratch folder (dist-og-<pid>, removed again), serves it with serve() of tests/lib.js, opens it in
// Chromium through Playwright (tests/node_modules; this tool installs nothing) and takes the picture. It looks for the hooks
// of docs/CONTRACT.md section 6: #shelf, details[name=shelf] and summary.spine. Without them it stops and says so.
// Run it again after the page or the favicon changes; the PNGs are committed, and Cloudflare never runs this tool.
'use strict';
const fs = require('fs');
const path = require('path');
const { build } = require('./build');
const { readPngSize } = require('./make-dist');
const { serve } = require('../tests/lib');

const PROJECT = path.join(__dirname, '..');
const PICTURES = [['og.png', 1200, 630], ['apple-touch-icon.png', 180, 180]];

/* what is wrong with the two pictures in `dir` (a list of lines; empty when both exist with the right size) */
function sizeProblems(dir) {
  const problems = [];
  for (const [name, w, h] of PICTURES) {
    const s = fs.existsSync(path.join(dir, name)) ? readPngSize(path.join(dir, name)) : undefined;
    if (s === undefined) problems.push(`${name}: is missing`);
    else if (!s) problems.push(`${name}: is not a PNG picture`);
    else if (s[0] !== w || s[1] !== h) problems.push(`${name}: is ${s[0]} by ${s[1]} pixels, it must be ${w} by ${h}`);
  }
  return problems;
}

function loadPlaywright() {
  for (const p of [path.join(PROJECT, 'tests', 'node_modules', 'playwright'), 'playwright']) {
    try { return require(p); } catch (e) { /* try the next place */ }
  }
  throw new Error('Playwright is not installed. It lives in tests/node_modules (cd tests && npm install); this tool installs nothing.');
}

const page64 = (type, buf) => `data:${type};base64,${buf.toString('base64')}`;

/* draw({ root, scroll, fit, hide, log }) -> { og, icon, notes }. Writes root/public/og.png and, when root/public/favicon.svg exists,
   root/public/apple-touch-icon.png. Throws, having written nothing, when the site does not build or the page has no shelf. */
async function draw(opts = {}) {
  const root = path.resolve(opts.root || PROJECT);
  const log = opts.log || (() => {});
  const playwright = loadPlaywright();
  const r = build({ root, out: `dist-og-${process.pid}` });
  if (!r.ok) throw new Error('the site does not build, so there is nothing to draw:\n  ' + r.problems.join('\n  '));
  const notes = [];
  let base = null, browser = null;
  try {
    base = await serve({ root: r.out });
    browser = await playwright.chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    await page.goto(base.url + '/', { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const hooks = await page.evaluate(() => ({
      shelf: !!document.querySelector('#shelf'),
      books: document.querySelectorAll('#shelf details[name=shelf]').length,
      spines: document.querySelectorAll('#shelf details[name=shelf] summary.spine').length,
    }));
    const missing = [];
    if (!hooks.shelf) missing.push('#shelf');
    if (!hooks.books) missing.push('details[name=shelf]');
    if (!hooks.spines) missing.push('summary.spine');
    if (missing.length) throw new Error(`the built page has no ${missing.join(', no ')} (docs/CONTRACT.md section 6), so there is no shelf to draw. Nothing was written.`);

    // every book closed, so no card is open; the wall colour is whatever the page paints behind everything
    await page.evaluate(() => document.querySelectorAll('details[name=shelf]').forEach(d => { d.open = false; }));
    const wall = await page.evaluate(() => {
      const bg = e => getComputedStyle(e).backgroundColor;
      const clear = c => /^rgba\(.*,\s*0\)$/.test(c) || c === 'transparent';
      return !clear(bg(document.body)) ? bg(document.body) : !clear(bg(document.documentElement)) ? bg(document.documentElement) : 'rgb(255, 255, 255)';
    });
    if (opts.hide) await page.evaluate(sel => { document.querySelectorAll(sel).forEach(e => { e.style.visibility = 'hidden'; }); }, opts.hide);
    await page.evaluate(y => window.scrollTo(0, y), opts.scroll || 0);
    // Where the books stand, the list may have no box of its own (display:contents in site.css): then its books say where it ends.
    const bottom = await page.evaluate(() => {
      const list = document.querySelector('#shelf');
      const ends = [list, ...list.children].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 || r.height > 0).map(r => r.bottom);
      return Math.ceil((ends.length ? Math.max(...ends) : 0) + window.scrollY);
    });
    let og;
    if (opts.fit && bottom + 24 > 630) {
      // a taller page, taken whole, then shrunk to the height of the picture on the wall colour
      await page.setViewportSize({ width: 1200, height: bottom + 24 });
      const tall = await page.screenshot({ type: 'png' });
      const flat = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
      await flat.setContent(`<!doctype html><body style="margin:0;background:${wall}"><img alt="" src="${page64('image/png', tall)}" style="display:block;height:630px;width:auto;margin:0 auto"></body>`);
      await flat.evaluate(() => document.images[0].decode());
      og = await flat.screenshot({ type: 'png' });
    } else {
      if (bottom > 630) notes.push(`the shelf ends ${bottom - 630} px below the picture: use --fit to shrink the page, or --scroll to move it`);
      og = await page.screenshot({ type: 'png' });
    }
    fs.mkdirSync(path.join(root, 'public'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'og.png'), og);
    log('wrote public/og.png');

    const favicon = path.join(root, 'public', 'favicon.svg');
    let icon = null;
    if (fs.existsSync(favicon)) {
      const tile = await browser.newPage({ viewport: { width: 180, height: 180 }, deviceScaleFactor: 1 });
      await tile.setContent(`<!doctype html><body style="margin:0;height:180px;background:${wall};display:grid;place-items:center"><img alt="" width="116" height="116" src="${page64('image/svg+xml', fs.readFileSync(favicon))}"></body>`);
      await tile.evaluate(() => document.images[0].decode());
      fs.writeFileSync(path.join(root, 'public', 'apple-touch-icon.png'), await tile.screenshot({ type: 'png' }));
      icon = 'public/apple-touch-icon.png';
      log('wrote public/apple-touch-icon.png');
    } else notes.push('public/favicon.svg is missing, so apple-touch-icon.png was not drawn');
    return { og: 'public/og.png', icon, notes };
  } finally {
    if (browser) await browser.close();
    if (base) base.close();
    fs.rmSync(r.out, { recursive: true, force: true });
  }
}

async function main() {
  const a = process.argv.slice(2);
  const val = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  const root = path.resolve(val('root') || PROJECT);   // --root is for the tests: another project folder
  if (a.includes('--check')) {
    const bad = sizeProblems(path.join(root, 'public'));
    bad.forEach(p => console.log(p));
    console.log(bad.length ? `${bad.length} problem(s)` : 'og.png is 1200 by 630 and apple-touch-icon.png is 180 by 180');
    process.exit(bad.length ? 1 : 0);
  }
  const r = await draw({ root, scroll: Number(val('scroll')) || 0, fit: a.includes('--fit'), hide: val('hide'), log: console.log });
  r.notes.forEach(n => console.log('note: ' + n));
  const bad = sizeProblems(path.join(root, 'public'));
  bad.forEach(p => console.log(p));
  process.exit(bad.length ? 1 : 0);
}

module.exports = { draw, sizeProblems, PICTURES };
if (require.main === module) main().catch(e => { console.error('make-og: ' + e.message); process.exit(1); });
