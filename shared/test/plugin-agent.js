// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Agent plugin (shared/plugins/agent) with fake SDKs in TWINDESK_AGENT_SDK_DIR: what each provider is
// given (TwinDesk's MCP server as its only tools, the sign-in, the conversation to go on from), what the
// page and the transcript show, Stop, and the MCP server itself started as the agent would start it, with
// TWINDESK_MCP_DENY keeping commands and updates out. Run with: node shared/test/plugin-agent.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PluginHost } = require('../plugin-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agent-'));
const SDK = path.join(tmp, 'sdk');
process.env.TWINDESK_AGENT_SDK_DIR = SDK;
process.env.TWINDESK_API_FILE = path.join(tmp, 'local-api.json'); // the Local API: "on" (nothing listens)

const pkg = (name, files) => {
  const dir = path.join(SDK, 'node_modules', ...name.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), body); }
};
// Claude: starts the MCP server it's given and lists its tools, then answers like the SDK: init, a tool
// call and its result, the text, the result. With prompt "wait", it waits for Stop.
pkg('@anthropic-ai/claude-agent-sdk', {
  'package.json': JSON.stringify({ name: '@anthropic-ai/claude-agent-sdk', version: '9.9.9', type: 'module', exports: { '.': { types: './sdk.d.ts', default: './sdk.mjs' } } }),
  'sdk.mjs': `
import { spawn } from 'child_process';
function listTools(s) {
  return new Promise((resolve, reject) => {
    const p = spawn(s.command, s.args, { env: { ...process.env, ...s.env }, stdio: ['pipe', 'pipe', 'inherit'] });
    let buf = '';
    p.stdout.on('data', (d) => { buf += d; const i = buf.indexOf('\\n{"jsonrpc":"2.0","id":2'); const m = buf.split('\\n').map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).find((x) => x && x.id === 2); if (m) { p.kill(); resolve(m.result.tools.map((t) => t.name)); } });
    p.on('error', reject);
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\\n');
  });
}
export function query({ prompt, options }) {
  globalThis.__claude = globalThis.__claude || [];
  const call = { prompt, options };
  globalThis.__claude.push(call);
  return (async function* () {
    call.tools = await listTools(options.mcpServers.twindesk);
    yield { type: 'system', subtype: 'init', session_id: 'sess-1' };
    if (prompt === 'wait') { await new Promise((r) => options.abortController.signal.addEventListener('abort', r)); throw new Error('aborted'); }
    yield { type: 'assistant', session_id: 'sess-1', message: { content: [{ type: 'text', text: 'Looking at the mesh.' }, { type: 'tool_use', id: 't1', name: 'mcp__twindesk__mesh_devices', input: {} }] } };
    yield { type: 'user', session_id: 'sess-1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'nitro (linux): this computer' }] }] } };
    yield { type: 'assistant', session_id: 'sess-1', message: { content: [{ type: 'text', text: 'One computer: nitro.' }] } };
    yield { type: 'result', subtype: 'success', is_error: false, result: 'One computer: nitro.', num_turns: 2, total_cost_usd: 0.0123, session_id: 'sess-1' };
  })();
}`,
});
// Codex: a thread's events.
pkg('@openai/codex-sdk', {
  'package.json': JSON.stringify({ name: '@openai/codex-sdk', version: '8.8.8', type: 'module', exports: { '.': { import: './dist/index.js', types: './dist/index.d.ts' } } }),
  'dist/.keep': '',
});
fs.writeFileSync(path.join(SDK, 'node_modules', '@openai', 'codex-sdk', 'dist', 'index.js'), `
export class Codex {
  constructor(o) { globalThis.__codex = globalThis.__codex || []; this.call = { options: o }; globalThis.__codex.push(this.call); }
  startThread(t) { return this.thread(null, t); }
  resumeThread(id, t) { return this.thread(id, t); }
  thread(id, t) {
    const call = this.call;
    call.resume = id; call.thread = t;
    return {
      id,
      async runStreamed(input, turn) {
        call.input = input; call.signal = turn && turn.signal;
        return { events: (async function* () {
          if (!id) yield { type: 'thread.started', thread_id: 'th-7' };
          yield { type: 'turn.started' };
          yield { type: 'item.started', item: { id: 'i1', type: 'mcp_tool_call', server: 'twindesk', tool: 'computer-use_observe', arguments: { device: 'AMX' }, status: 'in_progress' } };
          yield { type: 'item.completed', item: { id: 'i1', type: 'mcp_tool_call', server: 'twindesk', tool: 'computer-use_observe', arguments: { device: 'AMX' }, status: 'failed', error: { message: 'not allowed' } } };
          yield { type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'AMX doesn’t allow this computer.' } };
          yield { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } };
        })() };
      },
    };
  }
}`);

