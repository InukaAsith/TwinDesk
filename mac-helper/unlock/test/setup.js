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
const { spawn, spawnSync, execFileSync } = require('child_process');
const S = require('./signer.js');
const { UnlockSetup, asAdmin } = require('../../../mac/unlock-setup.js');

const OUT = path.join(__dirname, '..', '..', '.build', 'unlock-test');
const RIGHT = 'system.login.screensaver', ENTRY = 'org.twindesk.unlock', OWN = 'use-login-window-ui', OTHER = 'com.example.other.AuthorizationPlugin.remote';
const APPLE = { class: 'rule', comment: 'Apple’s “own” <rule> & more', rule: [OWN], version: 1 };
const WITH = { class: 'rule', comment: 'Apple’s', 'k-of-n': 1, rule: [OTHER, OWN], version: 1 };
const HELPERS = [ENTRY, ENTRY + '.ask', ENTRY + '.member'];
const HEAD = 'account TEST-ACCOUNT\n'; // whose a key file is (service/Keys.swift)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = ({ created, modified, ...r }) => r;

const STUBS = {
  id: 'echo 0',
  perl: '[ ! -f "$TOP/no-perl" ] || exit 127; exec /usr/bin/perl "$@"',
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
  dseditgroup: 'case "$2" in create) [ ! -f "$TOP/fail-newgroup" ] && [ ! -f "$TOP/group" ] && echo empty > "$TOP/group" ;; delete) [ ! -f "$TOP/fail-delgroup" ] && rm "$TOP/group" ;; esac',
  launchctl: `alive() { [ -f "$TOP/pid" ] && kill -0 "$(cat "$TOP/pid")" 2>/dev/null; }
case "$1" in
  bootstrap) [ -f "$3" ] && [ ! -f "$TOP/fail-start" ] || exit 5; alive && exit 5
    if [ -f "$TOP/no-rules" ]; then # a service that starts, but whose rules don't get in
      mkdir -p "$TOP/run"; nohup /usr/bin/perl -MIO::Socket::UNIX -e 'IO::Socket::UNIX->new(Local => $ARGV[0], Listen => 1) or die; sleep 60' "$TOP/run/app.sock" >/dev/null 2>&1 &
      echo $! > "$TOP/pid"; exit 0
    fi
    TD_ROOT="$TOP" nohup "$TOP/bin/twindesk-unlockd" >/dev/null 2>>"$TOP/log" & echo $! > "$TOP/pid" ;;
  bootout) alive || exit 3; kill -TERM "$(cat "$TOP/pid")" ;;
  print) alive ;;
esac`,
  pgrep: 'ps -axo pid=,command= | grep -F " $TOP/bin/twindesk-unlockd" | grep -v grep | awk \'{print $1}\' | grep .',
  pkill: 'for p in $(pgrep); do kill -KILL "$p"; done',
};

