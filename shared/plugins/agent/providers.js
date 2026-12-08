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
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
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

// npm install --prefix <sdk dir> <pkg>@<version>: npm 7 and later bring the peer dependencies too.
function install(dataDir, id, onLine) {
  const p = PROVIDERS[id];
  const dir = sdkDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const pj = path.join(dir, 'package.json');
  if (!fs.existsSync(pj)) fs.writeFileSync(pj, JSON.stringify({ name: 'twindesk-agent-sdk', private: true }, null, 2));
  const win = process.platform === 'win32';
  const args = ['install', '--prefix', dir, '--no-audit', '--no-fund', '--omit=dev', `${p.pkg}@${p.version}`];
  return new Promise((resolve, reject) => {
    // npm.cmd needs a shell on Windows; the arguments are ours (a path and a fixed package).
    const c = spawn(win ? 'npm.cmd' : 'npm', win ? args.map((a) => (/\s/.test(a) ? `"${a}"` : a)) : args, { cwd: dir, shell: win, windowsHide: true, env: process.env });
    let tail = '';
    const take = (d) => {
      tail = (tail + d).slice(-4000);
      const last = String(d).trim().split(/\r?\n/).pop();
      if (last && onLine) onLine(last.slice(0, 200));
    };
    c.stdout.on('data', take);
    c.stderr.on('data', take);
    c.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? 'npm isn’t on this computer: install Node.js (nodejs.org), then press Install again' : e.message)));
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

module.exports = { PROVIDERS, SERVER, sdkDir, installed, load, install };
