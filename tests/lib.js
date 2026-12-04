/* Tiny test helper for this site. No dependency beyond Playwright (browser tests only).

   A test file is a plain node script: NAME.test.js in this folder (no browser) or e2e/NAME.e2e.js (real Chromium).
   `node run.js` (npm test) finds and runs both kinds. A file fails when any test throws.

     const { test, run, assert, built, serve, pw } = require('./lib');     // from e2e/: require('../lib')
     test('every work is a link', async () => {
       const base = await serve();                 // a fresh build, served the way the host serves it
       ...
       base.close();
     });
     run();

   Exports
     test(name, fn), run()      register and run tests; run() ends the process with 0 or 1
     assert                     node's assert
     sleep(ms), until(fn, ms)   waiting
     ROOT                       the project folder
     built()                    path of a fresh build of the site in dist-test-<process id>/ (built once per process and
                                removed when the process ends, so two test runs at the same time do not collide;
                                throws with the build's own list of problems when the content or templates are wrong)
     read(name)                 text of a file of that build, for example read('index.html')
     serve(opts)                Promise of { url, close() }: a local server for a built folder that behaves like the host:
                                _headers applied, /privacy answered from privacy.html, an unknown path answered with
                                404.html and status 404, _headers never served. opts.root (default: built()),
                                opts.port (default: any free port).
     pw()                       require('playwright'), loaded only when asked for
     parseHeaders(file)         the rules of a _headers file */
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tests = [];
function test(name, fn) { tests.push([name, fn]); }

async function run() {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log('  ok    ' + name); }
    catch (e) {
      failed++;
      const msg = String((e && (e.stack || e.message)) || e).split('\n').slice(0, 8).join('\n        ');
      console.log('  FAIL  ' + name + '\n        ' + msg);
    }
  }
  console.log(`  ${tests.length - failed} of ${tests.length} passed`);
  process.exit(failed ? 1 : 0);
}

async function until(fn, ms = 4000, step = 20) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  throw new Error('until(): condition not met within ' + ms + ' ms');
}

function pw() { return require('playwright'); }

let builtAt = null;
function built() {
  if (builtAt) return builtAt;
  const { build } = require('../tools/build');
  const r = build({ root: ROOT, out: 'dist-test-' + process.pid });
  if (!r.ok) throw new Error('the site does not build:\n  ' + r.problems.join('\n  '));
  builtAt = r.out;
  process.on('exit', () => { try { fs.rmSync(builtAt, { recursive: true, force: true }); } catch (e) { /* the process is ending anyway */ } });
  return builtAt;
}
const read = name => fs.readFileSync(path.join(built(), name), 'utf8');

/* Read a _headers file into rules: [{ pattern, headers: [{ name, value } | { name, detach }] }] */
function parseHeaders(file) {
  const rules = []; let cur = null;
  if (!fs.existsSync(file)) return rules;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^\s/.test(raw)) {
      if (!cur) continue;
      if (line.startsWith('!')) { cur.headers.push({ name: line.slice(1).trim().toLowerCase(), detach: true }); continue; }
      const i = line.indexOf(':');
      if (i > 0) cur.headers.push({ name: line.slice(0, i).trim().toLowerCase(), value: line.slice(i + 1).trim() });
    } else { cur = { pattern: line, headers: [] }; rules.push(cur); }
  }
  return rules;
}
function patternRx(p) {
  if (/^https?:\/\//.test(p) || p.includes(':')) return null;   // host rules and placeholders only matter on the real host
  return new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
}
function headersFor(rules, pathname) {
  const out = new Map();
  for (const r of rules) {
    const rx = patternRx(r.pattern);
    if (!rx || !rx.test(pathname)) continue;
    for (const h of r.headers) { if (h.detach) out.delete(h.name); else out.set(h.name, out.has(h.name) ? out.get(h.name) + ', ' + h.value : h.value); }
  }
  return out;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
function serve(opts = {}) {
  const root = path.normalize(opts.root || built());
  const rules = parseHeaders(path.join(root, '_headers'));
  const isFile = f => f.startsWith(root) && fs.existsSync(f) && fs.statSync(f).isFile();
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
      const pathname = p;
      let f = path.normalize(path.join(root, p));
      let status = 200;
      const hidden = ['/_headers', '/_redirects'].includes(pathname);
      if (hidden || !isFile(f)) {
        const alt = path.normalize(path.join(root, pathname + '.html'));
        if (!hidden && !path.extname(pathname) && isFile(alt)) f = alt;
        else { f = isFile(path.join(root, '404.html')) ? path.join(root, '404.html') : null; status = 404; }
      }
      if (!f) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
      const extra = {};
      for (const [k, v] of headersFor(rules, pathname)) extra[k] = v;
      res.writeHead(status, Object.assign({ 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'content-length': fs.statSync(f).size }, extra));
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(opts.port || 0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + srv.address().port, root, close: () => srv.close() }));
  });
}

module.exports = { test, run, assert, sleep, until, ROOT, built, read, serve, pw, parseHeaders, headersFor };
