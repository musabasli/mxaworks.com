#!/usr/bin/env node
// Builds the site and serves it on this computer, the way the host serves it: the _headers policy applied, /privacy
// answered from privacy.html, an unknown address answered with 404.html and status 404. It is the same server the tests use
// (serve() in tests/lib.js), so what you see here is what the browser tests see.
//
//   node tools/serve.js              build into dist-serve-<pid>/, serve it, print the address; Ctrl+C stops it and removes the folder
//   node tools/serve.js --root <dir> another project folder (the tests use this on fixtures)
//
// The build is made once when this starts: stop it and start it again to see a change. It checks nothing beyond what the
// build checks; the release gate is node tools/make-dist.js. The address has a port that the system picks.
'use strict';
const fs = require('fs');
const path = require('path');
const { build } = require('./build');
const { serve } = require('../tests/lib');

const PROJECT = path.join(__dirname, '..');

async function main() {
  const a = process.argv.slice(2);
  const root = path.resolve(a.includes('--root') ? a[a.indexOf('--root') + 1] : PROJECT);
  const name = `dist-serve-${process.pid}`;
  const r = build({ root, out: name });
  if (!r.ok) {
    console.error('serve: the site does not build, so nothing is served.\n');
    r.problems.forEach(p => console.error('  - ' + p));
    process.exit(1);
  }
  process.on('exit', () => { try { fs.rmSync(r.out, { recursive: true, force: true }); } catch (e) { /* the process is ending anyway */ } });
  const base = await serve({ root: r.out });
  console.log(`serve: ${r.files.length} files built into ${path.relative(root, r.out)}`);
  console.log(`serve: open ${base.url}/   (Ctrl+C stops it)`);
  const stop = () => { base.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
main().catch(e => { console.error('serve: ' + e.message); process.exit(1); });
