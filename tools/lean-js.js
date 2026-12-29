// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A script's text without what only people read, for the package (make-apppack.js, join-scripts.js): the engine keeps
// the text of everything it runs in memory, at two bytes a letter once there's one — or ’ in it, a comment included.
// Comments go, and letters outside Latin-1 become \u escapes in strings, templates and patterns. Names, code and line
// numbers stay as written: this is no minifier. The readable files stay in the package too.
// Anything it isn't sure about: null, and the text is used as it is.
'use strict';

const WORD = /[\w$\\\u0080-\uffff]/;
const BEFORE_PATTERN = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'instanceof', 'await', 'yield']);
const HEADS = new Set(['if', 'while', 'for', 'with']); // if (…) /pattern/
const esc = (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0');

function lean(src) {
  const n = src.length;
  const out = []; // pieces, every letter as it was
  const wide = []; // the pieces that can be escaped: their places in out
  let i = 0;
  let prev = ''; // the last token: a word, a sign, or 'x' for a value
  let dot = false; // it follows a dot: a property's name
  const open = []; // '(' with what's before it, '{', '${'
  let sure = true;

  const put = (s) => { out.push(s); };
  const text = (s) => { if (/[^\x00-\xff]/.test(s)) wide.push(out.length); out.push(s); };
  // A template's letters from i up to its end or a ${
  const template = (tagged) => {
    const from = i;
    for (; i < n; i++) {
      if (src[i] === '\\') { i++; continue; }
      if (src[i] === '`') { i++; (tagged ? put : text)(src.slice(from, i)); prev = 'x'; dot = false; return; }
      if (src[i] === '$' && src[i + 1] === '{') { i += 2; (tagged ? put : text)(src.slice(from, i)); open.push(tagged ? 'T' : 't'); prev = '{'; dot = false; return; }
    }
    sure = false;
  };

  while (i < n && sure) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      const from = i;
      while (i < n && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r' || src[i] === '\n')) i++;
      put(src.slice(from, i));
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') { if (src[i] === '\u2028' || src[i] === '\u2029') return null; i++; }
      if (out.length) out[out.length - 1] = out[out.length - 1].replace(/[ \t]+$/, ''); // the blanks before it (only ever a piece of blanks: a token never ends in one)
      if (src[i - 1] === '\r') put('\r');
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) return null;
      const lines = src.slice(i, end).replace(/[^\n]+/g, '');
      if (/[\u2028\u2029]/.test(src.slice(i, end))) return null;
      put(lines || ' ');
      i = end + 2;
    } else if (c === '"' || c === "'") {
      const from = i++;
      while (i < n && src[i] !== c) { if (src[i] === '\n') return null; if (src[i] === '\\') { i++; if (src[i] === '\r' && src[i + 1] === '\n') i++; } i++; }
      if (i >= n) return null;
      text(src.slice(from, ++i));
      prev = 'x'; dot = false;
    } else if (c === '`') {
      i++;
      put('`');
      template(prev === 'x' || prev === ')' || prev === ']' || prev === '}' || (WORD.test(prev[0] || '') && (dot || !BEFORE_PATTERN.has(prev)))); // a tag before it may read its raw letters
    } else if (c === '/') {
      let pattern;
      if (prev === '}') return null; // a block's end or a value's: not worth knowing
      if (prev === ')') pattern = open.closed;
      else if (prev === 'x' || prev === ']' || prev === '++' || prev === '--') pattern = false;
      else if (WORD.test(prev[0] || '')) pattern = !dot && BEFORE_PATTERN.has(prev);
      else pattern = true;
      if (!pattern) { put('/'); i++; prev = '/'; dot = false; continue; }
      const from = i++;
      for (let set = false; ; i++) {
        if (i >= n || src[i] === '\n') return null;
        if (src[i] === '\\') i++;
        else if (src[i] === '[') set = true;
        else if (src[i] === ']') set = false;
        else if (src[i] === '/' && !set) break;
      }
      i++;
      while (i < n && /[a-z]/.test(src[i])) i++;
      text(src.slice(from, i));
      prev = 'x'; dot = false;
    } else if (WORD.test(c) || c === '#') {
      const from = i++;
      while (i < n && WORD.test(src[i])) i++;
      const w = src.slice(from, i);
      if (/[^\x00-\x7f]/.test(w) || w.includes('\\')) return null; // a name in other letters, or a blank of another kind
      put(w);
      dot = prev === '.' || prev === '?.';
      prev = /^\d/.test(w) ? 'x' : w;
    } else {
      let s = c;
      if (src.startsWith('++', i) || src.startsWith('--', i) || src.startsWith('?.', i)) s = src.slice(i, i + 2);
      if (src.startsWith('<!--', i) || src.startsWith('-->', i)) return null; // an old page's comment
      if (c === '(') open.push(!dot && HEADS.has(prev) ? '(head' : '(');
      else if (c === '{') open.push('{');
      else if (c === ')') { const o = open.pop(); if (!o || o[0] !== '(') return null; open.closed = o === '(head'; }
      else if (c === '}') {
        const o = open.pop();
        if (o === 't' || o === 'T') { put('}'); i++; template(o === 'T'); continue; }
        if (o !== '{') return null;
      } else if (!/[[\];,<>+\-*%&|^!~?:=.@]/.test(c)) return null;
      put(s);
      i += s.length;
      prev = s; dot = false;
    }
  }
  if (!sure || open.length) return null;
  const plain = out.join('');
  if (!/[^\x00-\xff]/.test(plain)) return plain;
  for (const k of wide) {
    if (/\\[\u2028\u2029]/.test(out[k])) return plain; // a line that goes on
    out[k] = out[k].replace(/\\([^\x00-\xff])|\\[\s\S]|[^\x00-\xff]/g, (m, own) => (own ? esc(own) : m[0] === '\\' ? m : esc(m)));
  }
  const narrow = out.join('');
  return /[^\x00-\xff]/.test(narrow) || narrow.length > plain.length * 1.9 ? plain : narrow; // mostly another alphabet: shorter as it is
}

module.exports = { lean };
