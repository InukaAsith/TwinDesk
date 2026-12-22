// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The full-screen pages: the computer's screen, and the Remote (touchpad and keyboard, gamepad,
// voice typing, presentation).
import { common } from '@kit.AbilityKit';
import { display, window } from '@kit.ArkUI';
import { App, View } from '../platform/App';
import { tr } from '../platform/I18n';
import { WebPage } from './WebPage';

// Full screen, awake, turned as asked; put back when the page closes.
async function immerse(ctx: common.UIAbilityContext, on: boolean, turn: window.Orientation): Promise<void> {
  try {
    const w = await window.getLastWindow(ctx);
    await w.setWindowLayoutFullScreen(on);
    await w.setWindowSystemBarEnable(on ? [] : ['status', 'navigation']);
    await w.setWindowKeepScreenOn(on);
    await w.setPreferredOrientation(on ? turn : window.Orientation.UNSPECIFIED);
  } catch (e) { /* a free window on a 2-in-1 has none of these */ }
}

@Component
struct Pill {
  text: string = '';
  @Prop on: boolean = false;
  act: () => void = () => {};

  build() {
    Text(tr(this.text)).fontSize(13).fontColor(Color.White).padding({ left: 14, right: 14, top: 8, bottom: 8 }).borderRadius(18)
      .backgroundColor(this.on ? '#CC4B8BFF' : '#99000000').onClick(() => this.act())
  }
}

@Component
export struct ViewerScreen {
  @StorageProp('view') @Watch('onView') view: View = new View();
  @State keys: boolean = false;
  nav: NavPathStack = new NavPathStack();
  private app: App = App.get();

  aboutToAppear(): void { immerse(this.getUIContext().getHostContext() as common.UIAbilityContext, true, window.Orientation.AUTO_ROTATION_LANDSCAPE); }

  aboutToDisappear(): void {
    this.app.hub.viewerClosed();
    immerse(this.getUIContext().getHostContext() as common.UIAbilityContext, false, window.Orientation.UNSPECIFIED);
  }

  // The session ended for good: nothing to look at.
  onView(): void { if (this.view.state === 'failed') this.nav.pop(); }

  private open(): void {
    const d = display.getDefaultDisplaySync();
    this.app.hub.viewerOpened(d.width, d.height);
  }

  build() {
    NavDestination() {
      Stack({ alignContent: Alignment.TopEnd }) {
        WebPage({ page: 'viewer', onReady: () => this.open() })
        Row({ space: 8 }) {
          if (this.view.sharing && this.view.modes.length > 1) {
            ForEach(this.view.modes, (m: string) => {
              Pill({ text: m === 'extend' ? 'Extend' : 'Mirror', on: this.view.mode === m, act: () => this.app.hub.pickMode(m) })
            }, (m: string) => m)
          }
          Pill({
            text: 'Keyboard', on: this.keys, act: () => {
              this.keys = !this.keys;
              this.app.hub.keyboard(this.keys);
            }
          })
          Pill({ text: 'Close', act: () => { this.nav.pop(); } })
        }.margin(12)
      }.width('100%').height('100%').backgroundColor(Color.Black)
    }.hideTitleBar(true)
  }
}

@Component
export struct RemoteScreen {
  @StorageProp('view') @Watch('onView') view: View = new View();
  nav: NavPathStack = new NavPathStack();
  mode: string = 'pad';
  private app: App = App.get();
  private was: string = '';
  private wide: boolean = false;

  private ctx(): common.UIAbilityContext { return this.getUIContext().getHostContext() as common.UIAbilityContext; }

  aboutToAppear(): void {
    this.was = this.view.state;
    this.wide = this.mode === 'gamepad';
    immerse(this.ctx(), true, this.wide ? window.Orientation.AUTO_ROTATION_LANDSCAPE : window.Orientation.PORTRAIT);
  }

  aboutToDisappear(): void {
    this.app.hub.remoteClosed();
    immerse(this.ctx(), false, window.Orientation.UNSPECIFIED);
  }

  // Connected or not: the page says so.
  onView(): void {
    if (this.view.state === this.was) return;
    this.was = this.view.state;
    this.open();
  }

  private open(): void { this.app.hub.remoteOpened(this.mode, (s: string) => tr(s)); }

  private event(name: string): void {
    if (name === 'close') this.nav.pop();
    else if (name === 'padReset') { this.app.hub.resetPad(); this.open(); }
    else if (name === 'rotate') {
      this.wide = !this.wide;
      immerse(this.ctx(), true, this.wide ? window.Orientation.LANDSCAPE : window.Orientation.PORTRAIT);
    }
  }

  build() {
    NavDestination() {
      WebPage({ page: 'remote', onReady: () => this.open(), onEvent: (name: string) => this.event(name) })
    }.hideTitleBar(true)
  }
}
