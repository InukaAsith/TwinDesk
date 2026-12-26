// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// setup.sh (install, undo) in a temporary folder: its places and the commands that change a Mac are stand-ins, the
// service is the test build, everything else is the script as it ships. Nothing on this Mac is changed.
// Run: ./build.sh test && node test/setup.js
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const S = require('./signer.js');
const { UnlockSetup } = require('../../../mac/unlock-setup.js');

const OUT = path.join(__dirname, '..', '..', '.build', 'unlock-test');
const RIGHT = 'system.login.screensaver', ENTRY = 'org.twindesk.unlock', OWN = 'use-login-window-ui', OTHER = 'com.example.other.AuthorizationPlugin.remote';
const APPLE = { class: 'rule', comment: 'Apple’s “own” <rule> & more', rule: [OWN], version: 1 };
const WITH = { class: 'rule', comment: 'Apple’s', 'k-of-n': 1, rule: [OTHER, OWN], version: 1 };
const HELPERS = [ENTRY, ENTRY + '.ask', ENTRY + '.member'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = ({ created, modified, ...r }) => r;

const STUBS = {
  id: 'echo 0',
  chown: 'exit 0',
  // The database: a file for each rule, as TestSystem.swift has it. "during": another app's change, just before the 2nd read.
  security: `[ "$1" = authorizationdb ] || exit 9
f="$TOP/db/$3.plist"
case "$2" in
  read) if [ "$3" = ${RIGHT} ]; then
      [ ! -f "$TOP/unreadable" ] || { echo "NO (-60008)" >&2; exit 1; }
      if [ -f "$TOP/during" ]; then n=$(cat "$TOP/reads" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "$TOP/reads"; [ $n != 2 ] || cp "$TOP/during" "$f"; fi
    fi
    [ -f "$f" ] || { echo "NO (-60005)" >&2; exit 255; }; cat "$f"; echo "YES (0)" >&2 ;;
  write) [ ! -f "$TOP/unwritable" ] || { echo "NO (-60007)" >&2; exit 1; }
    echo "$3" >> "$TOP/writes"; cat > "$f.w"; /usr/libexec/PlistBuddy -c "Add :modified real $(date +%s)" "$f.w"; mv "$f.w" "$f"; echo "YES (0)" >&2 ;;
  remove) rm "$f" ;;
esac`,
  dscl: '[ -f "$TOP/group" ]',
  dseditgroup: 'case "$2" in create) [ ! -f "$TOP/fail-newgroup" ] && [ ! -f "$TOP/group" ] && echo empty > "$TOP/group" ;; delete) rm "$TOP/group" ;; esac',
  launchctl: `alive() { [ -f "$TOP/pid" ] && kill -0 "$(cat "$TOP/pid")" 2>/dev/null; }
case "$1" in
  bootstrap) [ -f "$3" ] && [ ! -f "$TOP/fail-start" ] || exit 5; alive && exit 5
    TD_ROOT="$TOP" nohup "$TOP/bin/twindesk-unlockd" >/dev/null 2>>"$TOP/log" & echo $! > "$TOP/pid" ;;
  bootout) alive || exit 3; kill -TERM "$(cat "$TOP/pid")" ;;
  print) alive ;;
esac`,
  pgrep: 'ps -axo pid=,command= | grep -F " $TOP/bin/twindesk-unlockd" | grep -v grep | awk \'{print $1}\' | grep .',
  pkill: 'for p in $(pgrep); do kill -KILL "$p"; done',
};

class Mac {
  constructor(rule = WITH) {
    this.top = fs.mkdtempSync('/tmp/tdu-');
    for (const d of ['db', 'bin', 'jobs', 'stub']) fs.mkdirSync(this.top + '/' + d);
    for (const [n, body] of Object.entries(STUBS)) fs.writeFileSync(`${this.top}/stub/${n}`, `#!/bin/sh\nTOP='${this.top}'; export TOP\nPATH="$TOP/stub:/usr/bin:/bin"\n${body}\n`, { mode: 0o755 });
    this.src = this.top + '/src';
    fs.cpSync(OUT, this.src, { recursive: true });
    this.setRule(rule);
    this.before = this.rule();
    this.setup = new UnlockSetup({ dir: this.src, tool: this.top + '/bin/twindesk-unlockd', admin: async (cmd) => { const r = this.sh(this.places(cmd)); if (r.status) throw new Error(r.stderr.trim()); this.said = r.stdout.trim(); return this.said; } });
  }
  places(text) {
    const at = /# ---- places[^\n]*\n[\s\S]*?# ---- end of places ----\n/;
    assert.ok(at.test(text));
    return text.replace(at, () => `PATH=${this.top}/stub:/usr/bin:/bin:/usr/sbin:/sbin\nLIB=${this.top}\nBASE=${this.top}/base\nTOOLS=${this.top}/bin\nPLUGINS=${this.top}\nJOBS=${this.top}/jobs\nRUN=${this.top}/run\nOWNER=${process.getuid()}\n`);
  }
  sh(text, pre = '') { return spawnSync('/bin/sh', ['-c', pre + text], { encoding: 'utf8', timeout: 90000 }); }
  file(n) { return `${this.top}/${n}`; }
  has(n) { try { fs.lstatSync(this.file(n)); return true; } catch { return false; } }
  touch(n, t = '') { fs.writeFileSync(this.file(n), t); }
  setRule(r, f = `db/${RIGHT}.plist`) { fs.writeFileSync(this.file(f), JSON.stringify({ ...r, modified: 1.5 })); execFileSync('plutil', ['-convert', 'xml1', this.file(f)]); }
  rule(n = RIGHT) { return plain(JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', this.file(`db/${n}.plist`)]))); }
  withEntry(r = this.before) { return { ...r, 'k-of-n': 1, rule: [ENTRY, ...r.rule] }; }
  running() { return spawnSync(this.file('stub/pgrep'), []).status === 0; }
  async fails(p, why) { await assert.rejects(p, (e) => { assert.match(e.message, why); return true; }); }
  untouched() { assert.deepStrictEqual(this.rule(), this.before); assert.ok(!this.has('writes') || !fs.readFileSync(this.file('writes'), 'utf8').includes(RIGHT)); }
  clean(extra = []) {
    for (const f of ['bin/twindesk-unlockd', 'TwinDeskUnlock.bundle', 'jobs/org.twindesk.unlock.plist', 'run', 'group', '.twindesk-unlock', ...(extra.includes('base') ? [] : ['base']), ...HELPERS.map((h) => `db/${h}.plist`)]) assert.ok(!this.has(f), f + ' is still there');
    assert.ok(!this.running(), 'still running');
    assert.ok(!this.rule().rule.includes(ENTRY));
  }
  installed() {
    for (const f of ['bin/twindesk-unlockd', 'TwinDeskUnlock.bundle', 'jobs/org.twindesk.unlock.plist', 'group', 'base/undo.sh', ...HELPERS.map((h) => `db/${h}.plist`)]) assert.ok(this.has(f), f + ' is missing');
    assert.ok(this.running() && !this.has('.twindesk-unlock'));
    assert.ok(!this.rule().rule.includes(ENTRY));
  }
  end() { spawnSync(this.file('stub/pkill'), []); for (let i = 0; i < 50 && this.running(); i++) spawnSync('sleep', ['0.05']); fs.rmSync(this.top, { recursive: true, force: true }); }
}

const tests = [];
const test = (name, fn, rule) => tests.push([name, async () => { const m = new Mac(rule); try { await fn(m); } finally { m.end(); } }]);

for (const [what, rule] of [['Apple’s own rule', APPLE], ['another app’s entry', WITH]]) {
  test(`install, then undo, twice each: ${what} stays as it was`, async (m) => {
    await m.setup.install(); m.installed(); m.untouched();
    assert.strictEqual(fs.statSync(m.file('base/keys')).mode & 0o777, 0o700);
    for (const f of ['bin/twindesk-unlockd', 'TwinDeskUnlock.bundle/Contents/MacOS/TwinDeskUnlock']) assert.strictEqual(fs.statSync(m.file(f)).mode & 0o777, 0o755, f);
    assert.strictEqual(fs.statSync(m.file('jobs/org.twindesk.unlock.plist')).mode & 0o777, 0o644);
    fs.writeFileSync(m.file('base/keys/501.keys'), 'x\n');
    await m.setup.install(); m.installed(); m.untouched();
    assert.ok(m.has('base/keys/501.keys'), 'an update keeps the phones');
    await m.setup.remove(); m.clean(); m.untouched();
    assert.match(m.said, /as it was before TwinDesk/);
    await m.setup.remove(); m.clean(); m.untouched();
  }, rule);
}

test('undo with nothing ever installed changes nothing', async (m) => { await m.setup.remove(); m.clean(); m.untouched(); });

test('the installed undo.sh is the same script and works alone, the service hung and our entry in the rule', async (m) => {
  await m.setup.install();
  spawnSync('kill', ['-STOP', fs.readFileSync(m.file('pid'), 'utf8').trim()]);
  m.setRule(m.withEntry());
  const own = fs.readFileSync(m.file('base/undo.sh'), 'utf8');
  assert.strictEqual(own, fs.readFileSync(path.join(__dirname, '..', 'setup.sh'), 'utf8'));
  const r = m.sh(m.places(own));
  assert.strictEqual(r.status, 0, r.stderr);
  m.clean(); assert.deepStrictEqual(m.rule(), m.before);
});

for (const [what, rule] of [['Apple’s own rule', APPLE], ['another app’s entry', WITH]]) {
  test(`our entry left in, no service, no saved copy: only it goes (${what})`, async (m) => {
    m.setRule(m.withEntry());
    await m.setup.remove(); m.clean();
    assert.deepStrictEqual(m.rule(), { ...m.before, 'k-of-n': 1 });
  }, rule);
}
test('our entry in the rule more than once, or alone, or as one name: never a rule with nothing in it', async (m) => {
  m.setRule({ ...WITH, rule: [ENTRY, OTHER, ENTRY, OWN, ENTRY] });
  await m.setup.remove(); assert.deepStrictEqual(m.rule().rule, [OTHER, OWN]);
  for (const rule of [[ENTRY], ENTRY]) { m.setRule({ ...WITH, rule }); await m.setup.remove(); assert.deepStrictEqual(m.rule().rule, [OWN]); }
});

test('another app changed the rule after the install: its change stays, the saved copy too, to compare', async (m) => {
  await m.setup.install();
  const later = { ...WITH, rule: ['com.example.later', OTHER, OWN] };
  m.setRule(m.withEntry(later));
  await m.setup.remove(); m.clean(['base']);
  assert.deepStrictEqual(m.rule(), later);
  assert.match(m.said, /left alone/);
  assert.deepStrictEqual(fs.readdirSync(m.file('base')), ['rule-before.plist']);
  await m.setup.remove(); assert.deepStrictEqual(m.rule(), later);
  await m.setup.install(); m.installed(); await m.setup.remove(); m.clean(); // a new install saves the rule anew
});
test('another app took its own entry out, or changes the rule in the middle of ours: not lost', async (m) => {
  await m.setup.install();
  m.setRule({ ...APPLE, 'k-of-n': 1, rule: [ENTRY, OWN] });
  const during = { ...WITH, rule: [ENTRY, 'com.example.during', OWN] };
  m.setRule(during, 'during');
  await m.setup.remove(); m.clean(['base']);
  assert.deepStrictEqual(m.rule().rule, ['com.example.during', OWN]);
});
test('a rule of another kind is left alone', async (m) => {
  m.setRule({ class: 'user', group: 'admin' }); m.before = m.rule();
  await m.setup.install(); await m.setup.remove(); m.clean = null; m.untouched();
});

for (const [flag, why] of [['unreadable', /can't be read/], ['unwritable', /can't be taken out/]]) {
  test(`the rule is ${flag} with our entry in it: undo removes nothing, and says so`, async (m) => {
    await m.setup.install();
    spawnSync('kill', ['-STOP', fs.readFileSync(m.file('pid'), 'utf8').trim()]); // the service doesn't help
    m.setRule(m.withEntry()); m.touch(flag);
    await m.fails(m.setup.remove(), why);
    for (const f of ['bin/twindesk-unlockd', 'TwinDeskUnlock.bundle', 'jobs/org.twindesk.unlock.plist', 'base/undo.sh']) assert.ok(m.has(f), f);
    fs.rmSync(m.file(flag));
    await m.setup.remove(); m.clean(); assert.deepStrictEqual(m.rule(), m.before);
  });
}

// ---- what gets copied ----
test('each file changed, missing or a link: nothing is installed', async (m) => {
  const files = m.setup._sums().map(([, f]) => f);
  assert.strictEqual(files.length, 6);
  for (const f of files) {
    const at = `${m.src}/${f}`, good = fs.readFileSync(at);
    // Swapped after TwinDesk looked, before root copies: the administrator prompt is what waits here.
    const setup = new UnlockSetup({ dir: m.src, tool: m.setup.tool, admin: (cmd) => {
      const tmp = /install '([^']+)'/.exec(cmd)[1];
      fs.appendFileSync(`${tmp}/${f}`, 'x');
      return m.setup.admin(cmd);
    } });
    await m.fails(setup.install(), /isn't as TwinDesk made it/);
    const link = new UnlockSetup({ dir: m.src, tool: m.setup.tool, admin: (cmd) => {
      const t = `${/install '([^']+)'/.exec(cmd)[1]}/${f}`;
      fs.rmSync(t); fs.symlinkSync(at, t);
      return m.setup.admin(cmd);
    } });
    await m.fails(link.install(), /is missing/);
    fs.rmSync(at); await assert.rejects(m.setup.install()); fs.writeFileSync(at, good);
  }
  m.clean(); m.untouched();
});
test('right checksums but a broken signature: nothing is installed', async (m) => {
  fs.appendFileSync(`${m.src}/twindesk-unlockd`, 'x');
  const s = `${m.src}/files.sha256`;
  fs.writeFileSync(s, fs.readFileSync(s, 'utf8').replace(/^\w+(?=  twindesk-unlockd$)/m, crypto.createHash('sha256').update(fs.readFileSync(`${m.src}/twindesk-unlockd`)).digest('hex')));
  await m.fails(m.setup.install(), /signature/);
  m.clean(); m.untouched();
});
test('a checksum list that isn’t one never reaches the prompt', async (m) => {
  const s = `${m.src}/files.sha256`, good = fs.readFileSync(s, 'utf8');
  let asked = 0;
  const setup = new UnlockSetup({ dir: m.src, admin: async () => { asked += 1; } });
  for (const bad of ['', good.split('\n').slice(1).join('\n'), good.replace(/^\w+/, "$(id)'"), good.replace('setup.sh', '../setup.sh')]) { fs.writeFileSync(s, bad); await assert.rejects(setup.install()); }
  await assert.rejects(setup.approve("x'; id; '", 'p'));
  assert.strictEqual(asked, 0);
});

// ---- where it goes ----
test('a folder others can write, by its mode or an access list, or a link in its place: nothing is changed', async (m) => {
  const me = os.userInfo().username;
  for (const d of ['bin', 'jobs']) {
    fs.chmodSync(m.file(d), 0o775); await m.fails(m.setup.install(), /nothing was changed/); fs.chmodSync(m.file(d), 0o757); await m.fails(m.setup.install(), /nothing was changed/); fs.chmodSync(m.file(d), 0o755);
    execFileSync('chmod', ['+a', `${me} allow add_file,write`, m.file(d)]); await m.fails(m.setup.install(), /nothing was changed/); execFileSync('chmod', ['-N', m.file(d)]);
    execFileSync('chmod', ['+a', 'everyone deny delete', m.file(d)]); // macOS has these itself: fine, as the install at the end shows
  }
  fs.mkdirSync(m.file('elsewhere')); fs.writeFileSync(m.file('elsewhere/mine'), ''); fs.symlinkSync(m.file('elsewhere'), m.file('base'));
  await m.fails(m.setup.install(), /nothing was changed/);
  await m.setup.remove();
  assert.ok(m.has('elsewhere/mine') && !m.has('base'));
  m.untouched();
  await m.setup.install(); m.installed();
  execFileSync('chmod', ['-RN', m.file('bin'), m.file('jobs')]); // or this folder couldn't be deleted
});
test('a copy of this Mac’s real rule (only read): in and out leaves it as it was, whatever apps are in it', async (m) => {
  fs.writeFileSync(m.file(`db/${RIGHT}.plist`), execFileSync('security', ['authorizationdb', 'read', RIGHT], { stdio: ['ignore', 'pipe', 'ignore'] }));
  m.before = m.rule();
  await m.setup.install(); m.installed(); m.untouched();
  m.setRule(m.withEntry());
  await m.setup.remove(); m.clean(); assert.deepStrictEqual(m.rule(), m.before);
});
test('links where our files go are replaced, not followed', async (m) => {
  fs.writeFileSync(m.file('victim'), 'v'); fs.mkdirSync(m.file('victimdir')); fs.writeFileSync(m.file('victimdir/f'), 'v');
  fs.symlinkSync(m.file('victim'), m.file('bin/twindesk-unlockd')); fs.symlinkSync(m.file('victimdir'), m.file('TwinDeskUnlock.bundle')); fs.symlinkSync(m.file('victim'), m.file('jobs/org.twindesk.unlock.plist'));
  await m.setup.install(); m.installed();
  assert.ok(fs.lstatSync(m.file('TwinDeskUnlock.bundle')).isDirectory() && fs.lstatSync(m.file('bin/twindesk-unlockd')).isFile());
  await m.setup.remove(); m.clean();
  assert.strictEqual(fs.readFileSync(m.file('victim'), 'utf8') + fs.readFileSync(m.file('victimdir/f'), 'utf8'), 'vv');
});
test('a group of our name with people in it is made anew', async (m) => {
  m.touch('group', 'someone'); await m.setup.install();
  assert.strictEqual(fs.readFileSync(m.file('group'), 'utf8').trim(), 'empty');
});

// ---- when it goes wrong ----
for (const flag of ['fail-start', 'fail-newgroup']) {
  test(`install with ${flag}: everything out again, an earlier install’s phones kept`, async (m) => {
    m.touch(flag); await m.fails(m.setup.install(), /wasn't installed/); assert.ok(!m.has('bin/twindesk-unlockd') && !m.has('TwinDeskUnlock.bundle')); m.untouched();
    fs.rmSync(m.file(flag)); await m.setup.install(); m.installed();
    fs.writeFileSync(m.file('base/keys/501.keys'), 'x\n'); m.touch(flag);
    await m.fails(m.setup.install(), /wasn't installed/);
    assert.ok(m.has('base/keys/501.keys') && !m.running()); m.untouched();
    fs.rmSync(m.file(flag)); await m.setup.remove(); m.clean();
  });
}
test('two at once: the second says so and changes nothing', async (m) => {
  const slow = m.places(m.setup._text()).replace('main "$@"', () => 'begin; sleep 3; finish');
  const p = require('child_process').spawn('/bin/sh', ['-c', slow]);
  while (!m.has('.twindesk-unlock/pid')) await sleep(20);
  await m.fails(m.setup.install(), /Another TwinDesk setup is running/);
  await new Promise((r) => p.on('exit', r));
  await m.setup.install(); m.installed();
});
test('a killed run’s lock, its number another shell’s by now: in the way for 10 minutes at most', async (m) => {
  const p = require('child_process').spawn('/bin/sh', ['-c', 'sleep 60; :']);
  fs.mkdirSync(m.file('.twindesk-unlock')); fs.writeFileSync(m.file('.twindesk-unlock/pid'), p.pid + '\n');
  await m.fails(m.setup.remove(), /Another/);
  const old = Date.now() / 1000 - 700; fs.utimesSync(m.file('.twindesk-unlock'), old, old);
  await m.setup.remove(); m.clean(); p.kill();
});
test('undo right after a phone’s yes, the service alive or killed and only its guard left', async (m) => {
  for (const killed of [false, true]) {
    await m.setup.install();
    const phone = S.newKey(); fs.writeFileSync(m.file(`base/keys/${process.getuid()}.keys`), S.line(phone) + '\n', { mode: 0o600 });
    m.touch('locked');
    const c = await S.connect(m.file('run/app.sock')); const r = await S.yes(c, phone.privateKey); c.end();
    assert.ok(r.ok, r.error); assert.ok(m.rule().rule.includes(ENTRY));
    if (killed) spawnSync('kill', ['-KILL', fs.readFileSync(m.file('pid'), 'utf8').trim()]);
    await m.setup.remove(); m.clean(); assert.deepStrictEqual(m.rule(), m.before);
  }
});

// Killed before its nth command, at many places: what is left is safe, and running either again puts it right.
const killedAt = (n) => `set -T; __n=0; trap '__n=$((__n+1)); [ $__n != ${n} ] || kill -KILL $$' DEBUG\n`;
for (const what of ['install', 'undo', 'undo with our entry in']) {
  test(`stopped halfway: ${what}`, async (m) => {
    let cmd = '';
    const grab = async () => { const s = new UnlockSetup({ dir: m.src, tool: m.setup.tool, admin: async (c) => { cmd = c; } }); await (what === 'install' ? s.install() : s.remove()); };
    let killed = 0;
    // Steps grow, so that both the checks at the start and the last removals are met.
    for (let n = 5, done = false; !done; n = Math.ceil(n * 1.12)) {
      await grab();
      if (what === 'install') cmd = cmd.replace(/install '[^']+'/, `install '${m.src}'`); // the temporary copy is gone by now
      else { await m.setup.install(); if (what.endsWith('in')) m.setRule(m.withEntry()); }
      const r = spawnSync('/bin/bash', ['--posix', '-c', killedAt(n) + m.places(cmd)], { encoding: 'utf8', timeout: 90000 });
      done = r.signal !== 'SIGKILL';
      if (done) { assert.strictEqual(r.status, 0, r.stderr); break; }
      killed += 1;
      const now = m.rule().rule;
      assert.deepStrictEqual(now.filter((x) => x !== ENTRY), m.before.rule, `at ${n}`);
      if (now.includes(ENTRY)) assert.ok(what.endsWith('in') && m.has('bin/twindesk-unlockd') && m.has('TwinDeskUnlock.bundle'), `at ${n}: files go only after the entry`);
      if (killed % 2) { await m.setup.install(); m.installed(); }
      await m.setup.remove(); m.clean();
      assert.deepStrictEqual(m.rule(), m.before, `at ${n}`);
    }
    assert.ok(killed > 15, `only ${killed} places`);
    console.log(`      killed at ${killed} places`);
  });
}

(async () => {
  let bad = 0;
  const only = process.argv[2];
  const list = tests.filter(([n]) => !only || n.includes(only));
  for (const [name, fn] of list) {
    try { await fn(); console.log('ok    ' + name); } catch (e) { bad += 1; console.log('FAIL  ' + name + '\n' + (e.stack || e)); }
  }
  console.log(`${list.length - bad} of ${list.length} passed`);
  process.exit(bad ? 1 : 0);
})();
