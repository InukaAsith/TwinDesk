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

if (process.platform === 'win32') { console.log('fullkvm-install-appimage: skipped (needs sh)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullkvm-install-'));
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
for (const [name, body] of [['systemctl', 'exit 0'], ['id', '[ "$1" = -u ] && echo 0 || exit 0']]) {
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}
const script = fs.readFileSync(path.join(__dirname, '..', '..', 'linux', 'fullkvm', 'install.sh'), 'utf8')
  .replace('LIB=/usr/local/lib/twindesk', `LIB=${dir}/lib`)
  .replace('UNIT=/etc/systemd/system/twindesk-fullkvm.service', `UNIT=${dir}/unit.service`)
  .replace('CONF_DIR=/etc/twindesk', `CONF_DIR=${dir}/etc`)
  .replace('[ -e /etc/NIXOS ]', 'false');
const sh = path.join(dir, 'install.sh');
fs.writeFileSync(sh, script);
const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
const run = (...args) => execFileSync('sh', [sh, ...args], { env, encoding: 'utf8' });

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

// One that unpacks: run from there, nothing unpacked at each start, no copy of the AppImage kept
fs.writeFileSync(appimage, `#!/bin/sh
[ "$1" = --appimage-extract ] || exit 1
mkdir -p squashfs-root/resources/app/linux/fullkvm
: > squashfs-root/resources/app/linux/fullkvm/service.js
printf '#!/bin/sh\\n' > squashfs-root/twindesk; chmod 700 squashfs-root/twindesk squashfs-root
`, { mode: 0o755 });
run('install', 'simple', appimage, '@APPDIR', path.join(dir, 'cfg'));
run('install', 'simple', appimage, '@APPDIR', path.join(dir, 'cfg')); // again, over the last one
unit = fs.readFileSync(path.join(dir, 'unit.service'), 'utf8');
assert.match(unit, new RegExp(`ExecStart=${dir}/lib/runtime/twindesk ${dir}/lib/fullkvm-boot.js`), unit);
assert.doesNotMatch(unit, /APPIMAGE_EXTRACT_AND_RUN/);
assert.ok(!fs.existsSync(path.join(dir, 'lib', 'TwinDesk-FullKVM.AppImage')) && !fs.existsSync(path.join(dir, 'lib', 'squashfs-root')));
assert.strictEqual(fs.statSync(path.join(dir, 'lib', 'runtime')).mode & 0o777, 0o755);
assert.ok(fs.readFileSync(path.join(dir, 'lib', 'fullkvm-boot.js'), 'utf8').includes(`"${dir}/lib/runtime/resources/app"`));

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

fs.rmSync(dir, { recursive: true, force: true });
console.log('fullkvm-install-appimage: ok');
