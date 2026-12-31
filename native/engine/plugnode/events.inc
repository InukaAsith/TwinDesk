const once = (em, name) => new Promise((ok, no) => {
  const bad = (e) => { em.removeListener(name, good); no(e); };
  const good = (...a) => { em.removeListener('error', bad); ok(a); };
  em.once(name, good);
  if (name !== 'error') em.once('error', bad);
});
function EventEmitter() { if (!this._on || !Object.hasOwn(this, '_on')) this._on = new Map(); }
const map = (em) => { if (!Object.hasOwn(em, '_on')) Object.defineProperty(em, '_on', { value: new Map(), writable: true, configurable: true }); return em._on; };
const add = (em, name, fn, first) => {
  if (typeof fn !== 'function') throw Object.assign(new TypeError('The "listener" argument must be of type function'), { code: 'ERR_INVALID_ARG_TYPE' });
  const m = map(em);
  if (m.has('newListener')) em.emit('newListener', name, fn.listener || fn);
  const l = m.get(name) || [];
  m.set(name, first ? [fn, ...l] : [...l, fn]);
  return em;
};
const only = (em, name, fn) => { const f = function f(...a) { em.removeListener(name, f); return fn.apply(em, a); }; f.listener = fn; return f; };
Object.assign(EventEmitter.prototype, {
  on(n, f) { return add(this, n, f); },
  addListener(n, f) { return add(this, n, f); },
  prependListener(n, f) { return add(this, n, f, true); },
  once(n, f) { if (typeof f !== 'function') return add(this, n, f); return this.on(n, only(this, n, f)); },
  prependOnceListener(n, f) { return this.prependListener(n, only(this, n, f)); },
  removeListener(n, f) {
    const l = map(this).get(n);
    if (!l) return this;
    let k = l.length - 1;
    while (k >= 0 && l[k] !== f && l[k].listener !== f) k--;
    if (k < 0) return this;
    const rest = l.filter((_, i) => i !== k);
    if (rest.length) this._on.set(n, rest); else this._on.delete(n);
    if (this._on.has('removeListener')) this.emit('removeListener', n, f);
    return this;
  },
  off(n, f) { return this.removeListener(n, f); },
  removeAllListeners(n) { if (n === undefined) map(this).clear(); else map(this).delete(n); return this; },
  emit(n, ...a) {
    const l = map(this).get(n);
    if (!l) {
      if (n !== 'error') return false;
      if (a[0] instanceof Error) throw a[0];
      throw Object.assign(new Error(`Unhandled error. (${a[0]})`), { code: 'ERR_UNHANDLED_ERROR', context: a[0] });
    }
    for (const f of l) f.apply(this, a);
    return true;
  },
  listenerCount(n) { return (map(this).get(n) || []).length; },
  listeners(n) { return (map(this).get(n) || []).map((f) => f.listener || f); },
  rawListeners(n) { return (map(this).get(n) || []).slice(); },
  eventNames() { return [...map(this).keys()]; },
  setMaxListeners() { return this; },
  getMaxListeners() { return 10; },
});
Object.defineProperty(EventEmitter.prototype, '_on', { value: undefined, writable: true, configurable: true });
EventEmitter.EventEmitter = EventEmitter;
EventEmitter.once = once;
EventEmitter.defaultMaxListeners = 10;
EventEmitter.setMaxListeners = () => {};
EventEmitter.listenerCount = (em, n) => em.listenerCount(n);
module.exports = EventEmitter;
