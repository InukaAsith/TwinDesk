R"js(const EE = require('events');
const me = process._worker;
class Worker extends EE {
  constructor(file, o = {}) {
    super();
    if (file instanceof URL) file = require('url').fileURLToPath(file);
    this.threadId = Worker.next++;
    this.id = sys.worker(file, { data: o.workerData, env: o.env && typeof o.env === 'object' ? { ...o.env } : null, argv: o.argv || [] }, (what, v) => {
      if (what === 'online') this.emit('online');
      else if (what === 'message') this.emit('message', v);
      else if (what === 'error') this.emit('error', new Error(v));
      else { this.id = 0; this.emit('exit', v); }
    });
  }
  postMessage(v) { if (this.id) sys.of(this.id, 'say', v); }
  terminate() { return new Promise((ok) => { if (!this.id) { ok(0); return; } const id = this.id; this.id = 0; sys.of(id, 'drop'); process.nextTick(() => { this.emit('exit', 1); ok(1); }); }); }
  ref() { sys.of(this.id, 'ref', true); }
  unref() { sys.of(this.id, 'ref', false); }
}
Worker.next = 1;
module.exports = { Worker, isMainThread: !me, threadId: me ? 1 : 0, parentPort: me ? me.port : null, workerData: me ? me.data : null, resourceLimits: {}, SHARE_ENV: Symbol('SHARE_ENV') };
)js"
