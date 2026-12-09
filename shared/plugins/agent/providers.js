// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent plugin's providers (docs/agent-plugin.md): each runs one turn of an agent with TwinDesk's MCP
// server (tools/twindesk-mcp) as its only tools, and tells what happens as the same small events:
//   {kind: 'text', text}                      what the agent says
//   {kind: 'tool', id, tool, input}           a call of one of TwinDesk's tools
//   {kind: 'tool_done', id, ok, text}         its answer (text only; pictures go to the agent, not here)
//   {kind: 'session', id}                     the conversation, to go on from it next time
// and resolves with {session, text, ok, turns?, cost_usd?, usage?}.
//
// The SDKs aren't in TwinDesk's download: Install puts them in the plugin's own folder with npm, at the
// versions written here, and they're loaded from there (ES modules, so through import()).
// Node.js is needed only for npm: install() finds it, or gets it (findNpm, downloadNode).
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const SERVER = 'twindesk'; // the MCP server's name, for each agent: Claude's tools are mcp__twindesk__<tool>

const PROVIDERS = {
  claude: {
    name: 'Claude',
    pkg: '@anthropic-ai/claude-agent-sdk',
    version: '0.3.337', // brings its own Claude Code for this computer (an optional dependency per system)
    run: runClaude,
  },
  codex: {
    name: 'Codex',
    pkg: '@openai/codex-sdk',
    version: '0.174.0', // brings the codex binary (@openai/codex)
    run: runCodex,
  },
};

// Where the SDKs are: TWINDESK_AGENT_SDK_DIR (tests), else <the plugin's folder>/sdk.
const sdkDir = (dataDir) => process.env.TWINDESK_AGENT_SDK_DIR || path.join(dataDir, 'sdk');

function installed(dataDir, id) {
  const p = PROVIDERS[id];
  try {
    const pj = JSON.parse(fs.readFileSync(path.join(sdkDir(dataDir), 'node_modules', ...p.pkg.split('/'), 'package.json'), 'utf8'));
    return pj.version || '?';
  } catch (_) { return ''; }
}

// The package's ES entry point, read from its package.json (exports '.' import/default, else main).
async function load(dataDir, id) {
  const p = PROVIDERS[id];
  const dir = path.join(sdkDir(dataDir), 'node_modules', ...p.pkg.split('/'));
  let pj;
  try { pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch (_) {
    throw new Error(`${p.name} isn't installed here: press Install`);
  }
  const dot = pj.exports && (typeof pj.exports === 'string' ? pj.exports : pj.exports['.']);
  const entry = typeof dot === 'string' ? dot : dot ? dot.import || dot.default : pj.main || 'index.js';
  return import(pathToFileURL(path.join(dir, entry)).href);
}

// npm to install with. An app started from the Dock, the Start menu or a desktop file doesn't get the
// PATH of a terminal (the Mac's Homebrew, nvm, Volta…), and npm needs its own node next to it. So:
// TwinDesk's PATH, then the login shell's, then the usual places; a node older than the SDKs want is
// passed over. None: Node.js (the current LTS) from nodejs.org into the plugin's folder, its SHA-256
// checked against the release's SHASUMS256.txt, used only for this.
const NODE_DIST = () => (process.env.TWINDESK_NODE_DIST || 'https://nodejs.org/dist').replace(/\/$/, '');
const NODE_MIN = [18, 14];
const WIN = process.platform === 'win32';
const exe = (name) => (WIN ? (name === 'node' ? 'node.exe' : 'npm.cmd') : name);
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } };

