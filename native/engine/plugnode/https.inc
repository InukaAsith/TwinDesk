R"js(const http = require('http');
const tls = require('tls');
const Server = http.serve(tls.Server);
module.exports = { Server, Agent: class Agent extends http.Agent {}, createServer: (o, fn) => new Server(o, fn), request: http.make.request(true), get: http.make.get(true) };
module.exports.globalAgent = new module.exports.Agent({ keepAlive: true, timeout: 5000 });
)js"
