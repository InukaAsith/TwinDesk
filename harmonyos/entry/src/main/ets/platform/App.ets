// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app around the core (core/hub.ts): what the screens show (View, in AppStorage), the
// clipboard, notifications, the continuous task that keeps a session while another app is in front,
// and the web pages' messages.
import { bundleManager, common, wantAgent } from '@kit.AbilityKit';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { batteryInfo, deviceInfo, pasteboard } from '@kit.BasicServicesKit';
import { display } from '@kit.ArkUI';
import { fileIo, fileUri, picker } from '@kit.CoreFileKit';
import { notificationManager } from '@kit.NotificationKit';
import { Hub } from '../core/hub';
import type { FileNote } from '../core/files';
import type { FileSource } from '../core/platform';
import { loadLanguage, tr } from './I18n';
import { Picked, SystemPlatform, why } from './System';
import { Udp } from './Udp';

const INFO_MS = 60000;
const NOTIFS_KEPT = 200; // ids for the computer's notifications: the oldest is replaced

export class Item {
  id: string = '';
  name: string = '';
  os: string = '';
  address: string = '';
  port: number = 0;
  paired: boolean = false;
  near: boolean = false;
}

export class GotFile {
  name: string = '';
  path: string = '';
}

export class View {
  state: string = 'idle';
  message: string = '';
  computer: string = '';
  os: string = '';
  pairPhase: string = ''; // '': not pairing
  pairName: string = '';
  pairCode: string = '';
  pairError: string = '';
  paired: Item[] = [];
  near: Item[] = [];
  clipIn: boolean = false;
  notifsIn: boolean = false;
  soundIn: boolean = false;
  remoteOff: boolean = false;
  sharing: boolean = false;
  modes: string[] = [];
  mode: string = '';
  name: string = '';
}

class DisplayInfo {
  w: number = 0;
  h: number = 0;
  rot: number = 0;
  dpi: number = 0;
}

class DeviceInfo {
  model: string = '';
  maker: string = '';
  release: string = '';
  sdk: number = 0;
  app: string = '';
  battery: number = 0;
  charging: boolean = false;
  display: DisplayInfo = new DisplayInfo();
}

export type PageSink = (json: string) => void;

export class App {
  private static one: App | null = null;
  readonly hub: Hub;
  private ctx: common.UIAbilityContext;
  private sys: SystemPlatform;
  private udp: Udp;
  private pages: Map<string, PageSink> = new Map();
  private shown: boolean = false;
  private pushing: boolean = false;
  private session: boolean = false;
  private keeping: boolean = false;
  private infoTimer: number = 0;
  private notifAt: number = 0;
  private notifIds: Map<string, number> = new Map();
  private version: string;

  static start(ctx: common.UIAbilityContext): App {
    if (!App.one) App.one = new App(ctx);
    App.one.ctx = ctx;
    return App.one;
  }

  static get(): App { return App.one as App; }

