/* Test runner: `node run.js` runs every *.test.js here (plain Node, no browser), then every
   e2e/*.e2e.js (real Chromium through Playwright).

     node run.js            everything
     node run.js --unit     the tests without a browser only
     node run.js --e2e      the browser tests only
     node run.js page       only files whose name contains "page"
     node run.js --list     show which files would run

   A file counts as failed when its process exits with anything but 0 or runs longer
   than 5 minutes. Exit code 1 when any file fails.
   Tests that need the real site build it into a scratch folder named dist-something (lib.js
   does it in dist-test-<process id>/); tests of the tools run on small projects of their own in
   tests/.tmp-fx-NAME/. Both kinds of folder are removed again, and git ignores them. */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const args = process.argv.slice(2);
const flags = args.filter(a => a.startsWith('--'));
const filter = args.find(a => !a.startsWith('--')) || '';
const wantUnit = !flags.includes('--e2e');
const wantE2e = !flags.includes('--unit');

const ls = (dir, rx) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => rx.test(f) && f.includes(filter)).sort().map(f => path.join(dir, f)) : [];
const files = [
  ...(wantUnit ? ls(__dirname, /\.test\.js$/) : []),
  ...(wantE2e ? ls(path.join(__dirname, 'e2e'), /\.e2e\.js$/) : []),
];
if (!files.length) { console.log('no test files matched'); process.exit(1); }
if (flags.includes('--list')) { files.forEach(f => console.log(path.relative(__dirname, f))); process.exit(0); }

const failed = [];
const t0 = Date.now();
for (const f of files) {
  console.log('\n' + path.relative(__dirname, f));
  const t1 = Date.now();
  const r = spawnSync(process.execPath, [f], { cwd: __dirname, stdio: 'inherit', env: process.env, timeout: 300000 });
  console.log(`  (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
  if (r.status !== 0) failed.push(path.relative(__dirname, f));
}
console.log(`\n${files.length - failed.length} of ${files.length} files passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (failed.length) { console.log('FAILED: ' + failed.join(', ')); process.exit(1); }
