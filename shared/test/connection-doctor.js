// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../ui/ui-connection-doctor.js'), 'utf8');

function mount(platform) {
  let now = [];
  const UI = {
    el: () => ({}), row: () => ({}), button: () => ({}), card: () => ({}),
    onBle: s => s.net?.transport === 'ble',
    via: s => s.net.transport === 'ble' ? 'Bluetooth' : s.net.lan || 'Wi-Fi Direct',
  };
  vm.runInNewContext(script, { UI, window: { I18n: { t: (key, vars) => key.replace(/\{(\w+)\}/g, (m, k) => vars?.[k] ?? m) } } });
  const find = label => now.find(c => c.label === label);
  return {
    update: (s) => { now = UI.connectionDoctor.checks(platform, s); },
    hint: label => find(label).text,
    level: label => find(label).level,
    fix: label => find(label).fix,
    visible: label => !!find(label),
  };
}

const peer = { id: 'phone', os: 'android', rttMs: 21 };
const stats = { width: 2560, height: 1440, fps: 30, mbps: 8 };
const phone = { connected: { ...peer, usb: true }, bridge: { state: 'ready' } };
const permissions = { screen: 'granted', accessibility: true };
const discovery = { on: true, localNetwork: true };
const link = { state: 'connected', rtt: 21 };
const pcScreen = { mode: 'mirror', status: 'live', sending: true, stats, deviceId: peer.id };

function showsObservedPlatformState() {
  const mac = mount('mac');
  mac.update({ client: peer, sharing: { on: true }, stream: { status: 'live', ...stats }, phone, permissions, discovery });
  assert.match(mac.hint('Transport'), /USB cable.+21 ms/);
  assert.equal(mac.hint('Local Network'), 'Allowed');
  assert.equal(mac.hint('Screen Recording'), 'Allowed');
  assert.equal(mac.hint('Wireless debugging'), 'Ready');
  assert.equal(mac.hint('Screen sharing'), '2560 × 1440, 30 fps, 8 Mb/s');
  mac.update({ link: { state: 'reconnecting' } });
  assert.equal(mac.hint('Screen sharing'), 'Not connected', 'reopening uses the latest state');


  const windows = mount('windows');
  windows.update({ link, session: peer, mesh: {}, pcScreen, firewall: { ok: true }, net: { lan: 'Ethernet' } });
  assert.match(windows.hint('Transport'), /Ethernet.+21 ms/);
  assert.equal(windows.hint('Firewall'), 'Ready');
  assert.match(windows.hint('Screen sharing'), /2560 × 1440/);
  assert.equal(windows.visible('Wireless debugging'), false, 'unobserved ADB state stays hidden');

  const linux = mount('linux');
  linux.update({ link, peerSession: peer, mesh: {}, pcScreen, firewall: { ok: false, tool: 'ufw' },
    session: { type: 'wayland', access: { uinput: false } }, net: { transport: 'ble' } });
  assert.match(linux.hint('Transport'), /Bluetooth.+21 ms/);
  assert.equal(linux.hint('Desktop session'), 'Wayland');
  assert.equal(linux.hint('Input'), 'Not allowed');
  assert.equal(linux.hint('Firewall'), 'Problem');
  assert.equal(linux.level('Firewall'), 'bad');
  assert.equal(linux.fix('Firewall'), 'firewall');
  assert.equal(linux.fix('Input'), 'input');
  assert.equal(windows.level('Firewall'), 'ok');
}

function refusesUnobservedAndUnselectedFacts() {
  const windows = mount('windows');
  windows.update({ link, session: { id: 'other', os: 'win' }, mesh: {}, phone, pcScreen,
    firewall: { ok: true, unread: true } });
  assert.match(windows.hint('Transport'), /^IP/);
  assert.equal(windows.visible('Wireless debugging'), false);
  assert.equal(windows.hint('Screen sharing'), 'Unknown');
  assert.equal(windows.hint('Firewall'), 'Unknown');

  const mac = mount('mac');
  mac.update({ client: peer, sharing: { on: true }, stream: { status: 'live', width: 1920, height: 1080 },
    permissions: { screen: 'denied', accessibility: false }, discovery: { on: false, localNetwork: false } });
  assert.equal(mac.hint('Screen Recording'), 'Not allowed');
  assert.equal(mac.hint('Discovery'), 'Off');
  assert.equal(mac.hint('Screen sharing'), 'Ready', 'requested size is not a measurement');
  mac.update({ client: peer, sharing: { on: true }, stream: { deviceId: 'other', status: 'live', ...stats } });
  assert.equal(mac.hint('Screen sharing'), 'Waiting for the picture…', 'another peer’s frames are excluded on direct links');
  mac.update({ client: peer, sharing: { on: false } });
  assert.equal(mac.hint('Screen sharing'), 'Off');
  mac.update({ sharing: { on: true }, stream: { status: 'live', ...stats } });
  assert.equal(mac.hint('Screen sharing'), 'Not connected');
}

function offersTheRightWayOut() {
  const windows = mount('windows');
  windows.update({ addresses: [], link: { state: 'not_paired' }, discovery: { on: false }, firewall: { ok: false } });
  assert.equal(windows.hint('Network'), 'No network');
  assert.equal(windows.level('Network'), 'bad');
  assert.equal(windows.fix('Transport'), 'connect');
  assert.equal(windows.level('Discovery'), 'warn');
  assert.equal(windows.level('Screen sharing'), 'off', 'nothing shared is no problem');
  windows.update({ addresses: ['192.168.1.4'], link: { state: 'reconnecting' }, firewall: { ok: false, checking: true } });
  assert.equal(windows.fix('Transport'), undefined, 'it is on its way back by itself');
  assert.equal(windows.level('Firewall'), 'off', 'not judged while it is checked');
  assert.equal(windows.level('Network'), 'ok');
}

showsObservedPlatformState();
offersTheRightWayOut();
refusesUnobservedAndUnselectedFacts();
console.log('connection doctor: observed desktop state and selected-peer scoping passed');
