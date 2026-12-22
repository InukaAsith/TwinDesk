// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One of the Android app's web pages (rawfile/web: viewer.html, remote.html, audio.html) with the
// window.TD it expects, as Web.kt and Web.swift give it.
import { webview } from '@kit.ArkWeb';
import { vibrator } from '@kit.SensorServiceKit';
import { App } from '../platform/App';
import { language, tr } from '../platform/I18n';

class Bridge {
  private page: string;
  private onReady: () => void;
  private onEvent: (name: string) => void;

  constructor(page: string, onReady: () => void, onEvent: (name: string) => void) {
    this.page = page;
    this.onReady = onReady;
    this.onEvent = onEvent;
  }

  send(json: string): void { App.get().hub.fromPage(this.page, json); }
  ready(): void { this.onReady(); }
  event(name: string): void { this.onEvent(name); }
  playing(w: number, h: number): void {}
  haptic(): void { buzz(30); }
  tick(): void { buzz(10); }
  setPad(id: string, code: string): void { App.get().hub.setPad(id, code); }
  setLayout(json: string): void { App.get().hub.setLayout(json); }
  lang(): string { return language(); }
  tr(text: string, args: string): string {
    try { return tr(text, JSON.parse(args || '{}') as Record<string, string>); } catch (e) { return tr(text); }
  }
}

function buzz(ms: number): void {
  try {
    vibrator.startVibration({ type: 'time', duration: ms }, { id: 0, usage: 'touch' }).catch(() => {});
  } catch (e) { /* no vibrator */ }
}

@Component
export struct WebPage {
  page: string = '';
  onReady: () => void = () => {};
  onEvent: (name: string) => void = () => {};
  private controller: webview.WebviewController = new webview.WebviewController();
  private ready: boolean = false;
  private queue: string[] = [];
  private bridge: Bridge | null = null;

  aboutToAppear(): void {
    this.bridge = new Bridge(this.page, () => {
      this.ready = true;
      const q = this.queue;
      this.queue = [];
      q.forEach((j: string) => this.deliver(j));
    }, (name: string) => this.onEvent(name));
    App.get().setPage(this.page, (json: string) => {
      if (this.ready) this.deliver(json); else this.queue.push(json);
    });
    this.onReady();
  }

  aboutToDisappear(): void {
    this.ready = false;
    App.get().setPage(this.page, null);
  }

  private deliver(json: string): void {
    try { this.controller.runJavaScript(`window.tdRecv && window.tdRecv(${json});`).catch(() => {}); } catch (e) { /* the page is going */ }
  }

  build() {
    Web({ src: $rawfile(`web/${this.page}.html`), controller: this.controller })
      .javaScriptAccess(true)
      .domStorageAccess(false)
      .fileAccess(false)
      .geolocationAccess(false)
      .mediaPlayGestureAccess(false)
      .zoomAccess(false)
      .backgroundColor(Color.Black)
      .javaScriptProxy({
        object: this.bridge as Bridge,
        name: 'TD',
        methodList: ['send', 'ready', 'event', 'playing', 'haptic', 'tick', 'setPad', 'setLayout', 'lang', 'tr'],
        controller: this.controller
      })
      // The pages are the app's own; nothing in them leads anywhere else.
      .onLoadIntercept((e: OnLoadInterceptEvent) => !e.data.getRequestUrl().startsWith('resource://rawfile/web/'))
      .width('100%')
      .height('100%')
  }
}