function nodeOk(node) {
  try {
    const r = spawnSync(node, ['-v'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    const m = /^v(\d+)\.(\d+)/.exec(String(r.stdout || '').trim());
    return !!m && (Number(m[1]) > NODE_MIN[0] || (Number(m[1]) === NODE_MIN[0] && Number(m[2]) >= NODE_MIN[1]));
  } catch (_) { return false; }
}

// The login shell's PATH (zsh on the Mac reads .zprofile and .zshrc there, where Homebrew and nvm are set up).
function loginPath() {
  if (WIN || process.env.TWINDESK_NO_LOGIN_SHELL) return [];
  const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  try {
    const r = spawnSync(shell, ['-ilc', 'printf "\\n__TD_PATH__%s\\n" "$PATH"'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /__TD_PATH__(.*)/.exec(String(r.stdout || ''));
    return m ? m[1].split(':').filter(Boolean) : [];
  } catch (_) { return []; }
}

function usualDirs() {
  const home = os.homedir();
  const newest = (dir, sub) => {
    try {
      const vs = fs.readdirSync(dir).filter((v) => /^v?\d+\./.test(v))
        .sort((a, b) => b.replace(/^v/, '').localeCompare(a.replace(/^v/, ''), undefined, { numeric: true }));
      return vs.length ? [path.join(dir, vs[0], sub)] : [];
    } catch (_) { return []; }
  };
  if (WIN) {
    const env = process.env;
    return [env.NVM_SYMLINK, env.ProgramFiles && path.join(env.ProgramFiles, 'nodejs'), env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'nodejs'),
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'nodejs'), path.join(home, 'scoop', 'apps', 'nodejs-lts', 'current'),
      path.join(home, 'scoop', 'apps', 'nodejs', 'current'), env.ChocolateyInstall && path.join(env.ChocolateyInstall, 'lib', 'nodejs', 'tools')].filter(Boolean);
  }
  return ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.volta', 'bin'), ...newest(path.join(home, '.nvm', 'versions', 'node'), 'bin'),
    path.join(home, '.local', 'share', 'fnm', 'aliases', 'default', 'bin'), path.join(home, '.fnm', 'aliases', 'default', 'bin'),
    path.join(home, '.asdf', 'shims'), path.join(home, 'n', 'bin'), path.join(home, '.local', 'bin'), '/usr/bin', '/snap/bin'];
}

// The Node.js this plugin downloaded: <data>/node/current (bin/node and npm-cli.js, or node.exe on Windows).
const ownNode = (dataDir) => {
  const dir = path.join(dataDir, 'node', 'current');
  return WIN ? { dir, node: path.join(dir, 'node.exe'), cli: path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js') }
    : { dir: path.join(dir, 'bin'), node: path.join(dir, 'bin', 'node'), cli: path.join(dir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js') };
};

// How to run npm: {cmd, pre (arguments before npm's), dir (put first on PATH), shell, where}, or null.
function findNpm(dataDir) {
  const own = ownNode(dataDir);
  if (isFile(own.node) && isFile(own.cli) && nodeOk(own.node)) return { cmd: own.node, pre: [own.cli], dir: own.dir, shell: false, where: 'Node.js in this plugin’s folder' };
  const extra = (process.env.TWINDESK_NPM_DIRS || '').split(path.delimiter).filter(Boolean); // tests
  const seen = new Set();
  const lists = process.env.TWINDESK_NPM_ONLY ? [() => extra] : [() => extra, () => (process.env.PATH || '').split(path.delimiter), loginPath, usualDirs]; // ONLY: tests
  for (const list of lists) {
    for (const d of list()) {
      if (!d || seen.has(d)) continue;
      seen.add(d);
      const npm = path.join(d, exe('npm'));
      const node = path.join(d, exe('node'));
      if (!isFile(npm) || !isFile(node) || !nodeOk(node)) continue;
      // Windows: node.exe with npm's own script, no npm.cmd and no shell (a path with spaces, Program
      // Files, breaks there); else npm.cmd quoted.
      const cli = path.join(d, 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (WIN && isFile(cli)) return { cmd: node, pre: [cli], dir: d, shell: false, where: d };
      return { cmd: WIN ? `"${npm}"` : npm, pre: [], dir: d, shell: WIN, where: d };
    }
  }
  return null;
}

// GET, following redirects: to a file (with progress), or as text.
function get(url, { file, onProgress, left = 5 } = {}) {
  const lib = url.startsWith('http:') ? require('http') : require('https');
  return new Promise((resolve, reject) => {
    const req = lib.get(url, { headers: { 'User-Agent': 'TwinDesk' }, timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && left > 0) {
        res.resume();
        resolve(get(new URL(res.headers.location, url).href, { file, onProgress, left: left - 1 }));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`${url}: HTTP ${res.statusCode}`)); return; }
      const total = Number(res.headers['content-length']) || 0;
      let got = 0;
      if (!file) {
        const parts = [];
        res.on('data', (d) => parts.push(d));
        res.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
        res.on('error', reject);
        return;
      }
      const out = fs.createWriteStream(file);
      const hash = crypto.createHash('sha256');
      res.on('data', (d) => { got += d.length; hash.update(d); if (onProgress) onProgress(got, total); });
      res.pipe(out);
      out.on('finish', () => resolve(hash.digest('hex')));
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`${url}: no answer`)));
    req.on('error', reject);
  });
}

function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let tail = '';
    c.stdout.on('data', (d) => { tail = (tail + d).slice(-2000); });
    c.stderr.on('data', (d) => { tail = (tail + d).slice(-2000); });
    c.on('error', reject);
    c.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} stopped (${code}): ${tail.trim().slice(-300)}`))));
  });
}

// A folder moved into place. On Windows a virus scanner still reading what was just unpacked makes
// rename fail (EPERM, EBUSY) for a few seconds: tried again, then copied.
async function move(from, to) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      if (i >= 20) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  fs.cpSync(from, to, { recursive: true });
  fs.rmSync(from, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

// Node.js, the newest LTS release, into <data>/node/current.
async function downloadNode(dataDir, onLine) {
  const say = (l) => { if (onLine) onLine(l); };
  const arch = { x64: 'x64', arm64: 'arm64' }[process.arch];
  const os_ = { darwin: 'darwin', linux: 'linux', win32: 'win' }[process.platform];
  if (!arch || !os_) throw new Error(`Node.js isn’t made for ${process.platform} ${process.arch}: install it yourself, then press Install again`);
  say('npm isn’t on this computer: getting Node.js from nodejs.org…');
  const index = JSON.parse(await get(`${NODE_DIST()}/index.json`));
  const rel = index.find((r) => r.lts && Array.isArray(r.files) && r.files.includes(os_ === 'win' ? `win-${arch}-zip` : os_ === 'darwin' ? `osx-${arch}-tar` : `linux-${arch}`));
  if (!rel) throw new Error('no Node.js LTS release for this computer at nodejs.org');
  const name = `node-${rel.version}-${os_}-${arch}`;
  const file = `${name}.${WIN ? 'zip' : 'tar.gz'}`;
  const sums = await get(`${NODE_DIST()}/${rel.version}/SHASUMS256.txt`);
  const want = (sums.split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === file) || [])[0];
  if (!/^[0-9a-f]{64}$/.test(want || '')) throw new Error(`nodejs.org lists no checksum for ${file}`);
  const base = path.join(dataDir, 'node');
  fs.mkdirSync(base, { recursive: true });
  const part = path.join(base, file + '.part');
  let shown = -1;
  const got = await get(`${NODE_DIST()}/${rel.version}/${file}`, { file: part, onProgress: (n, total) => {
    const pct = total ? Math.floor((n / total) * 100) : -1;
    if (pct !== shown && (pct % 5 === 0 || pct < 0)) { shown = pct; say(`downloading Node.js ${rel.version}${pct >= 0 ? `: ${pct}%` : `: ${Math.round(n / 1e6)} MB`}`); }
  } });
  if (got !== want) { fs.rmSync(part, { force: true }); throw new Error(`Node.js ${rel.version} didn’t match its checksum: try again`); }
  say(`unpacking Node.js ${rel.version}…`);
  const tmp = path.join(base, 'unpack');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  // tar is on the Mac and Linux, and in Windows 10 and later (it reads .zip too).
  const tar = WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  if (WIN && !isFile(tar)) {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${part.replace(/'/g, "''")}' -DestinationPath '${tmp.replace(/'/g, "''")}' -Force`], {});
  } else {
    await run(tar, [WIN ? '-xf' : '-xzf', part, '-C', tmp], {});
  }
  const cur = path.join(base, 'current');
  fs.rmSync(cur, { recursive: true, force: true });
  await move(path.join(tmp, name), cur);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  fs.rmSync(part, { force: true, maxRetries: 10, retryDelay: 500 });
  const own = ownNode(dataDir);
  if (!nodeOk(own.node) || !isFile(own.cli)) throw new Error(`Node.js ${rel.version} didn’t start here`);
  say(`Node.js ${rel.version} ready, in this plugin’s folder`);
  return { cmd: own.node, pre: [own.cli], dir: own.dir, shell: false, where: 'Node.js in this plugin’s folder' };
}

