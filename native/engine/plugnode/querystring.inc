R"js(const { URLSearchParams } = require('url');
module.exports = { parse: (s) => { const o = Object.create(null); for (const [k, v] of new URLSearchParams(s)) o[k] = k in o ? [].concat(o[k], v) : v; return o; }, stringify: (o) => Object.entries(o || {}).flatMap(([k, v]) => [].concat(v).map((x) => `${encodeURIComponent(k)}=${encodeURIComponent(x ?? '')}`)).join('&'), escape: encodeURIComponent, unescape: decodeURIComponent };
)js"
