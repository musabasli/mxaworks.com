// The tiny template language of this site. Node's own modules only.
//
//   {{path}}                  a value, HTML-escaped. A dotted path is looked up in the nearest scope that has its first
//                             name: the current item first, then the enclosing ones, then the page.
//   {{{path}}}                a value as it is. Allowed only for the names in RAW, which the build makes itself.
//   {{#each path}} .. {{/each}}      repeats the inside for every item of a list.
//   {{#if path}} .. {{/if}}          keeps the inside when the value is true, a non-empty text or a non-empty list.
//   {{#unless path}} .. {{/unless}}  the opposite.
//   {{> name}}                the partial src/_name.html, rendered in the current scope.
//
// There are no expressions. A name that does not exist stops the build with the template and the name, so a typo
// can never ship as an empty space.
'use strict';

const RAW = new Set(['markSvg', 'ornamentSvg', 'jsonLd']);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ESC[c]);
const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

function lookup(scopes, path) {
  if (path === 'this') return scopes[0];
  const parts = path.split('.');
  for (const scope of scopes) {
    if (!own(scope, parts[0])) continue;
    let v = scope;
    for (const p of parts) { if (!own(v, p)) return undefined; v = v[p]; }
    return v;
  }
  return undefined;
}
const truthy = v => Array.isArray(v) ? v.length > 0 : !!v;

const TAG = /\{\{\{\s*([\w.]+)\s*\}\}\}|\{\{\s*([#/>]?)\s*([\w.]+)(?:\s+([\w.]+))?\s*\}\}/g;

/* text -> tree of nodes: { t:'text', s } | { t:'var', path } | { t:'raw', path } | { t:'part', name } | { t:'each'|'if'|'unless', path, kids } */
function parse(text, name) {
  const root = { t: 'root', kids: [] };
  const stack = [root];
  let last = 0, m;
  const at = i => `${name} line ${text.slice(0, i).split('\n').length}`;
  TAG.lastIndex = 0;
  while ((m = TAG.exec(text))) {
    if (m.index > last) stack[stack.length - 1].kids.push({ t: 'text', s: text.slice(last, m.index) });
    last = TAG.lastIndex;
    const top = stack[stack.length - 1];
    if (m[1]) { top.kids.push({ t: 'raw', path: m[1], at: at(m.index) }); continue; }
    const [, , sigil, word, arg] = m;
    if (sigil === '#') {
      if (!['each', 'if', 'unless'].includes(word) || !arg) throw new Error(`${at(m.index)}: unknown block {{#${word}${arg ? ' ' + arg : ''}}}`);
      const node = { t: word, path: arg, kids: [], at: at(m.index) };
      top.kids.push(node); stack.push(node);
    } else if (sigil === '/') {
      if (stack.length === 1 || top.t !== word) throw new Error(`${at(m.index)}: {{/${word}}} closes nothing (open: ${top.t === 'root' ? 'none' : top.t})`);
      stack.pop();
    } else if (sigil === '>') {
      top.kids.push({ t: 'part', name: word, at: at(m.index) });
    } else {
      if (arg) throw new Error(`${at(m.index)}: {{${word} ${arg}}} is not a tag of this language`);
      top.kids.push({ t: 'var', path: word, at: at(m.index) });
    }
  }
  if (last < text.length) stack[stack.length - 1].kids.push({ t: 'text', s: text.slice(last) });
  if (stack.length > 1) throw new Error(`${name}: {{#${stack[stack.length - 1].t} ${stack[stack.length - 1].path}}} from ${stack[stack.length - 1].at} is never closed`);
  if (/\{\{|\}\}/.test(text.replace(TAG, ''))) throw new Error(`${name}: stray {{ or }} that is not a tag`);
  return root;
}

function renderNodes(kids, scopes, partials, depth) {
  let out = '';
  for (const n of kids) {
    if (n.t === 'text') { out += n.s; continue; }
    if (n.t === 'part') {
      if (!own(partials, n.name)) throw new Error(`${n.at}: no partial _${n.name}.html`);
      if (depth > 8) throw new Error(`${n.at}: partials nested too deep (a partial that includes itself?)`);
      out += renderNodes(partials[n.name].kids, scopes, partials, depth + 1); continue;
    }
    const v = lookup(scopes, n.path);
    if (n.t === 'var' || n.t === 'raw') {
      if (v === undefined || v === null) throw new Error(`${n.at}: nothing is called ${n.path} here`);
      if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`${n.at}: ${n.path} is not a text or a number`);
      if (n.t === 'raw') {
        if (!RAW.has(n.path.split('.').pop())) throw new Error(`${n.at}: {{{${n.path}}}} is not allowed; only ${[...RAW].join(', ')} may be written unescaped`);
        out += String(v);
      } else out += escapeHtml(v);
      continue;
    }
    if (v === undefined) throw new Error(`${n.at}: nothing is called ${n.path} here`);
    if (n.t === 'each') {
      if (!Array.isArray(v)) throw new Error(`${n.at}: ${n.path} is not a list`);
      for (const item of v) out += renderNodes(n.kids, [item, ...scopes], partials, depth);
    } else if ((n.t === 'if') === truthy(v)) out += renderNodes(n.kids, scopes, partials, depth);
  }
  return out;
}

/* render(text, data, { name, partials: { name: text } }) -> text */
function render(text, data, opts = {}) {
  const name = opts.name || 'template';
  const partials = {};
  for (const [k, t] of Object.entries(opts.partials || {})) partials[k] = parse(t, `_${k}.html`);
  return renderNodes(parse(text, name).kids, [data], partials, 0);
}

module.exports = { render, escapeHtml, RAW };
