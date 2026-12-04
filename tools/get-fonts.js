#!/usr/bin/env node
// Puts the site's fonts into public/fonts, so no visitor's browser asks another site for a font.
//
//   node tools/get-fonts.js            download, check and write (it downloads files, so run it on purpose)
//   node tools/get-fonts.js --check    change nothing, no network: say whether public/fonts is complete and valid
//   node tools/get-fonts.js --force    download again even when public/fonts already holds valid files
//
// Twelve files come from the Fontsource packages on jsDelivr, pinned to one version, each checked against its exact size,
// its woff2 signature and the length written inside the file.
// All six families are under the SIL Open Font License 1.1; the licence texts go into public/fonts/OFL.txt.
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const FONTS = path.join(ROOT, 'public', 'fonts');
const VERSION = '5.3.0';
const FILES = [
  { out: 'libre-franklin-latin.woff2', pkg: '@fontsource-variable/libre-franklin', file: 'libre-franklin-latin-wght-normal.woff2', size: 29292 },
  { out: 'libre-franklin-latin-ext.woff2', pkg: '@fontsource-variable/libre-franklin', file: 'libre-franklin-latin-ext-wght-normal.woff2', size: 25692 },
  { out: 'courier-prime-latin.woff2', pkg: '@fontsource/courier-prime', file: 'courier-prime-latin-400-normal.woff2', size: 18640 },
  { out: 'courier-prime-latin-ext.woff2', pkg: '@fontsource/courier-prime', file: 'courier-prime-latin-ext-400-normal.woff2', size: 12736 },
  { out: 'pixelify-sans-latin.woff2', pkg: '@fontsource-variable/pixelify-sans', file: 'pixelify-sans-latin-wght-normal.woff2', size: 12016 },
  { out: 'pixelify-sans-latin-ext.woff2', pkg: '@fontsource-variable/pixelify-sans', file: 'pixelify-sans-latin-ext-wght-normal.woff2', size: 8208 },
  { out: 'lilita-one-latin.woff2', pkg: '@fontsource/lilita-one', file: 'lilita-one-latin-400-normal.woff2', size: 10672 },
  { out: 'lilita-one-latin-ext.woff2', pkg: '@fontsource/lilita-one', file: 'lilita-one-latin-ext-400-normal.woff2', size: 1384 },
  { out: 'alfa-slab-one-latin.woff2', pkg: '@fontsource/alfa-slab-one', file: 'alfa-slab-one-latin-400-normal.woff2', size: 19052 },
  { out: 'alfa-slab-one-latin-ext.woff2', pkg: '@fontsource/alfa-slab-one', file: 'alfa-slab-one-latin-ext-400-normal.woff2', size: 19492 },
  { out: 'grandstander-latin.woff2', pkg: '@fontsource-variable/grandstander', file: 'grandstander-latin-wght-normal.woff2', size: 42376 },
  { out: 'grandstander-latin-ext.woff2', pkg: '@fontsource-variable/grandstander', file: 'grandstander-latin-ext-wght-normal.woff2', size: 33964 },
];
const FAMILIES = [['Libre Franklin', '@fontsource-variable/libre-franklin'], ['Courier Prime', '@fontsource/courier-prime'], ['Pixelify Sans', '@fontsource-variable/pixelify-sans'], ['Lilita One', '@fontsource/lilita-one'], ['Alfa Slab One', '@fontsource/alfa-slab-one'], ['Grandstander', '@fontsource-variable/grandstander']];
const base = pkg => `https://cdn.jsdelivr.net/npm/${pkg}@${VERSION}`;

const args = process.argv.slice(2);
const has = f => args.includes(f);

function get(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'font-fetch' }, timeout: 30000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) { res.resume(); resolve(get(new URL(res.headers.location, url).href, redirects - 1)); return; }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`${url}: HTTP ${res.statusCode}`)); return; }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error(`${url}: timed out`)));
    req.on('error', reject);
  });
}

/* what is wrong with these bytes as one of our font files (empty text when nothing is) */
function problemWith(buf, f) {
  if (buf.length < 44 || buf.slice(0, 4).toString('latin1') !== 'wOF2') return 'not a woff2 file (signature)';
  if (buf.readUInt32BE(8) !== buf.length) return `woff2 length field ${buf.readUInt32BE(8)} does not match the ${buf.length} bytes`;
  if (buf.length !== f.size) return `size ${buf.length} bytes, expected ${f.size}`;
  return '';
}
function checkDir() {
  const bad = [];
  for (const f of FILES) {
    const p = path.join(FONTS, f.out);
    if (!fs.existsSync(p)) { bad.push(`${f.out}: missing`); continue; }
    const why = problemWith(fs.readFileSync(p), f);
    if (why) bad.push(`${f.out}: ${why}`);
  }
  if (!fs.existsSync(path.join(FONTS, 'OFL.txt'))) bad.push('OFL.txt: missing');
  return bad;
}

async function main() {
  if (has('--check')) {
    const bad = checkDir();
    if (bad.length) { console.log('public/fonts is not ready:\n  ' + bad.join('\n  ') + '\nRun: node tools/get-fonts.js'); process.exit(1); }
    console.log(`public/fonts holds all ${FILES.length} font files and the licence, and they pass the checks`);
    return;
  }
  if (!has('--force') && checkDir().length === 0) return console.log('public/fonts already holds valid files; nothing to do (use --force to fetch again)');

  const got = [];
  const total = FILES.reduce((n, f) => n + f.size, 0);
  console.log(`Downloading ${FILES.length} font files (${total} bytes) and ${FAMILIES.length} licence texts from cdn.jsdelivr.net, version ${VERSION}`);
  for (const f of FILES) {
    const url = `${base(f.pkg)}/files/${f.file}`;
    const buf = await get(url);
    const why = problemWith(buf, f);
    if (why) throw new Error(`${f.out} (${url}): ${why}. Nothing was written.`);
    got.push([f, buf]);
    console.log(`  ok ${f.out} ${buf.length} bytes`);
  }
  let ofl = 'The fonts in this folder are distributed under the SIL Open Font License, Version 1.1.\nEach family keeps its own copyright notice, given below.\n\n';
  for (const [name, pkg] of FAMILIES) {
    const text = (await get(`${base(pkg)}/LICENSE`)).toString('utf8');
    if (!/SIL OPEN FONT LICENSE/i.test(text)) throw new Error(`the LICENSE of ${pkg} does not look like the SIL Open Font License. Nothing was written.`);
    ofl += `==================== ${name} ====================\n${text.trim()}\n\n`;
    console.log(`  ok licence for ${name}`);
  }

  fs.mkdirSync(FONTS, { recursive: true });
  for (const [f, buf] of got) { fs.writeFileSync(path.join(FONTS, f.out + '.tmp'), buf); fs.renameSync(path.join(FONTS, f.out + '.tmp'), path.join(FONTS, f.out)); }
  fs.writeFileSync(path.join(FONTS, 'OFL.txt'), ofl.replace(/\r\n/g, '\n').trimEnd() + '\n');
  console.log(`\npublic/fonts now holds ${got.length} font files and OFL.txt.`);
}

module.exports = { FILES, VERSION, FAMILIES };
if (require.main === module) main().catch(e => { console.error('get-fonts: ' + e.message); process.exit(1); });
