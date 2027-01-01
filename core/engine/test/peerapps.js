// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Real viewer modules with BrowserWindow, the wire, clock and Dock replaced.
'use strict';
const assert = require('node:assert/strict'), { EventEmitter } = require('node:events'), { spawnSync } = require('node:child_process');
const Module = require('node:module'), load = Module._load;
const ipcMain = new EventEmitter(), app = new EventEmitter();
app.getLocale = () => 'en';
const display = () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } });
const screen = { getPrimaryDisplay: display, getDisplayMatching: display, getDisplayNearestPoint: display, getCursorScreenPoint: () => ({ x: 100, y: 200 }) };
let events, unit, now, timers, allowed, settings, mac, link, channel;
const emit = (...e) => events.push(structuredClone(e));
class BrowserWindow extends EventEmitter {
  constructor(opts) {
    super();
    this.webContents = new EventEmitter();
    this.webContents.send = (_, m) => emit('tell', this.id, m);
    this.size = [opts.width, opts.height];
  }
  loadFile(_, { query }) {
    this.id = [...unit.wins.entries()].find(([, w]) => w.win === this)[0];
    emit('open', query.title, query.titleKey);
  }
  close() { emit('close', this.id); this.dead = true; }
  focus() { emit('focus', this.id); }
  getBounds() { return { x: 10, y: 20 }; }
  getContentBounds() { return this.getBounds(); }
  getSize() { return this.size; }
  getContentSize() { return this.size; }
  setContentSize(w,h) { this.size = [w,h]; }
  isMinimized() { return false; }
  isFocused() { return !!this.focused; }
  isDestroyed() { return !!this.dead; }
  getNativeWindowHandle() { const b = Buffer.alloc(8); b.writeUInt32LE(this.id); return b; }
  getMediaSourceId() { return 'window:' + this.id + ':0'; }
  show() {} setBounds() {} setMenu() {} setMaximumSize() {} setTitle() {} setAppDetails() {}
}
Module._load = function (id, ...rest) {
  if (id === 'electron') return { BrowserWindow, ipcMain, screen, app };
  if (id === './dockstub') return { DockStub: class { menu() {} stop() {} } };
  return load.call(this, id, ...rest);
};
const pc = { win: require('../../../windows/peerapps.js'), linux: require('../../../linux/peerapps.js'), mac: require('../../../mac/pcapps.js').PcApps };
Module._load = load;
Date.now = () => now;
global.setTimeout = (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; };
global.clearTimeout = t => { timers = timers.filter(x => x !== t); };
function start(os) {
  ipcMain.removeAllListeners();
  mac = os === 'mac'; channel = mac ? 'pcview:' : 'appview:';
  allowed = false; now = 1700000000000; timers = [];
  settings = { apps: {}, pcApps: {}, monitor: {}, ui: { language: 'en' } };
  link = new EventEmitter();
  link.status = {};
  link.send = link.sendToClient = m => { emit('send',m); return true; };
  const opts = { link, server: link, settings, getSettings: () => settings, allowed: () => allowed, peerName: () => 'Desk',
    popup: (...args) => emit('popup', ...args), onChange: () => emit('change') };
  unit = new pc[os](opts);
  if (mac) unit.on('change', opts.onChange).on('popup', opts.popup);
}
const script = [], expected = [];
function step(op,a,b,c,d) {
  events = [];
  const w = unit?.wins.get(a)?.win;
  switch (op) {
    case 'start': start(a); break;
    case 'welcome': link.peerOs = a; link.status.state = 'connected'; link.current = { name: 'Desk' }; link.emit(mac ? 'client' : 'welcome'); break;
    case 'closed': link.status.state = ''; link.current = null; link.emit('closed'); break;
    case 'msg': link.emit((mac ? 't:' : '') + a.t, a); break;
    case 'apply': allowed = a; settings.pcApps.moveWindows = settings.apps.moveWindows = b; mac ? unit.applySettings() : unit.apply(); break;
    case 'rz': unit.acceptReZume(a); break;
    case 'list': mac ? unit.list() : unit.refresh(); break;
    case 'launch': mac ? unit.open(a) : unit.launch(a); break;
    case 'advance': {
      const end = now + a;
      timers.sort((l,r) => l.at - r.at);
      while (timers.length && timers[0].at <= end) { const t = timers.shift(); now = t.at; t.fn(); }
      now = end; break;
    }
    case 'out': case 'ready': if (w) ipcMain.emit(channel + op, { sender: w.webContents }, b); break;
    case 'focus': if (w) { w.focused = b; w.emit(b ? 'focus' : 'blur'); } break;
    case 'key': w?.webContents.emit('before-input-event', { preventDefault() {} }, b); break;
    case 'return': unit.returnWindow(a); break;
    case 'close': w?.emit('close', { preventDefault() {} }); break;
    case 'resize': if (w) { w.size = [b,c]; w.emit(d ? 'resized' : 'resize'); } break;
    default: assert.fail(op);
  }
  script.push(JSON.stringify([op,a,b,c,d]));
  expected.push(structuredClone([events, mac ? unit.view : unit.view()]));
}
const scenes = +process.argv[3] || 200, seed = +process.argv[4] || 1;
let state = seed;
const rand = n => ((state = (Math.imul(state,1664525) + 1013904223) >>> 0) % n);
const msg = (t, o) => step('msg', { t, ...o });
for (let i = 0; i < scenes; i++) {
  const os = ['linux','win','mac'][i%3];
  step('start', os);
  step('welcome', i%5 ? 'win' : 'mac');
  step('apply', true, i%2 === 0);
  step('list');
  msg('papps.result', { apps: [null, {}, { id:'a', name:'Editor', icon:'bad' }, { id:1, name:'Other' }] });
  step('launch','a');
  msg('papp.launched',{ id:'a', ok:false, why:'offline' });
  const main = { wid:1, id:'a', title:'Paper', w:400+rand(1000), h:600, scale:1+rand(4), moved:i%2===0 };
  const menu = { wid:2, owner:1, popup:true, w:5, h:10 };
  const offer = { kind:'window', wid:1, sdp:'offer', session:7, ice:[] };
  msg('rtc2.offer',offer);
  msg('papp.windows',{ windows:[menu, main, menu, {wid:'bad'}] });
  step('launch','a');
  msg('rtc2.offer',offer);
  msg('rtc2.ice',{session:7,win:'send',candidate:'c'});
  step('ready',1);
  step('out',1,{t:'rtc2.answer',session:8});
  step('out',1,{t:'rtc2.answer',session:7});
  step('out',1,{t:'in.md'}); step('out',2,{t:'in.md'}); step('out',1,{t:'in.mu'});
  step('focus',1,true);
  step('out',1,{t:'in.mm',x:rand(65535)});
  for (const code of ['CapsLock','MetaLeft','KeyW','ShiftLeft']) step('key',1,{type:'keyDown',code,meta:true});
  step('key',1,{type:'keyUp',code:'MetaLeft'});
  step('focus',1,false);
  step('resize',1,320,400,false); step('advance',1);
  step('resize',1,321,401,false); step('advance',rand(130));
  step('resize',1,323,403,true); step('advance',100);
  msg('papp.windows',{windows:[{...main,title:'Doc',w:500}]});
  step('return',1); step('close',1);
  msg('rtc2.stop',{win:'send',session:7});
  step('rz',true); step('apply',false,false); step('rz',false);
  step('closed');
}
const run = spawnSync(process.argv[2], [], {input:script.join('\n')+'\n',encoding:'utf8',maxBuffer:64<<20});
assert.equal(run.status,0,run.stderr);
const got = run.stdout.trim().split('\n').map(s=>JSON.parse(s));
assert.equal(got.length,expected.length);
got.forEach((v,i)=>assert.deepEqual(v,expected[i],i+' '+script[i]));
console.log(scenes+' peer app scenes, '+got.length+' steps the same, seed '+seed);