const until = async (fn, ms = 10000) => {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
};

(async () => {
  try {
    const host = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir: path.join(__dirname, '..', 'plugins'), userDir: path.join(tmp, 'plugins'), dataDir: tmp, services: {}, push: () => {}, log: () => {} });
    host.start();
    const v = host.view().list.find((p) => p.id === 'agent');
    assert.ok(v && v.ok, `bundled, fits Linux: ${v && v.fit && v.fit.why}`);
    assert.strictEqual(v.on, false, 'off until switched on');
    assert.ok((await host.act({ do: 'set', id: 'agent', on: true })).ok);
    const call = (op, args) => host.act({ do: 'call', id: 'agent', op, args });
    const page = () => host.view().list.find((p) => p.id === 'agent').cards;
    const transcript = async () => (await call('transcript', {})).value.entries;

    // Not before the Local API is on, nor without something to do.
    assert.match((await call('run', { prompt: 'x' })).error, /Local API is off/);
    fs.writeFileSync(process.env.TWINDESK_API_FILE, JSON.stringify({ port: 1, key: 'k' }));
    assert.match((await call('run', {})).error, /nothing to do/);

    // Claude, with a setup token: TwinDesk's MCP server as its only tools, commands and updates left out.
    await host.act({ do: 'setting', id: 'agent', key: 'claudeAuth', value: 'sk-ant-oat01-abc' });
    await host.act({ do: 'setting', id: 'agent', key: 'claudeModel', value: 'claude-opus-5-5' });
    const r = await call('run', { prompt: 'what computers are there?', wait: true });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual([r.value.ok, r.value.text, r.value.session], [true, 'One computer: nitro.', 'sess-1']);
    const c = global.__claude[0];
    assert.strictEqual(c.prompt, 'what computers are there?');
    assert.deepStrictEqual(c.options.tools, [], 'no built-in tools');
    assert.deepStrictEqual(c.options.allowedTools, ['mcp__twindesk']);
    assert.deepStrictEqual([c.options.permissionMode, c.options.strictMcpConfig, c.options.settingSources], ['dontAsk', true, []]);
    assert.strictEqual(c.options.model, 'claude-opus-5-5');
    const bundled = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'agent', 'CLAUDE.md'), 'utf8').trim();
    assert.strictEqual(c.options.systemPrompt, bundled, 'its instructions: the bundled CLAUDE.md');
    assert.strictEqual(c.options.env.CLAUDE_CODE_OAUTH_TOKEN, 'sk-ant-oat01-abc');
    assert.strictEqual(c.options.env.ANTHROPIC_API_KEY, undefined);
    assert.strictEqual(c.options.resume, undefined, 'a new conversation');
    const srv = c.options.mcpServers.twindesk;
    assert.strictEqual(srv.command, process.execPath);
    assert.strictEqual(srv.args[0], path.resolve(__dirname, '..', '..', 'tools', 'twindesk-mcp', 'server.js'));
    assert.strictEqual(srv.env.ELECTRON_RUN_AS_NODE, '1');
    assert.ok(c.tools.includes('mesh_devices') && c.tools.includes('device_log'), `the server's tools: ${c.tools}`);
    for (const t of ['device_run', 'device_update', 'device_restart', 'device_verbose']) assert.ok(!c.tools.includes(t), `${t} left out`);
    let tr = await transcript();
    assert.deepStrictEqual(tr.map((e) => e.kind), ['you', 'agent', 'tool', 'agent', 'done']);
    assert.deepStrictEqual([tr[2].tool, tr[2].state, tr[2].result], ['mesh_devices', 'ok', 'nitro (linux): this computer']);
    assert.match(tr[4].text, /done in \d+ s, 1 tool calls, about \$0\.01/);
    const chat = page()[0].chat;
    assert.deepStrictEqual(chat.messages.map((x) => x.from), ['you', 'agent', 'step', 'agent', 'note']);
    assert.deepStrictEqual([chat.messages[2].label, chat.messages[2].state, chat.messages[2].result], ['Mesh devices', 'ok', 'nitro (linux): this computer']);
    assert.match(chat.messages[4].text, /^Done in /);
    assert.deepStrictEqual([chat.send.op, chat.send.arg, chat.busy, chat.disabled], ['run', 'prompt', null, '']);
    assert.deepStrictEqual(chat.actions.map((a) => a.op), ['reset'], 'New conversation once there is one');
    assert.strictEqual(fs.readFileSync(path.join(tmp, 'plugin-data', 'agent', 'transcript.jsonl'), 'utf8').trim().split('\n').length, 5);

    // The next run goes on from it, with commands allowed now and an API key instead.
    const own = (await call('instructions', {})).value.file;
    assert.match(fs.readFileSync(own, 'utf8'), /^<!-- Your instructions/, 'Edit makes it from the template');
    fs.appendFileSync(own, 'The AMX is the office PC.\n');
    assert.deepStrictEqual((await call('open', { url: 'file:///etc/passwd' })).value, { opened: false }, 'links: web pages only');
    assert.deepStrictEqual(page()[0].chat.link, { op: 'open' });
    await host.act({ do: 'setting', id: 'agent', key: 'reach', value: 'all' });
    await host.act({ do: 'setting', id: 'agent', key: 'claudeAuth', value: 'sk-ant-api03-xyz' });
    await call('run', { prompt: 'and then?', wait: true });
    const c2 = global.__claude[1];
    assert.ok(c2.options.systemPrompt.startsWith(bundled) && c2.options.systemPrompt.endsWith('## From the person (their own CLAUDE.md)\n\nThe AMX is the office PC.'),
      'then the person’s own, without its comments');
    assert.ok(!c2.options.systemPrompt.includes('Lines inside'), 'the template’s comment left out');
    assert.strictEqual(c2.options.resume, 'sess-1');
    assert.strictEqual(c2.options.env.ANTHROPIC_API_KEY, 'sk-ant-api03-xyz');
    assert.strictEqual(c2.options.env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
    assert.ok(c2.tools.includes('device_run'), 'reach all: commands too');
    assert.strictEqual(c.options.mcpServers.twindesk.env.TWINDESK_MCP_DENY, 'device_run,device_update,device_restart,device_verbose,agent_*');

    // Stop: the run ends, one at a time meanwhile.
    const started = await call('run', { prompt: 'wait' });
    assert.strictEqual(started.value.started, true);
    assert.match((await call('run', { prompt: 'x' })).error, /already running/);
    assert.ok(page()[0].chat.busy && page()[0].chat.stop.op === 'stop', 'busy, with Stop');
    await until(() => global.__claude[2] && global.__claude[2].tools);
    assert.strictEqual((await call('stop', {})).value.stopped, true);
    await until(() => !page()[0].chat.busy);
    tr = await transcript();
    assert.deepStrictEqual([tr[tr.length - 1].kind, tr[tr.length - 1].text], ['done', 'stopped']);

    // Codex: a conversation of its own, the key, the instructions first, a failed tool call.
    await host.act({ do: 'setting', id: 'agent', key: 'provider', value: 'codex' });
    await host.act({ do: 'setting', id: 'agent', key: 'openaiKey', value: 'sk-proj-1' });
    const rc = await call('run', { prompt: 'look at the AMX', wait: true });
    assert.deepStrictEqual([rc.value.ok, rc.value.text, rc.value.session], [true, 'AMX doesn’t allow this computer.', 'th-7']);
    const x = global.__codex[0];
    assert.strictEqual(x.options.apiKey, 'sk-proj-1');
    assert.strictEqual(x.resume, null, 'not Claude’s conversation');
    assert.deepStrictEqual(Object.keys(x.options.config.mcp_servers), ['twindesk']);
    assert.strictEqual(x.options.config.mcp_servers.twindesk.env.TWINDESK_MCP_DENY, 'agent_*', 'reach all; Make plugins off: its tools left out');
    assert.deepStrictEqual([x.thread.sandboxMode, x.thread.approvalPolicy, x.thread.networkAccessEnabled, x.thread.skipGitRepoCheck], ['read-only', 'never', false, true]);
    assert.match(x.input, /You work inside TwinDesk[\s\S]*---\n\nlook at the AMX$/);
    tr = await transcript();
    const tool = tr.find((e) => e.tool === 'computer-use_observe');
    assert.deepStrictEqual([tool.state, tool.result], ['failed', 'not allowed']);
    await call('run', { prompt: 'again', wait: true });
    assert.deepStrictEqual([global.__codex[1].resume, global.__codex[1].input], ['th-7', 'again'], 'goes on, without the instructions again');
    await call('reset', {});
    await call('run', { prompt: 'fresh', wait: true });
    assert.strictEqual(global.__codex[2].resume, null, 'New conversation');

    // Conversations: Claude's first one, then Codex's two (another provider starts one; New conversation too).
    let list = (await call('conversations', {})).value;
    assert.strictEqual(list.list.length, 3);
    assert.deepStrictEqual(list.list.map((c) => [c.title, c.provider]), [['fresh', 'codex'], ['look at the AMX', 'codex'], ['what computers are there?', 'claude']], 'newest first, titled by their first message');
    assert.strictEqual(list.open, list.list[0].id, 'the open one');
    const [fresh, amx, first] = list.list;
    // The page: three tabs; the list with Continue (to Chat) and Delete (asks first).
    assert.deepStrictEqual(page().map((c) => c.tab), ['Chat', 'Conversations', 'Settings', 'Settings']);
    const rows = page().find((c) => c.title === 'Conversations').rows;
    assert.deepStrictEqual(rows.map((r) => r.label), ['fresh', 'look at the AMX', 'what computers are there?']);
    assert.match(rows[0].hint, /^Codex · .+ · \d+ entr(y|ies) · open in Chat$/);
    assert.deepStrictEqual(rows[2].buttons.map((b) => [b.label, b.op, b.args.id, b.tab || '', !!b.confirm]), [['Continue', 'convo_open', first.id, 'Chat', false], ['Delete', 'convo_delete', first.id, '', true]]);
    assert.match(rows[2].buttons[1].confirm, /^Delete “what computers are there\?”\? Its messages are gone for good\.$/);
    assert.strictEqual(rows[0].buttons[0].label, 'Show', 'the open one: Show');
    // Continue Claude's: its messages back in the chat, its agent chosen again, the next message goes on from it.
    const o = (await call('convo_open', { id: first.id })).value;
    assert.deepStrictEqual([o.provider, o.session], ['claude', 'sess-1']);
    assert.strictEqual((await host.act({ do: 'call', id: 'agent', op: 'transcript', args: {} })).value.entries[0].text, 'what computers are there?');
    assert.strictEqual(host.view().list.find((p) => p.id === 'agent').values.provider, 'claude', 'its provider chosen again');
    assert.strictEqual(page()[0].chat.messages[0].text, 'what computers are there?');
    const nClaude = global.__claude.length;
    await call('run', { prompt: 'and now?', wait: true });
    assert.strictEqual(global.__claude[nClaude].options.resume, 'sess-1', 'goes on where it was left');
    assert.strictEqual((await call('conversations', {})).value.list[0].id, first.id, 'it\'s the newest now');
    // Refused: a bad id, one that isn't there, opening while it works.
    assert.match((await call('convo_open', { id: '../x' })).error, /no such conversation/);
    assert.match((await call('convo_delete', { id: 'c-nothere1' })).error, /no such conversation/);
    // Delete: another one, then the open one (the chat empties; the next message starts a new one).
    assert.ok((await call('convo_delete', { id: amx.id })).ok);
    assert.ok(!fs.existsSync(path.join(tmp, 'plugin-data', 'agent', 'conversations', `${amx.id}.json`)), 'its file gone');
    assert.ok((await call('convo_delete', { id: first.id })).ok);
    assert.deepStrictEqual(page()[0].chat.messages, [], 'the open one deleted: the chat is empty');
    assert.deepStrictEqual((await call('conversations', {})).value.list.map((c) => c.id), [fresh.id]);
    // After a restart: the newest of the provider chosen now, to go on from.
    await host.act({ do: 'setting', id: 'agent', key: 'provider', value: 'codex' });
    await host.act({ do: 'set', id: 'agent', on: false });
    assert.ok((await host.act({ do: 'set', id: 'agent', on: true })).ok);
    list = (await call('conversations', {})).value;
    assert.strictEqual(list.open, fresh.id, 'the newest Codex one is open again');
    assert.strictEqual(page()[0].chat.messages[0].text, 'fresh');
    const nCodex = global.__codex.length;
    await call('run', { prompt: 'after the restart', wait: true });
    assert.strictEqual(global.__codex[nCodex].resume, 'th-7', 'and the next message goes on from it');

    // Not installed: says so.
    fs.rmSync(path.join(SDK, 'node_modules', '@openai'), { recursive: true });
    assert.match((await call('run', { prompt: 'x' })).error, /Codex isn’t installed here: press Install/);
    const setup = page().find((p) => p.title === 'Setup').rows;
    assert.deepStrictEqual(setup.map((r) => r.setting || (r.button && r.button.label)), ['provider', 'openaiKey', 'codexModel', 'Install']);
    assert.match(page()[0].chat.disabled, /Install Codex first/, 'the box says why it is off');
    assert.deepStrictEqual(page().find((p) => p.title === 'Setup').hide, ['claudeAuth', 'claudeModel'], 'Claude’s sign-in isn’t drawn under Settings');

    host.stop && host.stop();
    console.log('plugin-agent: ok');
    process.exit(0);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
})();