// npm install --prefix <sdk dir> <pkg>@<version>: npm 7 and later bring the peer dependencies too. --os and
// --cpu: the native Claude Code / codex of TwinDesk's own system, whatever node runs npm (Rosetta's, say).
async function install(dataDir, id, onLine) {
  const p = PROVIDERS[id];
  const dir = sdkDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const pj = path.join(dir, 'package.json');
  if (!fs.existsSync(pj)) fs.writeFileSync(pj, JSON.stringify({ name: 'twindesk-agent-sdk', private: true }, null, 2));
  const npm = findNpm(dataDir) || await downloadNode(dataDir, onLine);
  if (onLine) onLine(`npm from ${npm.where}…`);
  const args = [...npm.pre, 'install', '--prefix', dir, '--no-audit', '--no-fund', '--omit=dev', `--os=${process.platform}`, `--cpu=${process.arch}`, `${p.pkg}@${p.version}`];
  const env = { ...process.env, PATH: [npm.dir, process.env.PATH].filter(Boolean).join(path.delimiter) }; // npm's #!/usr/bin/env node
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    // npm.cmd needs a shell on Windows; the arguments are ours (paths and a fixed package).
    const c = spawn(npm.cmd, npm.shell ? args.map((a) => (/\s/.test(a) ? `"${a}"` : a)) : args, { cwd: dir, shell: npm.shell, windowsHide: true, env });
    let tail = '';
    const take = (d) => {
      tail = (tail + d).slice(-4000);
      const last = String(d).trim().split(/\r?\n/).pop();
      if (last && onLine) onLine(last.slice(0, 200));
    };
    c.stdout.on('data', take);
    c.stderr.on('data', take);
    c.on('error', (e) => reject(new Error(`npm (${npm.where}) didn’t start: ${e.message}`)));
    c.on('close', (code) => (code === 0 ? resolve(installed(dataDir, id)) : reject(new Error(`npm stopped (${code}): ${tail.trim().split(/\r?\n/).slice(-3).join(' · ').slice(0, 400)}`))));
  });
}

