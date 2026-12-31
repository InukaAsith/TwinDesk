// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A folder's name taken out of JSON text, however often it was made JSON: on Windows each time doubles its backslashes.
'use strict';
const deep = (d) => { const l = [d]; while (l.length < 4) l.push(JSON.stringify(l[l.length - 1]).slice(1, -1)); return [...new Set(l)].reverse(); };
exports.swap = (text, from, to) => { const a = deep(from), b = deep(to); return a.reduce((t, x, k) => t.split(x).join(b[k] ?? to), text); };
