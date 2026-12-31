R"js(const { same, inspect } = require('util');
class AssertionError extends Error { constructor(o) { super(o.message || `${inspect(o.actual)} ${o.operator} ${inspect(o.expected)}`); this.name = 'AssertionError'; this.code = 'ERR_ASSERTION'; this.generatedMessage = !o.message; this.actual = o.actual; this.expected = o.expected; this.operator = o.operator; } }
const say = (m, actual, expected, operator, d) => { if (m instanceof Error) throw m; throw new AssertionError({ message: m || d, actual, expected, operator }); };
const show = (t, a, b) => `${t}\n+ actual: ${inspect(a, { depth: 9 })}\n- expected: ${inspect(b, { depth: 9 })}`;
const ok = (v, m) => { if (!v) say(m, v, true, '==', 'The expression evaluated to a falsy value'); };
const fits = (e, w, m) => {
  if (w === undefined || typeof w === 'string') return;
  if (w instanceof RegExp) { if (!w.test(String(e))) say(m, e, w, 'match', show(`The input did not match the regular expression ${w}`, String(e), w)); return; }
  if (typeof w === 'function') { if (w.prototype !== undefined && e instanceof w) return; if (Error.isPrototypeOf(w) || w === Error) throw e; if (w.call({}, e) !== true) say(m, e, w, 'throws', 'The validation function is expected to return "true"'); return; }
  for (const k of Object.keys(w)) if (!(w[k] instanceof RegExp && typeof e[k] === 'string' ? w[k].test(e[k]) : same(e[k], w[k]))) say(m, e, w, 'throws', show(`Expected values to be strictly equal: ${k}`, e[k], w[k]));
};
const A = Object.assign((v, m) => ok(v, m), {
  ok, AssertionError,
  equal: (a, b, m) => { if (!(a == b || (Number.isNaN(a) && Number.isNaN(b)))) say(m, a, b, '=='); }, notEqual: (a, b, m) => { if (a == b) say(m, a, b, '!='); },
  strictEqual: (a, b, m) => { if (!Object.is(a, b)) say(m, a, b, 'strictEqual', show('Expected values to be strictly equal:', a, b)); }, notStrictEqual: (a, b, m) => { if (Object.is(a, b)) say(m, a, b, 'notStrictEqual'); },
  deepEqual: (a, b, m) => { if (!same(a, b, false)) say(m, a, b, 'deepEqual', show('Expected values to be loosely deep-equal:', a, b)); }, deepStrictEqual: (a, b, m) => { if (!same(a, b)) say(m, a, b, 'deepStrictEqual', show('Expected values to be strictly deep-equal:', a, b)); },
  notDeepEqual: (a, b, m) => { if (same(a, b, false)) say(m, a, b, 'notDeepEqual'); }, notDeepStrictEqual: (a, b, m) => { if (same(a, b)) say(m, a, b, 'notDeepStrictEqual', show('Expected "actual" not to be strictly deep-equal to:', a, b)); },
  match: (s, r, m) => { if (!r.test(s)) say(m, s, r, 'match', show('The input did not match the regular expression', s, r)); }, doesNotMatch: (s, r, m) => { if (r.test(s)) say(m, s, r, 'doesNotMatch', show('The input was expected to not match the regular expression', s, r)); },
  throws: (f, w, m) => { let e, bad = false; try { f(); } catch (x) { bad = true; e = x; } if (!bad) say(typeof w === 'string' ? w : m, undefined, w, 'throws', 'Missing expected exception.'); fits(e, w, m); }, doesNotThrow: (f) => { f(); },
  rejects: async (p, w, m) => { let e, bad = false; try { await (typeof p === 'function' ? p() : p); } catch (x) { bad = true; e = x; } if (!bad) say(typeof w === 'string' ? w : m, undefined, w, 'rejects', 'Missing expected rejection.'); fits(e, w, m); }, doesNotReject: async (p) => { await (typeof p === 'function' ? p() : p); },
  fail: (m) => say(m, undefined, undefined, 'fail', 'Failed'), ifError: (e) => { if (e !== null && e !== undefined) throw e; },
});
A.strict = Object.assign((v, m) => ok(v, m), A, { equal: A.strictEqual, notEqual: A.notStrictEqual, deepEqual: A.deepStrictEqual, notDeepEqual: A.notDeepStrictEqual });
A.strict.strict = A.strict;
module.exports = A;
)js"
