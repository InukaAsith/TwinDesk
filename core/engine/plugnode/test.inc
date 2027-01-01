R"js(// node:test, as far as a plugin's own tests go: one after another, and how it went at the end.
const assert = require('assert');
let list = [], going = false, n = 0;
const bad = [], after = [];
const one = async (name, o, fn) => {
  const skip = o.skip || o.todo;
  if (skip) { console.log(`ok ${++n} - ${name} # SKIP${typeof skip === 'string' ? ` ${skip}` : ''}`); return; }
  const ends = [];
  const t = { name, assert, signal: new AbortController().signal, diagnostic: (s) => console.log(`# ${s}`), skip: () => {}, after: (f) => ends.push(f), test: (a, b, c) => { const [x, y, z] = args(a, b, c); return one(`${name} > ${x}`, y, z); } };
  try { await fn(t); console.log(`ok ${++n} - ${name}`); } catch (e) { bad.push(name); process.exitCode = 1; console.log(`not ok ${++n} - ${name}\n${require('util').inspect(e)}`); }
  for (const f of ends.reverse()) await f();
};
const args = (a, b, c) => [typeof a === 'string' ? a : a.name, typeof b === 'object' && b ? b : {}, typeof a === 'function' ? a : typeof b === 'function' ? b : c];
const go = async () => { while (list.length) { const [x, ok] = list.shift(); await one(...x); ok(); } for (const f of after.splice(0)) await f(); console.log(`# tests ${n}\n# fail ${bad.length}`); going = false; };
const test = (a, b, c) => new Promise((ok) => { list.push([args(a, b, c), ok]); if (!going) { going = true; setImmediate(go); } });
module.exports = Object.assign(test, { test, it: test, describe: (a, b, c) => { args(a, b, c)[2](); }, after: (f) => after.push(f), before: (f) => { list.unshift([['before', {}, f], () => {}]); }, skip: (a) => test(a, { skip: true }), todo: (a) => test(a, { todo: true }) });
test.test = test;
)js"
