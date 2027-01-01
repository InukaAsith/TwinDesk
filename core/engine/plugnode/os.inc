R"js(const C = process._c;
const win = process.platform === 'win32';
module.exports = {
  EOL: win ? '\r\n' : '\n', devNull: win ? '\\\\.\\nul' : '/dev/null',
  constants: { signals: { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 }, priority: { PRIORITY_LOW: 19, PRIORITY_BELOW_NORMAL: 10, PRIORITY_NORMAL: 0, PRIORITY_ABOVE_NORMAL: -7, PRIORITY_HIGH: -14, PRIORITY_HIGHEST: -20 }, errno: {} },
  platform: () => process.platform, arch: () => process.arch, machine: () => (process.arch === 'x64' ? 'x86_64' : process.arch), endianness: () => 'LE',
  type: () => ({ win32: 'Windows_NT', darwin: 'Darwin', linux: 'Linux' }[process.platform]),
  release: () => C.release, version: () => C.release, hostname: () => C.host, homedir: () => (win ? process.env.USERPROFILE : process.env.HOME) || C.home,
  tmpdir: () => { const e = process.env, t = win ? e.TEMP || e.TMP || `${e.SystemRoot || e.windir}\\temp` : e.TMPDIR || e.TMP || e.TEMP || '/tmp'; return t.length > 1 && /[\\/]$/.test(t) && !/^[a-z]:\\$/i.test(t) ? t.slice(0, -1) : t; },
  totalmem: () => C.total, freemem: () => sys.job('computer', []).free, uptime: () => performance.now() / 1000, loadavg: () => [0, 0, 0],
  cpus: () => Array.from({ length: Math.max(1, C.cpus) }, () => ({ model: '', speed: 0, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } })), availableParallelism: () => Math.max(1, C.cpus),
  networkInterfaces: () => { const o = {}; for (const { name, ...x } of sys.job('networks', [])) (o[name] ||= []).push(x); return o; },
  userInfo: () => ({ username: C.user, homedir: C.home, uid: C.uid, gid: C.uid, shell: win ? null : process.env.SHELL || '/bin/sh' }),
  setPriority: (pid, n) => { if (n === undefined) n = pid; else if (pid && pid !== process.pid) return; sys.job('calm', [n]); }, getPriority: () => 0,
};
)js"
