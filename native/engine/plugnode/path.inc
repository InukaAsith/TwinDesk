R"js(const isText = (p, n = 'path') => { if (typeof p !== 'string') throw Object.assign(new TypeError(`The "${n}" argument must be of type string. Received ${p === null ? 'null' : typeof p}`), { code: 'ERR_INVALID_ARG_TYPE' }); };
function make(win) {
  const sep = win ? '\\' : '/';
  const cut = win ? /[\\/]/ : /\//, is = (c) => c === '/' || (win && c === '\\');
  // → [what's before the folders ("C:", "\\\\host\\share"), whether it starts at the top, the rest]
  const root = (p) => {
    if (!win) return ['', is(p[0]), p];
    let m = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(p);
    if (m) return [`\\\\${m[1]}\\${m[2]}`, true, p.slice(m[0].length)];
    m = /^[a-zA-Z]:/.exec(p);
    if (m) return [m[0], is(p[2]), p.slice(2)];
    return ['', is(p[0]), p];
  };
  const tidy = (rest, top) => {
    const o = [];
    for (const x of rest.split(cut)) {
      if (!x || x === '.') continue;
      if (x === '..') { if (o.length && o[o.length - 1] !== '..') o.pop(); else if (!top) o.push(x); } else o.push(x);
    }
    return o.join(sep);
  };
  const p = {
    sep, delimiter: win ? ';' : ':',
    isAbsolute(x) { isText(x); return win ? is(x[0]) || /^[a-zA-Z]:[\\/]/.test(x) : x[0] === '/'; },
    normalize(x) {
      isText(x);
      if (!x) return '.';
      const [dev, top, rest] = root(x), end = is(x[x.length - 1]);
      let o = tidy(rest, top);
      if (!o && !top) o = '.';
      if (o && end) o += sep;
      return dev + (top ? sep : '') + o;
    },
    join(...a) {
      let o = '';
      for (const x of a) { isText(x); if (x) o = o ? `${o}/${x}` : x; }
      if (!o) return '.';
      if (win && /^[\\/]{2}/.test(o) && !/^[\\/]{2}[^\\/]/.test(a.find((x) => x) || '')) o = o.replace(/^[\\/]+/, '\\');
      return p.normalize(o);
    },
    resolve(...a) {
      let dev = '', top = false, rest = '';
      for (let k = a.length - 1; k >= -1 && !(top && (!win || dev)); k--) {
        const x = k >= 0 ? a[k] : process.cwd();
        isText(x);
        if (!x) continue;
        const [d, t, r] = root(x);
        if (d && dev && d.toLowerCase() !== dev.toLowerCase()) continue;
        if (!dev) dev = d;
        if (!top) { rest = `${r}/${rest}`; top = t; }
      }
      const o = tidy(rest, top);
      return dev + (top ? sep : '') + o || '.';
    },
    dirname(x) {
      isText(x);
      if (!x) return '.';
      const [dev, top, rest] = root(x);
      let k = rest.length - 1;
      while (k > 0 && is(rest[k])) k--;
      while (k >= 0 && !is(rest[k])) k--;
      if (k < 0) return dev || (top ? sep : '.');
      while (k > 0 && is(rest[k - 1])) k--;
      const o = rest.slice(0, k);
      return o ? dev + o : dev + rest.slice(0, 1);
    },
    basename(x, ext) {
      isText(x);
      const rest = win ? x.replace(/^[a-zA-Z]:/, '') : x;
      let e = rest.length;
      while (e > 0 && is(rest[e - 1])) e--;
      let k = e;
      while (k > 0 && !is(rest[k - 1])) k--;
      const o = rest.slice(k, e);
      return ext !== undefined && o !== ext && o.endsWith(ext) ? o.slice(0, o.length - ext.length) : o;
    },
    extname(x) { const b = p.basename(x), k = b.lastIndexOf('.'); return k <= 0 || b === '..' ? '' : b.slice(k); },
    relative(a, b) {
      isText(a, 'from'); isText(b, 'to');
      a = p.resolve(a); b = p.resolve(b);
      const same = (x, y) => (win ? x.toLowerCase() === y.toLowerCase() : x === y);
      if (same(a, b)) return '';
      const [da, , ra] = root(a), [db, , rb] = root(b);
      if (!same(da, db)) return b;
      const x = ra.split(cut).filter(Boolean), y = rb.split(cut).filter(Boolean);
      let k = 0;
      while (k < x.length && k < y.length && same(x[k], y[k])) k++;
      return [...x.slice(k).map(() => '..'), ...y.slice(k)].join(sep);
    },
    parse(x) {
      isText(x);
      const [dev, top] = root(x), r = dev + (top ? x[dev.length] || sep : ''), base = p.basename(x), ext = p.extname(x);
      let dir = x ? p.dirname(x) : '';
      if (dir === '.' && !/^\.[\\/]/.test(x)) dir = '';
      return { root: r, dir, base: r === x ? '' : base, ext, name: ext ? base.slice(0, -ext.length) : base };
    },
    format(o) { const base = o.base || `${o.name || ''}${o.ext ? (o.ext[0] === '.' ? '' : '.') + o.ext : ''}`, d = o.dir || o.root; return !d ? base : d === o.root ? d + base : d + sep + base; },
    toNamespacedPath: (x) => x,
  };
  return p;
}
const posix = make(false), win32 = make(true);
posix.posix = win32.posix = posix; posix.win32 = win32.win32 = win32;
module.exports = process.platform === 'win32' ? win32 : posix;
)js"
