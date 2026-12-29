// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications both ways (copy of windows/notifs.js): this
// computer's notifications go to the other computer while it accepts them (`notif.policy`); we read
// them off the session bus (`dbus-monitor` on org.freedesktop.Notifications.Notify, which every
// desktop's notification daemon serves), only while something would be sent. The other computer's
// show here as desktop notifications from TwinDesk (libnotify).
const { Notification, nativeImage } = require('electron');
const { EventEmitter } = require('events');
const path = require('path');
const { spawn } = require('child_process');
const P = require('../shared/protocol.js');
const { IconsIn } = require('../shared/notificon.js');
const { actionsOf, withPhoneActions, hidden, present } = require('../shared/notifacts.js');
const { richOf, popupOn } = require('../shared/notifpop.js');
const { otpOf } = require('../shared/otp.js');

const T = P.T;
const str = (v, n = 500) => (typeof v === 'string' ? v.slice(0, n) : '');

class Notifs extends EventEmitter {
  // opts: link, helper, settings (shared), save(), selfIds: [AUMID], peerName(), onChange(), onClick({app, appName})? (main.js: a phone's notification clicked)
  constructor(opts) {
    super();
    this.iconsIn = new IconsIn(nativeImage, path.join(__dirname, 'assets', 'sidebar-icon@2x.png')); // TwinDesk's for apps without one
    Object.assign(this, opts);
    this.peerAccepts = false; // the other side's notif.policy (assume no until told)
    this.readable = null; // the helper can read the database
    this.apps = new Map(); // app → {app, appName, at} seen here
    this.sent = 0;
    this.shown = 0;
    this.live = new Set(); // shown toasts, kept alive until closed
    this.echoes = []; // {title, body, until}: shown here from the other side, never sent back

    const link = this.link;
    link.on('welcome', () => {
      this.peerAccepts = false;
      this.sendPolicy();
      this._watch();
    });
    link.on('closed', () => {
      this.peerAccepts = false;
      this._watch();
    });
    link.on(T.NOTIF_POLICY, (m) => {
      this.peerAccepts = m.accept === true;
      this._watch();
      this.onChange();
    });
    link.on(T.NOTIF, (m) => this._show(m));
    link.on('notif.gone', (m) => this.gone(m.id)); // gone from the phone (shared/notifacts.js)
    this.mon = null; // the dbus-monitor process while watching
  }

  get cfg() {
    return this.settings.notifs;
  }

  get connected() {
    return this.link.status.state === 'connected';
  }

  sendPolicy() {
    if (this.connected) this.link.send({ t: T.NOTIF_POLICY, accept: !!this.cfg.receive, rich: popupOn(this.cfg) }); // rich: pictures and live progress, only for TwinDesk's pop-ups (notifpop.js)
  }

  applySettings() {
    this.sendPolicy();
    this._watch();
    this.onChange();
  }

  setMuted(app, muted) {
    const list = new Set(this.cfg.muted);
    if (muted) list.add(app);
    else list.delete(app);
    this.cfg.muted = [...list].slice(0, 500);
    this.save();
    this.onChange();
  }

