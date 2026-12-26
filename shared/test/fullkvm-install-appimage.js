// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/fullkvm/install.sh install: an AppImage whose file has no .AppImage (an AppImage manager
// renamed it) is still copied out and run as one, because the app says @APPDIR (#510); a runtime
// that can't start isn't restarted forever. Run with its folders in a temporary one and systemctl,
// id stubbed.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const hash = (data) => require('crypto').createHash('sha256').update(data).digest('hex');

if (process.platform === 'win32') { console.log('fullkvm-install-appimage: skipped (needs sh)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullkvm-install-'));
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
const ctl = `echo "$1" >> "$TEST_DIR/actions"
case "$1" in
  stop) rm -f "$TEST_DIR/socket" ;;
  restart)
    if [ -e "$TEST_DIR/fail" ]; then rm "$TEST_DIR/fail"; exit 1; fi
    if [ ! -e "$TEST_DIR/no-socket" ]; then touch "$TEST_DIR/socket"; fi ;;
esac
exit 0`;
for (const [name, body] of [['systemctl', ctl], ['id', '[ "$1" = -u ] && echo 0 || exit 0'], ['sleep', 'exit 0'], ['selinuxenabled', 'exit 1']]) {
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}
if (process.platform === 'darwin') {
  fs.writeFileSync(path.join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sha256sum'), '#!/bin/sh\nexec shasum -a 256\n', { mode: 0o755 });
}
const script = fs.readFileSync(path.join(__dirname, '..', '..', 'linux', 'fullkvm', 'install.sh'), 'utf8')
  .replace('LIB=/usr/local/lib/twindesk', `LIB=${dir}/lib`)
  .replace('UNIT=/etc/systemd/system/twindesk-fullkvm.service', `UNIT=${dir}/unit.service`)
  .replace('CONF_DIR=/etc/twindesk', `CONF_DIR=${dir}/etc`)
  .replace('MACHINE=/var/lib/twindesk', `MACHINE=${dir}/machine`)
  .replace('[ -S /run/twindesk/kvm.sock ]', `[ -e ${dir}/socket ]`)
  .replace('[ -e /etc/NIXOS ]', 'false');
const sh = path.join(dir, 'install.sh');
fs.writeFileSync(sh, script);
const env = { ...process.env, TEST_DIR: dir, PATH: `${bin}:${process.env.PATH}` };
const run = (...args) => execFileSync('sh', [sh, ...args], { env, encoding: 'utf8', stdio: 'pipe' });

// Renamed AppImage ("TwinDesk", no extension), as the app passes it: @APPDIR
const appimage = path.join(dir, 'TwinDesk');
fs.writeFileSync(appimage, '#!/bin/sh\n', { mode: 0o755 });
run('install', 'simple', appimage, '@APPDIR', path.join(dir, 'cfg'));
let unit = fs.readFileSync(path.join(dir, 'unit.service'), 'utf8');
assert.match(unit, new RegExp(`ExecStart=${dir}/lib/TwinDesk-FullKVM\\.AppImage `), unit);
assert.match(unit, /APPIMAGE_EXTRACT_AND_RUN=1/);
assert.match(unit, /StartLimitBurst=10/);
assert.ok(fs.existsSync(path.join(dir, 'lib', 'TwinDesk-FullKVM.AppImage')));
assert.match(fs.readFileSync(path.join(dir, 'lib', 'fullkvm-boot.js'), 'utf8'), /process\.env\.APPDIR/);

// A bad download must leave the legacy, unextracted service running.
const actions = () => fs.readFileSync(path.join(dir, 'actions'), 'utf8');
const before = actions();
const update = (expected = hash('{}')) => run('update', appimage, '@APPDIR', expected);
assert.throws(update, /could not unpack/);
assert.strictEqual(actions(), before);
assert.ok(fs.existsSync(path.join(dir, 'lib', 'TwinDesk-FullKVM.AppImage')));

// One that unpacks: run from there, nothing unpacked at each start, no copy of the AppImage kept
fs.writeFileSync(appimage, `#!/bin/sh
[ "$1" = --appimage-extract ] || exit 1
mkdir -p squashfs-root/resources/app/linux/fullkvm
mkdir -p squashfs-root/resources/app/linux-helper/bin
printf '{}' > squashfs-root/resources/app/linux/package.json
: > squashfs-root/resources/app/linux/fullkvm/service.js
echo "$BUILD" > squashfs-root/resources/app/linux-helper/bin/macshare-linuxhelper-multi
chmod 755 squashfs-root/resources/app/linux-helper/bin/macshare-linuxhelper-multi
printf '#!/bin/sh\\n' > squashfs-root/twindesk; chmod 700 squashfs-root/twindesk squashfs-root
`, { mode: 0o755 });
env.BUILD = 'first';
assert.throws(() => update(hash('other build')), /package changed/);
assert.strictEqual(actions(), before);
update(); // migrate the legacy single-file service
assert.ok(!fs.existsSync(path.join(dir, 'lib', 'TwinDesk-FullKVM.AppImage')));
run('install', 'simple', appimage, '@APPDIR', path.join(dir, 'cfg')); // again, over the last one
unit = fs.readFileSync(path.join(dir, 'unit.service'), 'utf8');
assert.match(unit, new RegExp(`ExecStart=${dir}/lib/runtime/twindesk ${dir}/lib/fullkvm-boot.js`), unit);
assert.doesNotMatch(unit, /APPIMAGE_EXTRACT_AND_RUN/);
assert.ok(!fs.existsSync(path.join(dir, 'lib', 'TwinDesk-FullKVM.AppImage')) && !fs.existsSync(path.join(dir, 'lib', 'squashfs-root')));
assert.strictEqual(fs.statSync(path.join(dir, 'lib', 'runtime')).mode & 0o777, 0o755);
assert.ok(fs.readFileSync(path.join(dir, 'lib', 'fullkvm-boot.js'), 'utf8').includes(`"${dir}/lib/runtime/resources/app"`));

// Update in Always mode. No access to the user's config, or re-enrolment of a phone.
const keep = { 'etc/fullkvm.json': '{"mode":"system","extra":true}', 'machine/pairing.json': 'paired', 'etc/unlock/1000.keys': 'enrolled' };
for (const [file, value] of Object.entries(keep)) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), value);
}
const binary = path.join(dir, 'lib/runtime/resources/app/linux-helper/bin/macshare-linuxhelper-multi');
const build = () => fs.readFileSync(binary, 'utf8').trim();
assert.strictEqual(build(), 'first');
env.BUILD = 'second';
update();
assert.strictEqual(build(), 'second');
assert.strictEqual(fs.readFileSync(path.join(dir, 'unit.service'), 'utf8'), unit);
env.BUILD = 'bad';
for (const fault of ['fail', 'no-socket']) {
  fs.writeFileSync(path.join(dir, fault), '');
  assert.throws(update);
  fs.rmSync(path.join(dir, fault), { force: true });
  assert.strictEqual(build(), 'second', 'rollback ' + fault);
  assert.ok(actions().endsWith('daemon-reload\nrestart\n'));
}
for (const [file, value] of Object.entries(keep)) assert.strictEqual(fs.readFileSync(path.join(dir, file), 'utf8'), value);
assert.ok(!fs.readdirSync(path.join(dir, 'lib')).some((file) => file.startsWith('.update.')));