const PLACES = /# ---- places[^\n]*\n[\s\S]*?# ---- end of places ----\n/;
class Mac {
  constructor(rule = WITH) {
    this.top = fs.mkdtempSync('/tmp/tdu-');
    for (const d of ['db', 'bin', 'jobs', 'stub', 'root', 'lib']) fs.mkdirSync(this.top + '/' + d);
    this.waits = { undo: 60, install: 10 };
    for (const [n, body] of Object.entries(STUBS)) fs.writeFileSync(`${this.top}/stub/${n}`, `#!/bin/sh\nTOP='${this.top}'; export TOP\nPATH="$TOP/stub:/usr/bin:/bin"\n${body}\n`, { mode: 0o755 });
    this.src = this.top + '/src';
    fs.cpSync(OUT, this.src, { recursive: true });
    this.setRule(rule);
    this.before = this.rule();
    this.setup = this.with({});
  }
  with(o) { return new UnlockSetup({ dir: this.src, tool: this.file('bin/twindesk-unlockd'), undo: this.file('base/undo.sh'), top: this.top, owner: process.getuid(), admin: (cmd) => this.admin(cmd), ...o }); }
  // Stands in for the administrator prompt.
  async admin(cmd, env) {
    this.cmd = cmd;
    this.ownCopy = !PLACES.test(cmd);
    if (this.ownCopy) this.placeUndo();
    const r = this.sh(this.ownCopy ? cmd : this.places(cmd), env);
    if (r.status) throw new Error(r.stderr.trim());
    this.said = r.stdout.trim();
    return this.said;
  }
  // The installed undo.sh with the stand-ins in it: as it is, it would look at this Mac.
  placeUndo() { const f = this.file('base/undo.sh'), t = fs.readFileSync(f, 'utf8'); if (PLACES.test(t)) fs.writeFileSync(f, this.places(t)); }
  places(text) {
    assert.ok(PLACES.test(text));
    return text.replace(PLACES, () => `PATH=${this.top}/stub:/usr/bin:/bin:/usr/sbin:/sbin\nLIB=${this.top}/lib\nBASE=${this.top}/base\nTOOLS=${this.top}/bin\nPLUGINS=${this.top}\nJOBS=${this.top}/jobs\nRUN=${this.top}/run\nOWNER=${process.getuid()}\nHOMES=${this.top}/root\nUNDO_WAIT=${this.waits.undo}\nINSTALL_WAIT=${this.waits.install}\n`);
  }
  sh(text, env = process.env) { return spawnSync('/bin/sh', ['-c', text], { encoding: 'utf8', timeout: 90000, env }); }
  get work() { return fs.readdirSync(this.file('root')); }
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
    for (const f of ['bin/twindesk-unlockd', 'TwinDeskUnlock.bundle', 'jobs/org.twindesk.unlock.plist', 'run', 'group', ...(extra.includes('base') ? [] : ['base']), ...HELPERS.slice(1).map((h) => `db/${h}.plist`)]) assert.ok(!this.has(f), f + ' is still there');
    if (this.has(`db/${ENTRY}.plist`)) assert.strictEqual(this.rule(ENTRY).class, 'deny');
    assert.deepStrictEqual(this.work, []);
    assert.ok(!this.running(), 'still running');
    assert.ok(!this.rule().rule.includes(ENTRY));
  }
  installed() {
    for (const f of ['bin/twindesk-unlockd', 'TwinDeskUnlock.bundle', 'jobs/org.twindesk.unlock.plist', 'group', 'base/undo.sh', ...HELPERS.map((h) => `db/${h}.plist`)]) assert.ok(this.has(f), f + ' is missing');
    assert.ok(this.running()); assert.deepStrictEqual(this.work, []);
    assert.strictEqual(this.rule(ENTRY).class, 'rule');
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

test('undo with nothing ever installed changes nothing', async (m) => { await m.setup.remove(); m.clean(); m.untouched(); assert.ok(!m.has('writes')); });

test('the installed undo.sh is the same script and works alone, the service hung and our entry in the rule', async (m) => {
  await m.setup.install();
  spawnSync('kill', ['-STOP', fs.readFileSync(m.file('pid'), 'utf8').trim()]);
  m.setRule(m.withEntry());
  const own = fs.readFileSync(m.file('base/undo.sh'), 'utf8');
  assert.strictEqual(own, fs.readFileSync(path.join(__dirname, '..', 'setup.sh'), 'utf8'));
  m.placeUndo();
  const r = m.sh(`exec /bin/sh '${m.file('base/undo.sh')}'`);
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
    const setup = m.with({ admin: (cmd) => {
      const tmp = /'install' '([^']+)'/.exec(cmd)[1];
      fs.appendFileSync(`${tmp}/${f}`, 'x');
      return m.setup.admin(cmd);
    } });
    await m.fails(setup.install(), /isn't as TwinDesk made it/);
    const link = m.with({ admin: (cmd) => {
      const t = `${/'install' '([^']+)'/.exec(cmd)[1]}/${f}`;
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
  const setup = m.with({ admin: async () => { asked += 1; } });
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
// Another setup that has the lock, in a shell of its own, at a command that goes on until the file "release" is there.
// It returns once that command runs: one still being started would be missed by a kill of the group.
async function holder(m) {
  for (const f of ['at-it', 'release', 'ended']) fs.rmSync(m.file(f), { force: true });
  const slow = `/usr/bin/perl -e 'sub mark { open my $f, ">", "${m.top}/$_[0]" } mark("at-it"); for (1..1200) { last if -e "${m.top}/release"; select undef, undef, undef, 0.05 } mark("ended")'`;
  const p = spawn('/bin/sh', ['-c', m.places(m.setup._text()).replace('main "$@"', () => `begin install; ${slow}; finish`), 'setup.sh', 'clean'], { detached: true, stdio: 'ignore' });
  p.gone = new Promise((r) => p.on('exit', r));
  while (!m.has('at-it')) { assert.strictEqual(p.exitCode, null, 'no lock'); await sleep(20); }
  p.releaseIn = (secs) => spawn('/bin/sh', ['-c', `sleep ${secs}; : > '${m.file('release')}'`], { stdio: 'ignore' });
  p.killAll = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } };
  return p;
}
for (const flag of ['', 'no-perl']) {
  test(`two at once: a second install says so and changes nothing, undo waits ${flag}`, async (m) => {
    if (flag) m.touch(flag);
    const p = await holder(m);
    try {
      m.waits.install = 1;
      await m.fails(m.setup.install(), /Another TwinDesk setup is running/);
      assert.ok(!m.has('ended') && !m.has('base') && !m.has('writes')); assert.strictEqual(m.work.length, 1);
      p.releaseIn(2);
      await m.setup.remove(); assert.ok(m.has('ended'), 'undo waited'); assert.strictEqual(m.work.length, 0);
      await p.gone;
      await m.setup.install(); m.installed();
    } finally { p.killAll(); }
  });
}
test('a run is killed, the command it was at goes on: the next install waits for that, then works', async (m) => {
  const p = await holder(m);
  try {
    p.kill('SIGKILL'); await p.gone; // only the shell
    assert.strictEqual(m.work.length, 1);
    p.releaseIn(2);
    await m.setup.install(); assert.ok(m.has('ended'), 'install waited'); m.installed();
  } finally { p.killAll(); }
});
test('a run, or what a killed one left, hangs: install says so in the end, undo goes on', async (m) => {
  await m.setup.install(); m.installed();
  Object.assign(m.waits, { undo: 2, install: 1 });
  for (const killed of [false, true]) {
    const p = await holder(m);
    try {
      if (killed) { p.kill('SIGKILL'); await p.gone; }
      await m.fails(m.setup.install(), /Another TwinDesk setup is running/);
      m.setRule(m.withEntry());
      await m.setup.remove(); assert.ok(!m.has('ended')); assert.strictEqual(m.work.length, 1); // that run's own
      assert.deepStrictEqual(m.rule(), m.before); assert.ok(!m.has('bin/twindesk-unlockd'));
    } finally { p.killAll(); }
    m.waits.undo = 60; await m.setup.remove(); m.clean(); m.waits.undo = 2;
  }
});

// ---- undo must always work ----
test('/Library/Application Support that others can write: install refuses, undo takes everything out', async (m) => {
  const me = os.userInfo().username;
  for (const [open, shut] of [[['775'], ['755']], [['757'], ['755']], [['+a', `${me} allow add_file,delete_child`], ['-N']]]) {
    await m.setup.install(); m.setRule(m.withEntry());
    execFileSync('chmod', [...open, m.file('lib')]); // (the add-on's stand-in folder is above it, so first this one alone)
    await m.fails(m.setup.install(), /lib isn't the system's own: nothing was changed/);
    execFileSync('chmod', [...open, m.top]);
    await m.setup.remove();
    assert.ok(!m.ownCopy, 'its undo.sh could be anybody’s');
    m.clean(); assert.deepStrictEqual(m.rule(), m.before);
    for (const d of [m.top, m.file('lib')]) execFileSync('chmod', [...shut, d]);
  }
});
test('no lock screen rule at all: undo goes on, install refuses', async (m) => {
  await m.setup.install();
  spawnSync('kill', ['-STOP', fs.readFileSync(m.file('pid'), 'utf8').trim()]);
  fs.rmSync(m.file(`db/${RIGHT}.plist`));
  await m.setup.remove();
  assert.ok(!m.has(`db/${RIGHT}.plist`) && !m.has('bin/twindesk-unlockd') && !m.has('TwinDeskUnlock.bundle') && !m.running());
  await m.fails(m.setup.install(), /can't be read: nothing was changed/);
});
test('undo that didn’t work keeps undo.sh to run again, and then it goes', async (m) => {
  await m.setup.install();
  m.touch('fail-delgroup');
  await m.fails(m.setup.remove(), /Run this again/);
  assert.ok(m.has('base/undo.sh') && m.has('base/rule-before.plist'));
  fs.rmSync(m.file('fail-delgroup'));
  const r = m.sh(`exec /bin/sh '${m.file('base/undo.sh')}'`);
  assert.strictEqual(r.status, 0, r.stderr); m.clean(); m.untouched();
});
test('undo from the app runs root’s own undo.sh, this app’s only when that one can’t be trusted', async (m) => {
  const f = m.file('base/undo.sh');
  await m.setup.install(); await m.setup.remove(); assert.ok(m.ownCopy); m.clean();
  for (const spoil of [() => fs.chmodSync(f, 0o666), () => execFileSync('chmod', ['+a', 'everyone allow write', f]), () => { fs.renameSync(f, m.file('u')); fs.symlinkSync(m.file('u'), f); }, () => fs.rmSync(f), () => fs.chmodSync(m.file('base'), 0o775)]) {
    await m.setup.install(); spoil();
    await m.setup.remove(); assert.ok(!m.ownCopy); m.clean(); m.untouched();
  }
  await m.setup.install();
  await m.with({ owner: process.getuid() + 1 }).remove(); assert.ok(!m.ownCopy);
});
test('our name stays taken by a rule that says no, whatever was there; an install puts ours in its place', async (m) => {
  await m.setup.install(); await m.setup.remove();
  assert.strictEqual(m.rule(ENTRY).class, 'deny');
  const s = spawnSync('/bin/sh', ['-c', m.places(m.setup._text()), 'setup.sh', 'clean', 'status'], { encoding: 'utf8' });
  assert.match(s.stdout, /always no/); assert.match(s.stdout, /has no TwinDesk entry/);
  m.setRule({ class: 'allow' }, `db/${ENTRY}.plist`);
  await m.setup.remove(); assert.strictEqual(m.rule(ENTRY).class, 'deny');
  m.touch('no-rules'); await m.fails(m.setup.install(), /didn't start/); m.clean(['base']); fs.rmSync(m.file('no-rules')); // the no isn't taken for ours
  await m.setup.install(); m.installed(); await m.setup.remove(); m.clean();
});

// ---- the environment it is started in ----
test('exported functions and variables of whoever starts it don’t reach root’s commands', async (m) => {
  const hit = m.file('hijacked');
  const env = { ...process.env, ENV: m.file('rc'), BASH_ENV: m.file('rc'), PERL5OPT: '-Mnothere' };
  fs.writeFileSync(m.file('rc'), `echo rc >> '${hit}'\n`);
  for (const n of ['mkdir', 'rm', 'mktemp', 'id', 'stat', 'security', 'env', 'exec', 'shift', 'export', 'unset', 'trap', 'umask', '[', 'echo', 'cd', 'main', 'say']) env[`BASH_FUNC_${n}%%`] = `() { builtin echo ${n} >> '${hit}'; }`;
  assert.ok(m.sh('mkdir x', env) && fs.readFileSync(hit, 'utf8').includes('mkdir'), 'control: they would'); fs.rmSync(hit);
  // The commands the app gives to the prompt.
  const setup = m.with({ admin: (cmd) => m.admin(cmd, env) });
  await setup.install(); m.installed(); await setup.remove(); assert.ok(m.ownCopy); m.clean();
  m.setRule(m.withEntry()); await setup.remove(); assert.ok(!m.ownCopy);
  assert.ok(!m.has('hijacked'), 'from the app: ' + (m.has('hijacked') && fs.readFileSync(hit, 'utf8')));
  // As a file, by hand.
  for (const args of [['/bin/sh'], ['/bin/bash', '--norc']]) {
    await m.setup.install(); m.placeUndo(); m.setRule(m.withEntry());
    const r = spawnSync(args[0], [...args.slice(1), m.file('base/undo.sh')], { encoding: 'utf8', env: { ...env, ENV: '', BASH_ENV: '' } });
    assert.strictEqual(r.status, 0, r.stderr); m.clean();
    assert.ok(!m.has('hijacked'), args[0] + ': ' + (m.has('hijacked') && fs.readFileSync(hit, 'utf8')));
  }
});
test('the administrator prompt itself gets a small environment of its own', async () => {
  process.env['BASH_FUNC_mkdir%%'] = '() { :; }';
  try {
    let got;
    await asAdmin('true', 'p', (bin, args, o, cb) => { got = [bin, Object.keys(o.env).sort(), o.env.PATH]; cb(null, '', ''); });
    assert.deepStrictEqual(got, ['/usr/bin/osascript', ['HOME', 'LANG', 'LOGNAME', 'PATH', 'USER'], '/usr/bin:/bin:/usr/sbin:/sbin']);
  } finally { delete process.env['BASH_FUNC_mkdir%%']; }
});

test('undo right after a phone’s yes, the service alive or killed and only its guard left', async (m) => {
  for (const killed of [false, true]) {
    await m.setup.install();
    const phone = S.newKey(); fs.writeFileSync(m.file(`base/keys/${process.getuid()}.keys`), HEAD + S.line(phone) + '\n', { mode: 0o600 });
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
    let killed = 0;
    // Steps grow, so that both the checks at the start and the last removals are met.
    for (let n = 5, done = false; !done; n = Math.ceil(n * 1.12)) {
      if (what !== 'install') { await m.setup.install(); if (what.endsWith('in')) m.setRule(m.withEntry()); }
      let r;
      const s = m.with({ undo: '/nonexistent', admin: async (cmd) => { r = spawnSync('/bin/sh', ['-c', m.places(cmd)], { encoding: 'utf8', timeout: 90000 }); } });
      const text = s._text(); s._text = () => killedAt(n) + text;
      await (what === 'install' ? s.install() : s.remove());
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

// Each test has a Mac (a folder) of its own, so a few run at a time, each in a process of its own:
//   node setup.js [part of a name]     SETUP_JOBS=1 for one at a time
async function one(i) {
  const [name, fn] = tests[i];
  try { await fn(); console.log('ok    ' + name); } catch (e) { console.log('FAIL  ' + name + '\n' + (e.stack || e)); process.exitCode = 1; }
}
async function all(only) {
  const list = tests.map(([n], i) => i).filter((i) => !only || tests[i][0].includes(only));
  const queue = [...list].reverse(); // the long ones are the last
  let good = 0;
  const work = async () => {
    while (queue.length) {
      const p = spawn(process.execPath, [__filename, '--one', String(queue.shift())], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = ''; p.stdout.on('data', (d) => { out += d; });
      const [code, sig] = await new Promise((r) => p.on('close', (...a) => r(a)));
      process.stdout.write(out);
      if (code === 0 && /^ok /m.test(out)) good += 1; else if (!/^FAIL/m.test(out)) console.log(`FAIL  a test ended without a result (${sig || code})`);
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.SETUP_JOBS) || Math.min(4, os.cpus().length) }, work));
  console.log(`${good} of ${list.length} passed`);
  process.exit(list.length && good === list.length ? 0 : 1);
}
if (process.argv[2] === '--one') one(Number(process.argv[3])).then(() => process.exit()); else all(process.argv[2]);
