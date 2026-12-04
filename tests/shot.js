/* Screenshots of the three pages, for a person to look at:  node shot.js   (npm run shots)

   Builds the site into a folder of its own (dist-shots-PID, removed again), serves it with serve() of lib.js and opens the home page,
   the privacy page and the 404 page in real Chromium at 1280, 768, 375 and 320 px wide. The pictures go to tests/shots/ as
   NAME-WIDTH.png, for example index-1280.png, privacy-375.png and 404-320.png; each shows the whole page, not only the first screen.
   Motion is switched off so a picture shows the same thing every time, and every request that is not to the local server is aborted.
   Page errors, console errors and any request to another origin are printed, and the exit code is 1 when there was one, or when
   a page answers with another status than 200 (404 for the 404 page). */
'use strict';
const fs = require('fs');
const path = require('path');
const { serve, pw, ROOT } = require('./lib');
const { build } = require('../tools/build');

const OUT = path.join(__dirname, 'shots');
const PAGES = [['index', '/', 200], ['privacy', '/privacy', 200], ['404', '/no/such/page', 404]];
const SIZES = [[1280, 800], [768, 1024], [375, 812], [320, 640]];

async function main() {
  const r = build({ root: ROOT, out: 'dist-shots-' + process.pid });
  if (!r.ok) { console.error('shot: the site does not build:\n  ' + r.problems.join('\n  ')); process.exit(1); }
  fs.mkdirSync(OUT, { recursive: true });
  const base = await serve({ root: r.out });
  const browser = await pw().chromium.launch();
  const problems = [], written = [];
  try {
    for (const [width, height] of SIZES) {
      const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      await ctx.route(u => !u.href.startsWith(base.url), route => route.abort());
      for (const [name, route, status] of PAGES) {
        const where = `${name} at ${width} px`;
        const page = await ctx.newPage();
        page.on('pageerror', e => problems.push(`${where}: page error: ${e.message}`));
        page.on('console', m => { if (m.type() === 'error' && !(status === 404 && /status of 404/.test(m.text()))) problems.push(`${where}: console error: ${m.text()}`); });
        page.on('request', q => { if (!q.url().startsWith(base.url)) problems.push(`${where}: asked for ${q.url()}`); });
        const resp = await page.goto(base.url + route, { waitUntil: 'load' });
        if (resp.status() !== status) problems.push(`${where}: answered ${resp.status()}, expected ${status}`);
        await page.evaluate(() => document.fonts.ready);
        const file = path.join(OUT, `${name}-${width}.png`);
        await page.screenshot({ path: file, fullPage: true });
        written.push(path.relative(__dirname, file));
        await page.close();
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    base.close();
    fs.rmSync(r.out, { recursive: true, force: true });
  }
  written.forEach(f => console.log('wrote ' + f));
  if (problems.length) { problems.forEach(p => console.log('PROBLEM ' + p)); process.exit(1); }
  console.log(`${written.length} screenshots, no page errors`);
}
main().catch(e => { console.error(e); process.exit(1); });