// ---- Claude: the Claude Agent SDK (Claude Code as a library) ----
// Only TwinDesk's tools: no built-in tools (tools: []), no settings, CLAUDE.md or other MCP servers from
// this computer (settingSources: [], strictMcpConfig), and every TwinDesk tool allowed without asking,
// nothing else (dontAsk, no one to ask).
async function runClaude(o, emit) {
  const { query } = await load(o.dataDir, 'claude');
  const env = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: `twindesk-agent/${o.version}` };
  delete env.ELECTRON_RUN_AS_NODE;
  const auth = String(o.auth || '').trim();
  if (auth.startsWith('sk-ant-oat')) { env.CLAUDE_CODE_OAUTH_TOKEN = auth; delete env.ANTHROPIC_API_KEY; } // claude setup-token
  else if (auth) { env.ANTHROPIC_API_KEY = auth; delete env.CLAUDE_CODE_OAUTH_TOKEN; }
  const q = query({
    prompt: o.prompt,
    options: {
      abortController: o.abort,
      cwd: o.workDir,
      env,
      ...(o.model ? { model: o.model } : {}),
      ...(o.session ? { resume: o.session } : {}),
      systemPrompt: o.system,
      tools: [],
      mcpServers: { [SERVER]: { type: 'stdio', command: o.mcp.command, args: o.mcp.args, env: o.mcp.env, timeout: 180000 } },
      strictMcpConfig: true,
      settingSources: [],
      allowedTools: [`mcp__${SERVER}`],
      permissionMode: 'dontAsk',
      permissionPrompts: 'none',
      maxTurns: o.maxTurns,
      stderr: (d) => o.log && o.log(String(d).trim().slice(0, 300)),
    },
  });
  let session = o.session || '', text = '';
  for await (const m of q) {
    if (m.session_id && m.session_id !== session) { session = m.session_id; emit({ kind: 'session', id: session }); }
    if (m.type === 'assistant' && m.message && Array.isArray(m.message.content)) {
      for (const b of m.message.content) {
        if (b.type === 'text' && b.text) emit({ kind: 'text', text: b.text });
        else if (b.type === 'tool_use') emit({ kind: 'tool', id: b.id, tool: String(b.name || '').replace(`mcp__${SERVER}__`, ''), input: b.input });
      }
    } else if (m.type === 'user' && m.message && Array.isArray(m.message.content)) {
      for (const b of m.message.content) {
        if (b.type !== 'tool_result') continue;
        const c = Array.isArray(b.content) ? b.content : [{ type: 'text', text: String(b.content || '') }];
        emit({ kind: 'tool_done', id: b.tool_use_id, ok: !b.is_error, text: c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') || (c.some((x) => x.type === 'image') ? '(a picture)' : '') });
      }
    } else if (m.type === 'result') {
      text = m.subtype === 'success' ? m.result || '' : (m.errors || []).join(' ') || m.subtype;
      return { session, text, ok: m.subtype === 'success' && !m.is_error, turns: m.num_turns, cost_usd: m.total_cost_usd };
    }
  }
  return { session, text, ok: false };
}

// ---- Codex: the Codex SDK (the codex CLI, driven through its JSON events) ----
// TwinDesk's MCP server is its one MCP server (config mcp_servers.twindesk, passed as --config flags: the
// server's env holds no secrets); the sandbox is read-only, with
// no network or web search for its own commands, and it never stops to ask (no one to ask).
async function runCodex(o, emit) {
  const { Codex } = await load(o.dataDir, 'codex');
  const codex = new Codex({
    ...(o.auth ? { apiKey: String(o.auth).trim() } : {}),
    config: {
      mcp_servers: { [SERVER]: { command: o.mcp.command, args: o.mcp.args, env: o.mcp.env, tool_timeout_sec: 180, startup_timeout_sec: 30 } },
    },
  });
  const opts = {
    ...(o.model ? { model: o.model } : {}),
    workingDirectory: o.workDir,
    skipGitRepoCheck: true,
    sandboxMode: 'read-only',
    approvalPolicy: 'never',
    networkAccessEnabled: false,
    webSearchMode: 'disabled',
  };
  const thread = o.session ? codex.resumeThread(o.session, opts) : codex.startThread(opts);
  // Its instructions lead the conversation's first prompt (the SDK takes no system prompt).
  const { events } = await thread.runStreamed(o.session ? o.prompt : `${o.system}\n\n---\n\n${o.prompt}`, { signal: o.abort.signal });
  let session = o.session || '', text = '', usage = null, failed = '', turns = 0;
  for await (const ev of events) {
    if (ev.type === 'thread.started') { session = ev.thread_id; emit({ kind: 'session', id: session }); }
    else if (ev.type === 'turn.completed') usage = ev.usage;
    else if (ev.type === 'turn.failed') failed = (ev.error && ev.error.message) || 'failed';
    else if (ev.type === 'error') failed = ev.message || 'failed';
    else if (ev.type === 'item.started' || ev.type === 'item.completed') {
      const it = ev.item || {};
      if (it.type === 'mcp_tool_call') {
        if (ev.type === 'item.started') { turns++; emit({ kind: 'tool', id: it.id, tool: it.tool, input: it.arguments }); }
        else {
          const c = (it.result && it.result.content) || [];
          emit({ kind: 'tool_done', id: it.id, ok: it.status === 'completed' && !it.error, text: it.error ? it.error.message : c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') || (c.some((x) => x.type === 'image') ? '(a picture)' : '') });
        }
      } else if (ev.type === 'item.completed' && it.type === 'agent_message' && it.text) { text = it.text; emit({ kind: 'text', text: it.text }); }
      else if (ev.type === 'item.completed' && it.type === 'command_execution') emit({ kind: 'text', text: `(ran \`${String(it.command).slice(0, 150)}\` in its read-only sandbox)` });
      else if (ev.type === 'item.completed' && it.type === 'error') emit({ kind: 'text', text: `(${it.message})` });
    }
  }
  return { session: session || thread.id || '', text: failed || text, ok: !failed, turns, usage };
}

module.exports = { PROVIDERS, SERVER, sdkDir, installed, load, install, findNpm, downloadNode };
