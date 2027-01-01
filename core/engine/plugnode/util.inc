R"js(const isPlain = (v) => v && typeof v === 'object';
const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k));
const quote = (s) => { const q = !s.includes("'") ? "'" : !s.includes('"') ? '"' : !s.includes('`') ? '`' : "'"; return q + s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t').replace(q === "'" && s.includes("'") ? /'/g : /(?!)/g, "\\'") + q; };
function inspect(v, o = {}, depth = 0, seen = []) {
  if (typeof o !== 'object' || !o) o = {};
  const most = o.depth === undefined ? 2 : o.depth === null ? Infinity : o.depth;
  if (typeof v === 'string') return quote(v);
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'symbol') return v.toString();
  if (Object.is(v, -0)) return '-0';
  if (typeof v === 'function') return /^class\b/.test(Function.prototype.toString.call(v)) ? `[class ${v.name || '(anonymous)'}]` : v.name ? `[Function: ${v.name}]` : '[Function (anonymous)]';
  if (!isPlain(v)) return String(v);
  if (seen.includes(v)) return '[Circular *1]';
  if (typeof v[inspect.custom] === 'function') { const r = v[inspect.custom](most - depth, o, inspect); return typeof r === 'string' ? r : inspect(r, o, depth, seen); }
  if (v instanceof Error) return (v.stack ? (String(v.stack).startsWith(String(v)) ? v.stack : `${v}\n${v.stack}`) : `[${v}]`).trimEnd();
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'Invalid Date' : v.toISOString();
  if (v instanceof RegExp) return String(v);
  if (v instanceof Promise) return 'Promise { <pending> }';
  const name = v.constructor && v.constructor.name;
  if (depth > most) return Array.isArray(v) ? '[Array]' : `[${name || 'Object'}]`;
  const go = (x) => inspect(x, o, depth + 1, [...seen, v]);
  if (require('buffer').Buffer.isBuffer(v)) return `<Buffer${Array.from(v.subarray(0, 50), (x) => ` ${x.toString(16).padStart(2, '0')}`).join('')}${v.length > 50 ? ` ... ${v.length - 50} more byte${v.length > 51 ? 's' : ''}` : ''}>`;
  let list, open = '{', shut = '}', head = name && name !== 'Object' ? `${name} ` : name ? '' : '[Object: null prototype] ';
  if (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) {
    open = '['; shut = ']'; head = Array.isArray(v) ? '' : `${name}(${v.length}) `;
    list = [];
    for (let k = 0, none = 0; k < v.length && list.length < 100; k++) { if (k in v) { list.push(go(v[k])); continue; } none++; if (k + 1 === v.length || k + 1 in v) { list.push(`<${none} empty item${none > 1 ? 's' : ''}>`); none = 0; } }
    if (v.length > 100) list.push(`... ${v.length - 100} more item${v.length > 101 ? 's' : ''}`);
    if (Array.isArray(v)) for (const k of Object.keys(v)) if (!/^\d+$/.test(k)) list.push(`${key(k)}: ${go(v[k])}`);
  } else if (v instanceof Map) { head = `Map(${v.size}) `; list = [...v].map(([a, b]) => `${go(a)} => ${go(b)}`); } else if (v instanceof Set) { head = `Set(${v.size}) `; list = [...v].map(go); } else {
    list = Object.keys(v).map((k) => { const d = Object.getOwnPropertyDescriptor(v, k); return `${key(k)}: ${d.get ? (d.set ? '[Getter/Setter]' : '[Getter]') : go(v[k])}`; });
    for (const s of Object.getOwnPropertySymbols(v)) if (Object.prototype.propertyIsEnumerable.call(v, s)) list.push(`[${s.toString()}]: ${go(v[s])}`);
  }
  if (!list.length) return head + open + shut;
  const one = `${head}${open} ${list.join(', ')} ${shut}`;
  if (one.length <= 72 + depth * 2 && !one.includes('\n') && !(open === '[' && list.length > 6 && one.length > 72)) return one;
  const pad = '  '.repeat(depth + 1);
  return `${head}${open}\n${list.map((x) => pad + x).join(',\n')}\n${'  '.repeat(depth)}${shut}`;
}
inspect.custom = Symbol.for('nodejs.util.inspect.custom');
function format(f, ...a) {
  if (typeof f !== 'string') return [f, ...a].map((x) => (typeof x === 'string' ? x : inspect(x))).join(' ');
  let k = 0;
  const o = f.replace(/%[sdifjoOc%]/g, (m) => {
    if (m === '%%') return '%';
    if (k >= a.length) return m;
    const v = a[k++];
    if (m === '%s') return typeof v === 'string' ? v : isPlain(v) && !(v instanceof Error) ? inspect(v, { depth: 0 }) : String(v);
    if (m === '%d') return String(Number(v));
    if (m === '%i') return String(parseInt(v, 10));
    if (m === '%f') return String(parseFloat(v));
    if (m === '%j') return JSON.stringify(v);
    return m === '%c' ? '' : inspect(v);
  });
  return [o, ...a.slice(k).map((x) => (typeof x === 'string' ? x : inspect(x)))].join(' ');
}
const promisify = (fn) => {
  if (fn[promisify.custom]) return fn[promisify.custom];
  return function promised(...a) { return new Promise((ok, no) => fn.call(this, ...a, (e, v) => (e ? no(e) : ok(v)))); };
};
promisify.custom = Symbol.for('nodejs.util.promisify.custom');
function same(a, b, strict = true, seen = new Map()) {
  if (strict ? Object.is(a, b) : a == b || (Number.isNaN(a) && Number.isNaN(b))) return true;
  if (!isPlain(a) || !isPlain(b)) return false;
  if (strict && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  const go = (x, y) => same(x, y, strict, seen);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Date) return b instanceof Date && a.getTime() === b.getTime();
  if (a instanceof RegExp) return String(a) === String(b);
  if (a instanceof Error && (a.message !== b.message || a.name !== b.name)) return false;
  if (ArrayBuffer.isView(a)) { const { plain, Buffer } = require('buffer'); return ArrayBuffer.isView(b) && Buffer.compare(plain(a), plain(b)) === 0; }
  if (a instanceof Map) return b instanceof Map && a.size === b.size && [...a].every(([k, v]) => (b.has(k) ? go(v, b.get(k)) : isPlain(k) && [...b].some(([k2, v2]) => go(k, k2) && go(v, v2))));
  if (a instanceof Set) return b instanceof Set && a.size === b.size && [...a].every((v) => b.has(v) || (isPlain(v) && [...b].some((x) => go(v, x))));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && go(a[k], b[k]));
}
const types = {
  isDate: (v) => v instanceof Date, isRegExp: (v) => v instanceof RegExp, isPromise: (v) => v instanceof Promise, isMap: (v) => v instanceof Map, isSet: (v) => v instanceof Set, isNativeError: (v) => v instanceof Error,
  isTypedArray: (v) => ArrayBuffer.isView(v) && !(v instanceof DataView), isUint8Array: (v) => v instanceof Uint8Array, isArrayBuffer: (v) => v instanceof ArrayBuffer, isAnyArrayBuffer: (v) => v instanceof ArrayBuffer, isArrayBufferView: (v) => ArrayBuffer.isView(v),
};
module.exports = {
  inspect, format, promisify, isDeepStrictEqual: (a, b) => same(a, b), same, types,
  inherits: (a, b) => { a.super_ = b; Object.setPrototypeOf(a.prototype, b.prototype); },
  callbackify: (fn) => (...a) => { const cb = a.pop(); fn(...a).then((v) => process.nextTick(cb, null, v), (e) => process.nextTick(cb, e)); },
  deprecate: (fn) => fn, debuglog: () => () => {}, stripVTControlCharacters: (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''),
  toUSVString: (s) => s.toWellFormed(), isArray: Array.isArray,
  get TextEncoder() { return globalThis.TextEncoder; }, get TextDecoder() { return globalThis.TextDecoder; },
};
)js"