  // dbus-monitor runs only while something would be sent; whether it could start is `readable`
  // (Notifications tab).
  _watch() {
    const on = !!(this.cfg.send && this.peerAccepts && this.connected) || !!this.webWant;
    if (!on) {
      if (this.mon) { this.mon.stdin.end(); this.mon = null; } // the wrapper stops dbus-monitor
      return;
    }
    if (this.mon) return;
    let proc;
    try {
      // Tied to our stdin: if TwinDesk dies without quitting, the pipe closes and dbus-monitor goes
      // too (it would keep sockets it inherited from Electron open).
      proc = spawn('sh', ['-c', 'command -v dbus-monitor >/dev/null || exit 127; dbus-monitor --session "$1" & p=$!; cat >/dev/null; kill $p',
        'sh', "type='method_call',interface='org.freedesktop.Notifications',member='Notify'"], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return this._readable(false);
    }
    this.mon = proc;
    let buf = '';
    let block = null;
    proc.stdout.on('data', (d) => {
      buf += d;
      let n;
      while ((n = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, n);
        buf = buf.slice(n + 1);
        if (/^(method call|signal|method return|error) /.test(line)) {
          if (block) this._parse(block);
          block = / member=Notify$/.test(line) ? [] : null;
        } else if (block) block.push(line);
      }
      // A message is printed in one go: done once the output pauses (the next header may be hours away).
      clearTimeout(this.flush);
      this.flush = setTimeout(() => { if (block) { const b = block; block = null; this._parse(b); } }, 120);
    });
    proc.on('error', () => { if (this.mon === proc) this.mon = null; this._readable(false); });
    proc.on('spawn', () => this._readable(true));
    proc.stdin.on('error', () => {});
    proc.on('exit', (code) => {
      if (code === 127) { if (this.mon === proc) this.mon = null; return this._readable(false); }
      if (block) this._parse(block);
      if (this.mon === proc) { this.mon = null; setTimeout(() => this._watch(), 5000); }
    });
  }

  _readable(v) {
    if (this.readable === v) return;
    this.readable = v;
    this.onChange();
  }

  // Notify(app_name, replaces_id, app_icon, summary, body, actions, hints, timeout): the top-level
  // arguments are the lines indented by three spaces; a string may run over several lines.
  _parse(lines) {
    const args = [];
    for (const l of lines) {
      if (/^ {3}\S/.test(l)) args.push(l.slice(3));
      else if (args.length && /^string "/.test(args[args.length - 1]) && !/^ {4,}/.test(l)) args[args.length - 1] += '\n' + l;
    }
    const str = (a) => (a && a.startsWith('string "') ? a.slice(8).replace(/"$/, '') : '');
    const appName = str(args[0]);
    if (!appName || /^(TwinDesk|Electron|macshare)/i.test(appName)) return; // ours (from the other computer)
    this._local({ id: String(Date.now()), app: appName, appName, title: str(args[3]), body: str(args[4]), at: Date.now() });
  }

  // TwinDesk Web's devices that show this computer's notifications (shared/web/webhub.js notifSource).
  want(on) {
    if (!!on === !!this.webWant) return;
    this.webWant = !!on;
    this._watch();
  }

  _local(ev) {
    const app = str(ev.app, 300);
    if (!app) return;
    // One we showed from the other side, read back from this computer's notifications: sending it
    // would bounce it between the two forever (the app-id filter misses it on some setups).
    const now = Date.now();
    this.echoes = this.echoes.filter((e) => e.until > now);
    if (this.echoes.some((e) => e.title === str(ev.title, 200) && str(ev.body).includes(e.body))) return;
    this.apps.set(app, { app, appName: str(ev.appName, 100) || app, at: Date.now() });
    if (this.apps.size > 60) this.apps.delete(this.apps.keys().next().value);
    if (this.webWant && !this.cfg.muted.includes(app)) {
      this.emit('notif', { id: str(ev.id, 64), app, appName: str(ev.appName, 100), title: str(ev.title), subtitle: str(ev.subtitle), body: this.cfg.hideText ? '' : str(ev.body), at: Math.round(Number(ev.at)) || Date.now() });
    }
    if (this.cfg.send && this.peerAccepts && this.connected && !this.cfg.muted.includes(app)) {
      this.link.send({
        t: T.NOTIF, id: str(ev.id, 64), app, appName: str(ev.appName, 100), title: str(ev.title), subtitle: str(ev.subtitle),
        body: this.cfg.hideText ? '' : str(ev.body), at: Math.round(Number(ev.at)) || Date.now(),
      });
      this.sent++;
    }
    this.onChange();
  }

  // Desktop notifications have no subtitle: the first line is "<appName> · <peer>".
  _show(m) {
    if (!this.cfg.receive || hidden(this, m)) return; // an app set to Hide: not kept either
    const peer = this.peerName();
    const appName = str(m.appName, 100);
    const title = str(m.title, 200) || appName || peer;
    // The recent ones, for Overview and Messages' chat apps (as Windows keeps them).
    const item = { id: str(m.id, 200) || String(Date.now()), app: str(m.app, 200), appName, title, subtitle: str(m.subtitle, 200), body: str(m.body, 1000), at: Math.round(Number(m.at)) || Date.now(), reply: m.reply === true, actions: actionsOf(m), ...richOf(m) };
    if (!this.historyIcons) this.historyIcons = new Map();
    if (item.app && typeof m.icon === 'string' && m.icon.startsWith('data:image/') && m.icon.length < 200000) {
      this.historyIcons.delete(item.app);
      this.historyIcons.set(item.app, m.icon);
      if (this.historyIcons.size > 60) this.historyIcons.delete(this.historyIcons.keys().next().value);
    }
    this.history = [item, ...(this.history || []).filter((x) => x.id !== item.id)].slice(0, 50);
    // TwinDesk's window (Reply, buttons, picture, progress), the system's, or none (quiet).
    const how = present(this, item, m, { from: peer, code: otpOf([title, item.body].join(' ')), icon: m.icon || this.historyIcons.get(item.app) });
    if (how === 'popup') this.shown++;
    if (how !== 'native' || !Notification.isSupported()) return void this.onChange();
    this.echoes.push({ title, body: str(m.body).slice(0, 80), until: Date.now() + 30000 });
    // With buttons (the app's, a code's Copy): the system's own through notify-send (linuxnotify.js).
    const code = otpOf([title, item.body].join(' '));
    const btns = [...(code ? ['Copy ' + code] : []), ...item.actions];
    const sys = require('../shared/linuxnotify.js').show({
      title,
      body: [[appName, peer].filter(Boolean).join(' · '), str(m.subtitle, 200), str(m.body)].filter(Boolean).join('\n'),
      icon: this.iconsIn.for(m),
      actions: btns,
      onAction: (i) => { if (code && i === 0) require('electron').clipboard.writeText(code); else this.act(item.id, i - (code ? 1 : 0)); },
      onClick: () => this.onClick && this.onClick({ app: str(m.app, 200), appName }),
      onClose: () => this.live.delete(sys),
    });
    if (sys) {
      sys.tdId = item.id;
      this.live.add(sys);
      this.shown++;
      return void this.onChange();
    }
    const n = new Notification({
      title,
      icon: this.iconsIn.for(m),
      body: [[appName, peer].filter(Boolean).join(' · '), str(m.subtitle, 200), str(m.body)].filter(Boolean).join('\n'),
    });
    n.tdId = item.id;
    this.live.add(n);
    const drop = () => this.live.delete(n);
    n.on('close', drop);
    n.on('click', () => this.onClick && this.onClick({ app: str(m.app, 200), appName }));
    setTimeout(drop, 60000);
    n.show();
    this.shown++;
    this.onChange();
  }

  // An iPhone's own notification or incoming call over Bluetooth with no app on the phone (ANCS →
  // ancsmanager.js). Shown like a received one — kept in the history and raised as a system notification —
  // but gated by General › iPhone over Bluetooth upstream, not the peer policy, and sourced from the
  // iPhone's name. A muted app is still skipped.
  showPhone(m, fromName) {
    const app = str(m.app, 300);
    if (app && this.cfg.muted.includes(app)) return null;
    const appName = str(m.appName, 100);
    const peer = str(fromName, 100) || this.peerName();
    const title = str(m.title, 200) || appName || peer;
    const item = { id: str(m.id, 200) || String(Date.now()), app, appName, title, subtitle: str(m.subtitle, 200), body: str(m.body, 1000), at: Math.round(Number(m.at)) || Date.now(), reply: false, actions: [] };
    this.history = [item, ...(this.history || []).filter((x) => x.id !== item.id)].slice(0, 50);
    const body = [[appName, peer].filter(Boolean).join(' · '), str(m.subtitle, 200), str(m.body)].filter(Boolean).join('\n');
    const sys = require('../shared/linuxnotify.js').show({ title, body, actions: [], onClose: () => this.live.delete(sys) });
    if (sys) { sys.tdId = item.id; this.live.add(sys); this.shown++; }
    else if (Notification.isSupported()) {
      const n = new Notification({ title, body });
      n.tdId = item.id;
      this.live.add(n);
      const drop = () => this.live.delete(n);
      n.on('close', drop);
      setTimeout(drop, 60000);
      n.show();
      this.shown++;
    }
    this.onChange();
    return item;
  }

  // An answer to a phone's notification (a chat's Reply), typed here: the phone sends it with the app.
  reply(id, text) {
    const item = (this.history || []).find((h) => h.id === id);
    if (!item || !item.reply || typeof text !== 'string' || !text.trim()) return false;
    this.link.send({ t: 'notif.reply', id: str(id, 200), text: text.slice(0, 5000) });
    item.replies = [...(item.replies || []), { text: text.slice(0, 5000), at: Date.now() }].slice(-20);
    this.onChange();
    return true;
  }

  send(m) { this.link.send(m); }
  changed() { this.onChange(); }

  clearHistory() {
    this.history = [];
    this.onChange();
  }

  shutdown() {
    if (this.mon) this.mon.stdin.end();
    this.mon = null;
  }

  view() {
    return {
      readable: this.readable,
      peerAccepts: this.peerAccepts,
      sent: this.sent,
      shown: this.shown,
      apps: [...this.apps.values()].sort((a, b) => b.at - a.at).slice(0, 40),
      history: this.history || [],
      historyIcons: Object.fromEntries([...new Set((this.history || []).map((h) => h.app))]
        .filter((a) => this.historyIcons && this.historyIcons.has(a)).map((a) => [a, this.historyIcons.get(a)])),
    };
  }
}

withPhoneActions(Notifs);

module.exports = Notifs;
