R"js(// What plugins ask of node:sqlite: a file of another program, to read (plugsql.h). Whole numbers over 2^53 lose their last digits.
const bad = (e) => Object.assign(e, { code: 'ERR_SQLITE_ERROR' }), job = (...a) => { try { return sys.job(...a); } catch (e) { throw bad(e); } };
const value = (x) => (x && typeof x === 'object' ? new Uint8Array(Buffer.from(x.$b, 'base64')) : x);
const given = (a) => JSON.stringify(a.map((v) => { if (v === null || typeof v === 'string' || Number.isFinite(v)) return v; if (typeof v === 'bigint') return Number(v); throw Object.assign(new TypeError('Provided value cannot be bound to SQLite parameter 1.'), { code: 'ERR_INVALID_ARG_TYPE' }); }));
class StatementSync {
  constructor(db, text) { this._db = db; this.sourceSQL = text; db._ask(text, '[]', 0); }
  _rows(a, n) { return this._db._ask(this.sourceSQL, given(a), n).map((r) => { const o = Object.create(null); for (const k of Object.keys(r)) o[k] = value(r[k]); return o; }); }
  all(...a) { return this._rows(a, 1e6); }
  get(...a) { return this._rows(a, 1)[0]; }
}
class DatabaseSync {
  constructor(file, o) { if (!o || o.readOnly !== true) throw new Error('Plugins only read: open it with readOnly'); this._n = job('sql.open', [String(file)]); }
  _ask(text, a, n) { if (!this._n) throw Object.assign(new Error('database is not open'), { code: 'ERR_INVALID_STATE' }); return job('sql.run', [this._n, String(text), a, n]); }
  get isOpen() { return !!this._n; }
  exec(text) { const w = /^\s*PRAGMA\s+busy_timeout\s*=\s*(\d+)\s*;?\s*$/i.exec(text); if (w) job('sql.wait', [this._n, Number(w[1])]); else this._ask(text, '[]', 1); }
  prepare(text) { return new StatementSync(this, text); }
  close() { if (!this._n) throw Object.assign(new Error('database is not open'), { code: 'ERR_INVALID_STATE' }); sys.job('sql.close', [this._n]); this._n = 0; }
}
module.exports = { DatabaseSync, StatementSync };
)js"
