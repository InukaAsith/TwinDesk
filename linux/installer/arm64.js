// Native Linux ARM64 packaging for Ubuntu 24.04.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const RUNTIME_SHA256 = '00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444';
const UPSTREAM_EPOCH = 1794715831;

const depends = [
  'libc6 (>= 2.39)', 'libgcc-s1', 'libglib2.0-0t64', 'libgtk-3-0t64', 'libnspr4', 'libnss3',
  'libatk1.0-0t64', 'libatk-bridge2.0-0t64', 'libatspi2.0-0t64', 'libcups2t64', 'libasound2t64',
  'libdbus-1-3', 'libcairo2', 'libpango-1.0-0', 'libexpat1', 'libgbm1', 'libudev1', 'libxkbcommon0',
  'libx11-6', 'libxcb1', 'libxcomposite1', 'libxdamage1', 'libxext6', 'libxfixes3', 'libxi6',
  'libxrandr2', 'libxss1', 'libxtst6', 'libnotify4', 'libsecret-1-0', 'libuuid1',
  'openssl', 'dbus', 'xdg-utils', 'pulseaudio-utils | pipewire-pulse', 'pkexec',
];

function checkArm64Tools(lin) {
  const runtime = path.resolve(process.env.TWINDESK_APPIMAGE_RUNTIME || path.join(lin, 'vendor', 'runtime-aarch64'));
  const checksum = crypto.createHash('sha256').update(fs.readFileSync(runtime)).digest('hex');
  if (checksum !== RUNTIME_SHA256) throw new Error('AppImage runtime checksum mismatch: ' + runtime);
  const electron = path.join(lin, 'node_modules', 'electron', 'dist', 'electron');
  assertArm64(electron);
  const epoch = Number(process.env.SOURCE_DATE_EPOCH ?? UPSTREAM_EPOCH);
  if (!Number.isInteger(epoch) || epoch < 0 || epoch > 2147483647) throw new Error('Invalid SOURCE_DATE_EPOCH');
  execFileSync('dpkg-deb', ['--version']);
  execFileSync('mksquashfs', ['-version']);
  return { runtime, epoch };
}

function assertArm64(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const elf = Buffer.alloc(20);
    fs.readSync(fd, elf, 0, elf.length, 0);
    if (elf.toString('hex', 0, 6) !== '7f454c460201' || elf.readUInt16LE(18) !== 183) {
      throw new Error('Expected an AArch64 ELF executable: ' + file);
    }
  } finally {
    fs.closeSync(fd);
  }
}

function write(file, content, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode });
  fs.chmodSync(file, mode);
}

function normalizePermissions(root) {
  fs.chmodSync(root, 0o755);
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) normalizePermissions(file);
    else if (entry.isFile()) fs.chmodSync(file, fs.statSync(file).mode & 0o111 ? 0o755 : 0o644);
  }
}

function normalizeTimes(root, epoch) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) normalizeTimes(file, epoch);
    else if (entry.isSymbolicLink()) fs.lutimesSync(file, epoch, epoch);
    else fs.utimesSync(file, epoch, epoch);
  }
  fs.utimesSync(root, epoch, epoch);
}

