// TwinDesk — GPL-3.0, see LICENSE.
// Share screen on Wayland: the portal's picker opens once per screen while the app runs, not on every
// start (a viewer opened again, a setting changed, a locked screen came back). A remembered source that
// no longer captures asks once more; a source just picked that fails still gives up (#119).
// Run: node shared/test/pcscreen-wayland-pick.test.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

process.env.XDG_SESSION_TYPE = 'wayland';
let picks = 0;
let pickResult = () => [{ id: 'screen:1:0:s', name: 'Entire screen', display_id: '' }];
const display = { id: 1, label: 'Built-in screen', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, displayFrequency: 60 };
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      desktopCapturer: { getSources: async () => { picks++; return pickResult(); } },
      powerMonitor: { on() {} },
      screen: { on() {}, getAllDisplays: () => [display], getPrimaryDisplay: () => display }
    };
  }
  return load.call(this, id, ...args);
};
const PcScreen = require('../../linux/pcscreen.js');
Module._load = load;

function fakeLink() {
  const link = new EventEmitter();
  link.status = { state: 'connected' };
  link.current = { transport: 'ip', name: 'Mac' };
  link.send = () => true;
  return link;
}

function fakeSender() {
  const sender = new EventEmitter();
  sender.started = [];
  sender.start = (opts) => { sender.started.push(opts); return sender.started.length; };
  sender.stop = () => {};
  return sender;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

(async () => {
  const link = fakeLink();
  const sender = fakeSender();
  const settings = { pcScreen: { monitor: '', mbps: 20, sound: false, fps: 0, maxHeight: 0, remote: false, input: false, extendSize: 'mac' } };
  const pc = new PcScreen({ link, sender, settings, helper: { send() {} }, vdd: { state: {} }, popup() {}, onChange() {} });
  pc.mode = 'mirror';
  pc.mac = { accept: true, width: 0, height: 0, told: true };

  // First start: the picker.
  await pc.apply();
  assert.strictEqual(picks, 1);
  assert.strictEqual(sender.started.length, 1);
  sender.emit('state', 1, { status: 'live' });

  // The viewer closes and opens again: the same source, no picker.
  pc.mac = { ...pc.mac, accept: false };
  await pc.apply();
  pc.mac = { ...pc.mac, accept: true };
  await pc.apply();
  assert.strictEqual(picks, 1, 'reopening the viewer must not open the picker');
  assert.strictEqual(sender.started.length, 2);
  assert.strictEqual(sender.started[1].sourceId, 'screen:1:0:s');

  // Stopped and started again by the person: the picker, so another screen can be picked.
  await pc.setMode('off');
  await pc.setMode('mirror');
  while (pc.applying) await tick();
  assert.strictEqual(picks, 2, 'after a stop the picker opens again');
  picks = 1;
  sender.started.pop();
  sender.emit('state', pc.sending.session, { status: 'live' });

  // The phone viewer's Close stops sharing, and the viewer starts it again: the same source, no picker.
  // Only this computer's picker can choose another screen, so the viewer's stop keeps it.
  settings.pcScreen.remote = true;
  await pc._onCtl({ share: false, close: true });
  assert.strictEqual(pc.mode, 'off');
  await pc._onCtl({ share: true });
  while (pc.applying) await tick();
  assert.strictEqual(pc.mode, 'mirror');
  assert.strictEqual(picks, 1, 'the viewer closing and starting again must not open the picker');
  assert.strictEqual(sender.started.length, 3);
  assert.strictEqual(sender.started[2].sourceId, 'screen:1:0:s');
  // The viewer's Share switch off and on: no picker either.
  await pc._onCtl({ share: false });
  await pc._onCtl({ share: true });
  while (pc.applying) await tick();
  assert.strictEqual(picks, 1, "the viewer's Share switch must not open the picker");
  settings.pcScreen.remote = false;
  sender.started.splice(2);
  sender.emit('state', pc.sending.session, { status: 'live' });

  // A setting changes (Quality): a new session, still no picker.
  settings.pcScreen.mbps = 40;
  await pc.apply();
  assert.strictEqual(picks, 1, 'a setting change must not open the picker');
  assert.strictEqual(sender.started.length, 3);

  // The connection to the viewer fails before it is live (WebRTC, no error): the screen is still
  // remembered. Sharing stops as before; started again, no picker.
  sender.emit('state', 3, { status: 'failed' });
  await tick();
  assert.strictEqual(pc.mode, 'off');
  assert.strictEqual(picks, 1, 'a connection that fails must not forget the screen');
  pc.mode = 'mirror';
  pc.status.error = '';
  await pc.apply();
  assert.strictEqual(picks, 1, 'started again after a connection failure: no picker');
  assert.strictEqual(sender.started.length, 4);

  // The remembered source fails to capture before it is live: the picker once more, and sharing goes on.
  sender.emit('state', 4, { status: 'failed', error: 'Capturing: Could not start video source' });
  await tick();
  while (pc.applying) await tick();
  assert.strictEqual(picks, 2, 'a remembered source that fails to capture asks again');
  assert.strictEqual(sender.started.length, 5);
  assert.strictEqual(pc.mode, 'mirror');

  // A source just picked that fails: gives up as before (no picker loop, #119).
  sender.emit('state', 5, { status: 'ended', error: 'The captured monitor went away' });
  await tick();
  assert.strictEqual(picks, 2);
  assert.strictEqual(pc.mode, 'off');
  assert.ok(pc.status.error);

  // Started again by the person: the failed source was forgotten, so the picker opens.
  pc.mode = 'mirror';
  pc.status.error = '';
  await pc.apply();
  assert.strictEqual(picks, 3);

  // X11 is untouched elsewhere; here: the picker dismissed remembers nothing and stops with the reason.
  sender.emit('state', 6, { status: 'failed', error: 'Capturing: Permission denied' }); // a just-picked source failing: off, forgotten
  await tick();
  assert.strictEqual(pc.mode, 'off');
  pc.mode = 'mirror';
  pickResult = () => [];
  await pc.apply();
  assert.strictEqual(picks, 4);
  assert.strictEqual(pc.mode, 'off');
  assert.strictEqual(pc.status.error, 'No screen was picked to share');
  pickResult = () => [{ id: 'screen:2:0:s', name: 'Entire screen', display_id: '' }];
  pc.mode = 'mirror';
  await pc.apply();
  assert.strictEqual(picks, 5, 'a dismissed picker is not remembered');
  assert.strictEqual(sender.started[sender.started.length - 1].sourceId, 'screen:2:0:s');

  console.log('pcscreen-wayland-pick: ok');
})().catch((e) => { console.error(e); process.exit(1); });