  private constructor(ctx: common.UIAbilityContext) {
    this.ctx = ctx;
    this.version = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT).versionName;
    loadLanguage(ctx);
    this.sys = new SystemPlatform(ctx);
    this.hub = new Hub(this.sys, {
      onChange: () => this.changed(),
      onClip: (text: string) => this.copy(text),
      onNotif: (id: string, app: string, title: string, body: string) => this.notify(id, app, title, body),
      onPage: (page: string, json: string) => this.toPage(page, json),
      onSession: (on: boolean) => this.onSession(on)
    }, deviceInfo.marketName || deviceInfo.productModel || 'HarmonyOS');
    this.hub.files.onNote = (n: FileNote) => {
      this.toast(tr(n.text, n.args));
      if (n.done) this.listFiles();
    };
    this.udp = new Udp((s: string) => this.sys.log(s));
    this.udp.onText = (text: string, address: string, port: number) => this.hub.nearby.heard(text, address, port);
    this.udp.onUp = () => this.hub.nearby.probe();
    this.hub.nearby.send = (text: string, address: string, port: number) => this.udp.send(text, address, port);
    this.listFiles();
    this.push();
  }

  // ---- on screen, off screen ----

  foreground(): void {
    this.shown = true;
    this.udp.start();
    this.hub.nearby.start();
    this.hub.link.wake();
    this.hub.auto();
  }

  // Nothing connected: nothing runs.
  background(): void {
    this.shown = false;
    if (!this.session) this.quiet();
  }

  private quiet(): void {
    this.hub.nearby.stop();
    this.udp.stop();
  }

  private onSession(on: boolean): void {
    this.session = on;
    clearInterval(this.infoTimer);
    if (on) {
      this.sendInfo();
      this.infoTimer = setInterval(() => this.sendInfo(), INFO_MS);
      this.keep(true);
    } else {
      this.keep(false);
      if (!this.shown) this.quiet();
    }
  }

  // A session goes on while another app is in front: a continuous task, with the system's own
  // notification. Without it HarmonyOS suspends the app and the session ends.
  private async keep(on: boolean): Promise<void> {
    if (on === this.keeping) return;
    this.keeping = on;
    try {
      if (!on) { await backgroundTaskManager.stopBackgroundRunning(this.ctx); return; }
      const agent = await wantAgent.getWantAgent({
        wants: [{ bundleName: this.ctx.abilityInfo.bundleName, abilityName: this.ctx.abilityInfo.name }],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: 0,
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
      });
      await backgroundTaskManager.startBackgroundRunning(this.ctx, backgroundTaskManager.BackgroundMode.MULTI_DEVICE_CONNECTION, agent);
    } catch (e) {
      if (on) this.keeping = false;
      this.sys.log(`background: ${why(e as Error)}`);
    }
  }

  private sendInfo(): void {
    const i = new DeviceInfo();
    i.model = deviceInfo.marketName || deviceInfo.productModel;
    i.maker = deviceInfo.brand || deviceInfo.manufacture;
    i.release = deviceInfo.distributionOSVersion.slice(0, 20);
    i.sdk = deviceInfo.sdkApiVersion;
    i.app = this.version;
    i.battery = batteryInfo.batterySOC;
    i.charging = batteryInfo.chargingStatus === batteryInfo.BatteryChargeState.ENABLE || batteryInfo.chargingStatus === batteryInfo.BatteryChargeState.FULL;
    try {
      const d = display.getDefaultDisplaySync();
      i.display.w = d.width;
      i.display.h = d.height;
      i.display.rot = d.rotation;
      i.display.dpi = d.densityDPI;
    } catch (e) { this.sys.log(`display: ${why(e as Error)}`); }
    this.hub.setInfo(JSON.stringify(i));
  }

  // ---- what the screens show ----

  // Many changes at once: one new View.
  changed(): void {
    if (this.pushing) return;
    this.pushing = true;
    setTimeout(() => { this.pushing = false; this.push(); }, 16);
  }

  private push(): void {
    const h = this.hub, v = new View();
    v.state = h.link.state;
    v.message = h.link.message ? tr(h.link.message, h.link.messageArgs) : '';
    v.computer = h.link.host ? h.link.host.name : '';
    v.os = h.link.host ? h.link.host.os : '';
    v.name = h.name;
    const p = h.link.pair;
    if (p) {
      v.pairPhase = p.phase;
      v.pairName = p.name;
      v.pairCode = p.code;
      v.pairError = p.error ? tr(p.error, p.args) : '';
    }
    const near = h.nearby.list(), hosts = h.hosts();
    for (const x of hosts) {
      const i = new Item();
      i.id = x.id; i.name = x.name; i.os = x.os; i.address = x.address; i.port = x.port; i.paired = true;
      i.near = near.some((f) => f.id === x.id);
      v.paired.push(i);
    }
    for (const f of near) {
      if (hosts.some((x) => x.id === f.id)) continue;
      const i = new Item();
      i.id = f.id; i.name = f.name; i.os = f.os; i.address = f.address; i.port = f.port; i.near = true;
      v.near.push(i);
    }
    v.clipIn = h.on('clipboard', 'in');
    v.notifsIn = h.on('notifs', 'in');
    v.soundIn = h.on('audio', 'in');
    v.remoteOff = h.remoteAllowed === false;
    v.sharing = h.sharing;
    v.modes = h.screenModes;
    v.mode = h.screenMode;
    AppStorage.setOrCreate<View>('view', v);
  }

  toast(text: string): void {
    AppStorage.setOrCreate<string>('toast', ''); // the same text twice shows twice
    AppStorage.setOrCreate<string>('toast', text);
  }

  // ---- connecting ----

  connect(i: Item): void {
    const h = this.hub.hosts().find((x) => x.id === i.id);
    if (h) this.hub.connect(h);
    else this.hub.pair(i.address, i.port, i.name);
  }

  // ---- clipboard ----

  // Writing the clipboard needs no permission; reading it is only for the Paste button (Index.ets).
  private copy(text: string): void {
    try {
      pasteboard.getSystemPasteboard().setDataSync(pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text));
    } catch (e) { this.sys.log(`clipboard: ${why(e as Error)}`); }
  }

  sendClipboard(): void {
    let text = '';
    try { text = pasteboard.getSystemPasteboard().getDataSync().getPrimaryText() ?? ''; } catch (e) { this.sys.log(`clipboard: ${why(e as Error)}`); }
    if (!text) this.toast(tr('Nothing to send on the clipboard'));
    else this.toast(this.hub.sendClip(text) ? tr('Clipboard sent to {name}', { 'name': this.computer() }) : tr('Couldn’t send the clipboard'));
  }

  private computer(): string { return this.hub.link.host ? this.hub.link.host.name : ''; }

  // ---- notifications ----

  async setNotifs(on: boolean): Promise<void> {
    if (on) {
      try { await notificationManager.requestEnableNotification(this.ctx); } catch (e) {
        this.sys.log(`notifications: ${why(e as Error)}`);
        this.toast(tr('Requires notifications permission.'));
        this.changed();
        return;
      }
    }
    this.hub.setOn('notifs', 'in', on);
  }

  private notify(id: string, app: string, title: string, body: string): void {
    let n = this.notifIds.get(id);
    if (n === undefined) {
      n = this.notifAt = this.notifAt % NOTIFS_KEPT + 1;
      const same = n;
      this.notifIds.forEach((v: number, k: string) => { if (v === same) this.notifIds.delete(k); });
      this.notifIds.set(id, n);
    }
    notificationManager.publish({
      id: n,
      content: {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: { title: title || app, text: body || app, additionalText: `${app} · ${this.computer()}` }
      }
    }).catch((e: Error) => this.sys.log(`notification: ${why(e)}`));
  }

  // ---- files ----

  async sendFiles(): Promise<void> {
    try {
      const o = new picker.DocumentSelectOptions();
      o.maxSelectNumber = 100;
      this.sendUris(await new picker.DocumentViewPicker(this.ctx).select(o));
    } catch (e) { this.sys.log(`pick: ${why(e as Error)}`); }
  }

  private sendUris(uris: string[]): void {
    const list: FileSource[] = [];
    for (const u of uris) {
      try { list.push(new Picked(u)); } catch (e) { this.sys.log(`open: ${why(e as Error)}`); }
    }
    if (uris.length > 0 && !this.hub.files.send(list)) this.toast(tr('Not connected'));
  }

  // What was received and is still here, newest first.
  private listFiles(): void {
    const out: GotFile[] = [], times: Map<string, number> = new Map();
    const walk = (dir: string, rel: string): void => {
      for (const n of fileIo.listFileSync(dir)) {
        if (n.startsWith('.') && n.endsWith('.part')) continue;
        const s = fileIo.statSync(`${dir}/${n}`);
        if (s.isDirectory()) { walk(`${dir}/${n}`, `${rel}${n}/`); continue; }
        const f = new GotFile();
        f.name = rel + n;
        f.path = `${dir}/${n}`;
        times.set(f.path, s.mtime);
        out.push(f);
      }
    };
    try { if (fileIo.accessSync(this.sys.received)) walk(this.sys.received, ''); } catch (e) { this.sys.log(`received: ${why(e as Error)}`); }
    out.sort((a: GotFile, b: GotFile) => (times.get(b.path) ?? 0) - (times.get(a.path) ?? 0));
    AppStorage.setOrCreate<GotFile[]>('files', out);
  }

  // To where the person picks; it leaves the app's own folder only once the copy is whole.
  async saveFile(f: GotFile): Promise<void> {
    try {
      const o = new picker.DocumentSaveOptions();
      o.newFileNames = [f.name.slice(f.name.lastIndexOf('/') + 1)];
      const to = await new picker.DocumentViewPicker(this.ctx).save(o);
      if (to.length === 0) return;
      const src = fileIo.openSync(f.path, fileIo.OpenMode.READ_ONLY);
      try {
        const dst = fileIo.openSync(to[0], fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
        try { await fileIo.copyFile(src.fd, dst.fd); } finally { fileIo.closeSync(dst); }
      } finally { fileIo.closeSync(src); }
      fileIo.unlinkSync(f.path);
      this.listFiles();
    } catch (e) {
      this.sys.log(`save: ${why(e as Error)}`);
      this.toast(why(e as Error));
    }
  }

  deleteFile(f: GotFile): void {
    try { fileIo.unlinkSync(f.path); } catch (e) { this.sys.log(`delete: ${why(e as Error)}`); }
    this.listFiles();
  }

  openFile(f: GotFile): void {
    this.ctx.startAbility({
      action: 'ohos.want.action.viewData',
      uri: fileUri.getUriFromPath(f.path),
      flags: 1 // FLAG_AUTH_READ_URI_PERMISSION
    }).catch((e: Error) => this.toast(why(e)));
  }

  // ---- the web pages ----

  // sink null: the page is gone.
  setPage(name: string, sink: PageSink | null): void {
    if (sink) this.pages.set(name, sink); else this.pages.delete(name);
  }

  private audioWait: string[] = [];

  private toPage(page: string, json: string): void {
    if (page === 'audio') {
      const stop = json.includes('"audio.stop"');
      const on = this.pages.has('audio');
      if (stop) { this.audioWait = []; AppStorage.setOrCreate<boolean>('audio', false); return; }
      if (!on) { // made for the first offer (Index.ets), which waits for it
        this.audioWait.push(json);
        AppStorage.setOrCreate<boolean>('audio', true);
        return;
      }
    }
    const sink = this.pages.get(page);
    if (sink) sink(json);
  }

  audioNow(json: string): void {
    const sink = this.pages.get('audio');
    if (sink) sink(json);
  }

  takeAudio(): string[] {
    const w = this.audioWait;
    this.audioWait = [];
    return w;
  }
}