function packageArm64({ lin, pkg, fullKvm, systemFiles, tools }) {
  const dist = path.join(lin, 'dist');
  const payload = path.join(dist, 'linux-arm64-unpacked');
  const product = fullKvm ? 'TwinDesk-FullKVM' : 'TwinDesk';
  const base = path.join(dist, product + '-' + pkg.version + '-arm64');
  const env = { ...process.env, LC_ALL: 'C', TZ: 'UTC', SOURCE_DATE_EPOCH: String(tools.epoch) };
  const icon = path.join(lin, 'assets', 'icon.png');
  normalizePermissions(payload);
  assertArm64(path.join(payload, 'twindesk'));
  assertArm64(path.join(payload, 'chrome-sandbox'));
  const helperDir = path.join(payload, 'resources', 'app', 'linux-helper', 'bin');
  for (const helper of fs.readdirSync(helperDir)) assertArm64(path.join(helperDir, helper));
  const iosControl = path.join(payload, 'resources', 'app', 'ios-control', 'bin', 'arm64', 'twindesk-ios-control');
  if (fs.existsSync(iosControl)) assertArm64(iosControl);
  const pamModule = path.join(payload, 'resources', 'app', 'linux', 'fullkvm', 'bin', 'pam_twindesk.so');
  if (fs.existsSync(pamModule)) assertArm64(pamModule);

  const workspace = fs.mkdtempSync(path.join(dist, 'arm64-pack-'));
  try {
    const deb = path.join(workspace, 'deb');
    const installDir = path.join(deb, 'opt', 'TwinDesk');
    fs.cpSync(payload, installDir, { recursive: true, verbatimSymlinks: true });
    fs.chmodSync(path.join(installDir, 'chrome-sandbox'), 0o4755);
    fs.mkdirSync(path.join(deb, 'usr', 'bin'), { recursive: true });
    fs.symlinkSync('/opt/TwinDesk/twindesk', path.join(deb, 'usr', 'bin', 'twindesk'));

    const desktop = '[Desktop Entry]\nType=Application\nName=TwinDesk\nExec=twindesk %U\n' +
      'Icon=twindesk\nCategories=Utility;\nStartupWMClass=TwinDesk\n';
    write(path.join(deb, 'usr/share/applications/twindesk.desktop'), desktop);
    write(path.join(deb, 'usr/share/icons/hicolor/512x512/apps/twindesk.png'), fs.readFileSync(icon));
    for (const { file, destination, mode } of systemFiles) {
      write(path.join(deb, destination), fs.readFileSync(file), mode);
    }
    write(path.join(deb, 'DEBIAN/control'), [
      'Package: twindesk', 'Version: ' + pkg.version + '+arm64.2', 'Architecture: arm64', 'Section: utils',
      'Priority: optional', 'Maintainer: TwinDesk contributors <inukaasith@users.noreply.github.com>',
      'Homepage: https://github.com/InukaAsith/TwinDesk', 'Depends: ' + depends.join(', '),
      'Recommends: adb, bluez, network-manager',
      'Description: Share mouse, keyboard, clipboard, files and screens with another computer', '',
    ].join('\n'));
    normalizeTimes(deb, tools.epoch);
    const debArchive = path.join(workspace, 'twindesk.deb');
    execFileSync('dpkg-deb', ['--root-owner-group', '-Zzstd', '-z9', '--threads-max=2', '--build', deb, debArchive],
      { env, stdio: 'inherit' });

    const appDir = path.join(workspace, 'TwinDesk.AppDir');
    fs.cpSync(payload, appDir, { recursive: true, verbatimSymlinks: true });
    fs.unlinkSync(path.join(appDir, 'chrome-sandbox'));
    write(path.join(appDir, 'AppRun'), [
      '#!/bin/sh',
      'set -eu',
      'app="$(dirname "$0")/twindesk"',
      'policy=/proc/sys/kernel/apparmor_restrict_unprivileged_userns',
      'if [ "$(cat "$policy" 2>/dev/null || :)" = 1 ]; then',
      '  if [ ! -x /usr/bin/bwrap ]; then',
      '    echo "TwinDesk AppImage needs Bubblewrap with nested user namespaces on this host. Use the Debian package as an alternative." >&2',
      '    exit 1',
      '  fi',
      '  exec /usr/bin/bwrap --die-with-parent --unshare-user --unshare-pid --bind / / --dev-bind /dev /dev --proc /proc -- "$app" "$@"',
      'fi',
      'exec "$app" "$@"',
      '',
    ].join('\n'), 0o755);
    write(path.join(appDir, 'twindesk.desktop'), desktop);
    write(path.join(appDir, 'twindesk.png'), fs.readFileSync(icon));
    fs.symlinkSync('twindesk.png', path.join(appDir, '.DirIcon'));
    normalizeTimes(appDir, tools.epoch);
    const image = path.join(workspace, 'twindesk.AppImage');
    const squashfs = path.join(workspace, 'root.squashfs');
    execFileSync('mksquashfs', [appDir, squashfs, '-all-root', '-noappend',
      '-no-xattrs', '-comp', 'zstd', '-b', '131072', '-processors', '2', '-no-progress'], { env, stdio: 'inherit' });
    const imageFd = fs.openSync(image, 'wx');
    try {
      execFileSync('cat', [tools.runtime, squashfs], { stdio: ['ignore', imageFd, 'inherit'] });
    } finally {
      fs.closeSync(imageFd);
    }
    fs.chmodSync(image, 0o755);
    const offset = Number(execFileSync(image, ['--appimage-offset'], { encoding: 'utf8' }).trim());
    if (offset !== fs.statSync(tools.runtime).size) throw new Error('Invalid AppImage runtime offset');
    fs.renameSync(debArchive, base + '.deb');
    fs.renameSync(image, base + '.AppImage');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

module.exports = { checkArm64Tools, packageArm64 };