// Not an AppImage: the Electron binary and the app's folder, as they are
const app = path.join(dir, 'app');
fs.mkdirSync(path.join(app, 'linux', 'fullkvm'), { recursive: true });
fs.writeFileSync(path.join(app, 'linux', 'fullkvm', 'service.js'), '');
const electron = path.join(dir, 'electron');
fs.writeFileSync(electron, '#!/bin/sh\n', { mode: 0o755 });
run('install', 'simple', electron, app, path.join(dir, 'cfg'));
unit = fs.readFileSync(path.join(dir, 'unit.service'), 'utf8');
assert.match(unit, new RegExp(`ExecStart=${electron} `));
assert.doesNotMatch(unit, /APPIMAGE_EXTRACT_AND_RUN/);

// Optional local packaging check, using a trusted Full KVM AppImage in the same sandbox.
if (process.argv[2] === '--appimage') {
  run('update', path.resolve(process.argv[3]), '@APPDIR', hash(fs.readFileSync(path.join(__dirname, '../../linux/package.json'))));
  const root = path.join(dir, 'lib/runtime/resources/app');
  assert.ok(fs.statSync(binary).size > 0);
  assert.ok(fs.existsSync(path.join(root, 'linux/fullkvm/service.js')));
  assert.strictEqual(require(path.join(root, 'linux/package.json')).version, require(path.join(root, 'package.json')).version);
  console.log('AppImage service version:', require(path.join(root, 'package.json')).version);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log('fullkvm-install-appimage: ok');
