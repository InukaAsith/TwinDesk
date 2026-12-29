// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What Linux needs before an iPhone offers its messages and contacts over Bluetooth ("Show Message Notifications",
// "Sync Contacts"). The steps are Tether's (MIT, THIRD_PARTY_NOTICES), its commands as they are:
//   class         iOS offers them only to a hands-free (a car, a headset). bluetoothd writes its own class each time it
//                 starts, and hostnamed's over main.conf's, so a unit sets it again after it: twindesk-btclass@.service
//   experimental  BlueZ's bearer API, for a pairing that has the LE half its notifications come over; before pairing
//   ertm          obexd's messages and contacts need it; only where the kernel has it off, until it restarts
// Only when asked (iPhone › Set up), with one password prompt; Remove takes it back. Nothing runs of it in between.
//   check() -> {need: [...], installed, adapter} · install() · remove()
'use strict';

const fs = require('fs');
const { execFile } = require('child_process');
const Pkexec = require('../shared/pkexec.js'); // pkexec where the app may not gain rights (#515)

const UNIT_FILE = '/etc/systemd/system/twindesk-btclass@.service';
const DROPIN = '/etc/systemd/system/bluetooth.service.d/twindesk-experimental.conf';
const ERTM = '/sys/module/bluetooth/parameters/disable_ertm';
// Tether's tether-btclass@.service. %i is a hint: a controller can come back under another index.
const UNIT = `[Unit]
Description=Set Bluetooth Class of Device to A/V Hands-Free for TwinDesk
After=bluetooth.service
PartOf=bluetooth.service

[Service]
Type=oneshot
RemainAfterExit=yes
# btmgmt epolls its stdin before it runs the command, rejects /dev/null with EPERM.
ExecStart=/bin/sh -c 'for t in $$(seq 30); do \\
    a=%i; \\
    [ -e /sys/class/bluetooth/$$a ] || a=$$(ls /sys/class/bluetooth 2>/dev/null | head -n1); \\
    if [ -n "$$a" ]; then \\
        echo | btmgmt --index $$a class 4 8 >/dev/null 2>&1; \\
        echo | btmgmt --index $$a info 2>/dev/null | grep -q "class 0x..0408" && exit 0; \\
    fi; \\
    sleep 1; \\
done; exit 1'
TimeoutStartSec=60

[Install]
WantedBy=bluetooth.service
`;

const run = (cmd, args, timeout) => new Promise((resolve) => {
  execFile(...Pkexec.command(cmd, args), { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, out, errOut) => resolve({ err, out: String(out || ''), errOut: String(errOut || '').trim() }));
});
const val = (v) => (v && typeof v === 'object' && 'data' in v ? v.data : v); // busctl --json: {type, data}

// From BlueZ's objects: the first adapter that's on, and what's missing.
function missing(objects, ertmOff) {
  const all = Object.entries(objects || {}).filter(([, i]) => i['org.bluez.Adapter1']).sort(([a], [b]) => (a < b ? -1 : 1));
  const [path, ifaces] = all.find(([, i]) => val(i['org.bluez.Adapter1'].Powered) === true) || all[0] || [];
  if (!path) return { adapter: '', need: [] };
  const need = [];
  // bluetoothd has this one only with the experimental API on.
  if (!ifaces['org.bluez.AdvertisementMonitorManager1']) need.push('experimental');
  if ((Number(val(ifaces['org.bluez.Adapter1'].Class)) & 0x1fff) !== 0x0408) need.push('class');
  if (ertmOff) need.push('ertm');
  return { adapter: path.split('/').pop(), need };
}

const systemd = () => fs.existsSync('/run/systemd/system');

async function check() {
  const installed = fs.existsSync(UNIT_FILE) || fs.existsSync(DROPIN);
  const r = await run('busctl', ['--system', '--auto-start=no', '--json=short', 'call', 'org.bluez', '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects'], 10000);
  let objects = null;
  try { objects = JSON.parse(r.out).data[0]; } catch { /* Bluetooth is off, or no systemd */ }
  if (!objects) return { adapter: '', need: [], installed };
  let ertm = false;
  try { ertm = fs.readFileSync(ERTM, 'utf8').trim() === 'Y'; } catch { /* no such switch */ }
  return { ...missing(objects, ertm), installed };
}

