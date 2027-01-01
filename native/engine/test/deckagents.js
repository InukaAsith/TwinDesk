// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// deckagents.cpp against shared/deck-agents.js: made-up logs of Claude Code and Codex that grow, go and get old, and a GitHub that
// answers, refuses or can't be reached. node deckagents.js <program> [seed] [worlds]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 60;
let s = seed;
const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const many = (n, f) => Array.from({ length: n }, (_, k) => f(k));
let now = 1790000000000;
Date.now = () => now;
const M = 60e3, H = 3600e3;

let gets = [], open = [];
global.fetch = (url, o) => new Promise((ok, no) => { gets.push(['get', String(url), Object.entries(o.headers)]); open.push((status, body) => (status ? ok({ status, ok: status > 199 && status < 300, json: async () => JSON.parse(body) }) : no(new Error('x')))); });
AbortSignal.timeout = () => undefined;
const { Agents, build } = require('../../../shared/deck-agents.js');
const quiet = async () => { for (let k = 0; k < 4; k++) await new Promise((ok) => setImmediate(ok)); };

const iso = (t) => { const z = new Date(t).toISOString(); return pick([z, z, z.replace('Z', '+00:00'), z.replace(/\.\d+/, ''), new Date(t + 2 * H).toISOString().replace('Z', '+02:00'), 'soon', '2026-02-30T10:00:00Z']); };
const TEXTS = ['Fix the  bug\nin é', '<command-name>x', '  <b>', 'This session is being continued from', '', '💻'.repeat(50), '\u00a0\u2028 a \u3000b', 'Claude usage limit reached|1790003600', 'LIMIT REACHED|17900036001', 'usage limit|1790009999 later', 'usage limit|1790009999x', 5, null];
const claudeLine = (t) => {
  const x = r(), m = () => ({ role: 'a', content: pick([pick(TEXTS), many(int(0, 3), () => pick([{ type: 'text', text: pick(TEXTS) }, { type: 'tool_use', name: 'Bash' }, { type: 'tool_result' }, null]))]), ...(r() < 0.6 ? { stop_reason: pick(['end_turn', 'tool_use', null]) } : {}) });
  if (x < 0.06) return pick(['', 'rubbish', '{"broken', '[1]', '{}', 'null']);
  if (x < 0.12) return JSON.stringify({ type: 'summary', summary: pick(TEXTS) });
  if (x < 0.15) return JSON.stringify({ type: 'custom-title', customTitle: pick(TEXTS) });
  return JSON.stringify({ type: pick(['user', 'assistant', 'assistant', 'system']), timestamp: iso(t), ...(r() < 0.8 ? { cwd: pick(['/home/u/App', '/', 'C:\\x\\y', '/a/b/']) } : {}), ...(r() < 0.5 ? { gitBranch: pick(['main', 'b'.repeat(80)]) } : {}), ...(r() < 0.1 ? { isMeta: true } : {}), ...(r() < 0.1 ? { isSidechain: true } : {}), ...(r() < 0.97 ? { message: m() } : {}) });
};
const window = () => pick([null, { used_percent: pick([12.5, 100, 130, '40', null, 'x']), ...(r() < 0.8 ? { window_minutes: pick([300, 299, 10080, 4320, 0]) } : {}), ...pick([{ resets_at: 1790000000 + int(-3000, 90000) }, { resets_in_seconds: int(0, 9000) }, {}]) }]);
const codexLine = (t) => {
  if (r() < 0.06) return pick(['', 'x', '{"payload":null}']);
  const type = pick(['event_msg', 'event_msg', 'event_msg', 'turn_context', 'response_item']);
  return JSON.stringify({ timestamp: iso(t), type, payload: { ...(r() < 0.5 ? { cwd: '/w/Codex ü' } : {}), type: pick(['user_message', 'task_started', 'task_complete', 'turn_aborted', 'agent_message', 'token_count']), message: pick(TEXTS), ...(r() < 0.6 ? { rate_limits: { primary: window(), secondary: window() } } : {}) } });
};
const two = (n) => String(n).padStart(2, '0');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agents-')), lines = [], want = [];
  const child = cp.spawn(process.argv[2], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '';
  const got = [], wake = [];
  child.stdout.on('data', (d) => { buf += d; for (let k; (k = buf.indexOf('\n')) >= 0; buf = buf.slice(k + 1)) { got.push(buf.slice(0, k)); wake.shift()(); } });
  child.on('exit', (code) => { if (code !== 0) { console.error('FAIL the program ended:', code); process.exit(1); } });
  const ask = async (...q) => { const l = JSON.stringify(q); lines.push(l); await new Promise((ok) => { wake.push(ok); child.stdin.write(l + '\n'); }); return JSON.parse(got[got.length - 1]); };
  const same = (a, b, what) => assert.deepStrictEqual(a, JSON.parse(JSON.stringify(b).replace(/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])/g, '')), what);
  let reads = 0, sessions = 0, usage = 0, builds = 0, id = 0;
  for (let k = 0; k < count; k++) {
    const dir = path.join(root, String(k)), files = []; let made = 0; // a name is never used twice, also after one went
    process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'c'); process.env.CODEX_HOME = path.join(dir, 'x');
    const agents = Agents();
    await ask('dirs', path.join(dir, 'c', 'projects'), path.join(dir, 'x', 'sessions'));
    for (let x = 0; x < 7; x++) {
      for (let n = int(0, 4); n--;) {
        const claude = r() < 0.6, t = Math.floor((now - pick([int(0, 20 * M), int(0, 7 * H), int(0, 14 * H)])) / 1000) * 1000, d = new Date(t);
        const f = files.length && r() < 0.3 ? pick(files) : { claude, file: claude ? path.join(dir, 'c', 'projects', `p${int(0, 2)}`, `${made++}${pick(['.jsonl', '.jsonl', '.jsonl', '.txt'])}`) : path.join(dir, 'x', 'sessions', String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate()), `rollout-${made++}.jsonl`) };
        if (!files.includes(f)) { files.push(f); fs.mkdirSync(path.dirname(f.file), { recursive: true }); if (!f.claude && r() < 0.8) fs.writeFileSync(f.file, JSON.stringify({ type: 'session_meta', payload: pick([{ cwd: '/w/One' }, {}]) }) + '\n'); }
        const l = many(int(1, 12), () => (f.claude ? claudeLine : codexLine)(t - int(0, 6 * H)));
        if (r() < 0.05) l.unshift('é'.repeat(50000) + 'x'.repeat(int(0, 3)), ...many(600, () => JSON.stringify({ type: 'x', pad: 'ü'.repeat(100) })));
        fs.appendFileSync(f.file, l.join('\n') + (r() < 0.8 ? '\n' : '')); fs.utimesSync(f.file, t / 1000, t / 1000);
      }
      if (files.length && r() < 0.1) fs.rmSync(files.splice(int(0, files.length - 1), 1)[0].file);
      await ask('now', now);
      const quota = r() < 0.8, js = await agents({ quota });
      // Two changed at the same moment: their order is the disk's.
      same(await ask('read', quota), js, `seed ${seed}, world ${k}: the logs`);
      reads++; sessions += js.sessions.length; usage += js.usage.length;
      now += pick([1000, 30e3, 61e3, 11 * M, 2 * H]);
      // GitHub
      await ask('now', now);
      gets = []; open = [];
      const answers = [];
      const [want, got2] = [[], []];
      for (let n = int(1, 3); n--;) {
        const q = [pick(['a/b', 'c/d']), pick(['', 'main', 'fix/a b~é*']), pick(['', '', 'tok'])], i = ++id;
        build(...q).then((v) => answers.push(['build', i, v]));
        got2.push(...await ask('build', ...q, i)); await quiet();
        builds++;
      }
      const run = () => ({ name: pick(['CI', 'x'.repeat(70)]), display_title: pick(['Fix  it', '', undefined]), head_commit: pick([null, { message: 'commit\nmore' }]), head_branch: pick(['main', null]), status: pick(['completed', 'in_progress', undefined]), conclusion: pick(['success', null]), created_at: iso(now - 5 * M), run_started_at: pick([iso(now - 4 * M), undefined]), html_url: pick(['https://github.com/a/b/actions/runs/1', 'javascript:x', undefined]) });
      const a = [pick([200, 200, 200, 200, 404, 403, 429, 500, 0]), pick([JSON.stringify({ workflow_runs: many(int(0, 6), run) }), JSON.stringify({ workflow_runs: many(int(1, 6), run) }), '{}', 'rubbish', 'null'])];
      open.splice(0).forEach((f) => f(...a));
      got2.push(...await ask('answer', ...a)); await quiet();
      want.push(...gets, ...answers);
      const order = (l) => l.map((x) => JSON.stringify(x)).sort().map((x) => JSON.parse(x));
      same(order(got2.map((x) => (x[2] && x[0] === 'build' ? [x[0], x[1], Object.fromEntries(Object.entries(x[2]).sort())] : x))), order(want.map((x) => (x[0] === 'build' ? [x[0], x[1], Object.fromEntries(Object.entries(x[2]).sort())] : x))), `seed ${seed}, world ${k}: GitHub ${a}`);
      now += pick([0, 1000, 29e3, 31e3, 91e3]);
    }
  }
  assert.ok(sessions > count && usage > count / 3, `${sessions} ${usage}`);
  child.stdin.end();
  await new Promise((ok) => child.on('close', ok));
  fs.rmSync(root, { recursive: true });
  console.log(`deckagents: ${reads} looks at the logs (${sessions} sessions, ${usage} limits), ${builds} at GitHub the same (seed ${seed})`);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message.slice(0, 3000)); process.exit(1); });