// The commands for what's missing. unit, experimental: restarting Bluetooth first, as the class is set after it.
function script(need, adapter, sd = true) {
  if (!/^hci\d+$/.test(adapter)) throw new Error('No Bluetooth adapter found');
  const s = ['set -e'];
  if (need.includes('ertm')) s.push(`echo N > ${ERTM}`);
  if (!sd) { // main.conf holds where there's no hostnamed
    if (need.includes('experimental')) s.push("sed -i -E 's/^#?[[:space:]]*Experimental[[:space:]]*=.*/Experimental = true/' /etc/bluetooth/main.conf");
    if (need.includes('class')) s.push("sed -i -E 's/^#?[[:space:]]*Class[[:space:]]*=.*/Class = 0x000408/' /etc/bluetooth/main.conf", `echo | btmgmt --index ${adapter} class 4 8`);
    return s.join('\n') + '\n';
  }
  if (need.includes('class')) s.push('command -v btmgmt >/dev/null || { echo "btmgmt is missing (the bluez package)" >&2; exit 1; }', `cat > ${UNIT_FILE} <<'EOF'\n${UNIT}EOF`);
  if (need.includes('experimental')) {
    s.push('d=$(ls /usr/lib/bluetooth/bluetoothd /usr/libexec/bluetooth/bluetoothd 2>/dev/null | head -1)',
      '[ -n "$d" ] || { echo "bluetoothd was not found" >&2; exit 1; }',
      'mkdir -p /etc/systemd/system/bluetooth.service.d',
      `printf '[Service]\\nExecStart=\\nExecStart=%s --experimental\\n' "$d" > ${DROPIN}`,
      'systemctl daemon-reload',
      // Never a computer left without Bluetooth: one that doesn't start with it goes back.
      `systemctl restart bluetooth || { rm -f ${DROPIN}; systemctl daemon-reload; systemctl restart bluetooth; echo "Bluetooth didn’t start with it, so it was put back" >&2; exit 1; }`);
  }
  // The unit may be there from before: a restart runs it again.
  if (need.includes('class')) s.push('systemctl daemon-reload', `systemctl enable twindesk-btclass@${adapter}`, `systemctl restart twindesk-btclass@${adapter}`);
  return s.join('\n') + '\n';
}

const REMOVE = `
for u in $(systemctl list-units --all --plain --no-legend 'twindesk-btclass@*' | awk '{print $1}'); do systemctl disable --now "$u" || true; done
rm -f /etc/systemd/system/bluetooth.service.wants/twindesk-btclass@*.service ${UNIT_FILE} ${DROPIN}
rmdir /etc/systemd/system/bluetooth.service.d 2>/dev/null || true
systemctl daemon-reload
systemctl restart bluetooth
`;

async function root(text) {
  const r = await run('pkexec', ['sh', '-c', text], 180000);
  if (!r.err) return;
  throw new Error(r.err.code === 126 ? 'The password prompt was closed' : r.errOut.split('\n').pop() || 'pkexec failed');
}

async function install() {
  const c = await check();
  if (c.need.length || !c.adapter) await root(script(c.need, c.adapter, systemd()));
  for (let i = 0; i < 10; i++) { // BlueZ says its new class a moment later
    const now = await check();
    if (now.adapter && !now.need.length) return now;
    await new Promise((res) => setTimeout(res, 500));
  }
  return check();
}

async function remove() { if (systemd()) await root(REMOVE); return check(); }

// From the page: op 'check' | 'install' | 'remove' -> check()'s answer, with error when it didn't work.
async function act(op) {
  try { return await (op === 'install' ? install() : op === 'remove' ? remove() : check()); }
  catch (e) { return { ...(await check()), error: e.message }; }
}

module.exports = { act, missing, script, UNIT, UNIT_FILE, DROPIN };
