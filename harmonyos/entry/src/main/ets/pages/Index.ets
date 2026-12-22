// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's screens: the computers (nearby and paired) while nothing is connected, the connected
// computer with what can be done with it, pairing, and the full-screen pages (Screens.ets).
import { App, GotFile, Item, View } from '../platform/App';
import { tr } from '../platform/I18n';
import { PORT } from '../core/proto';
import { RemoteScreen, ViewerScreen } from './Screens';
import { WebPage } from './WebPage';

const ACCENT: string = '#4B8BFF';

@Component
struct Card {
  title: string = '';
  @BuilderParam content: () => void;

  build() {
    Column({ space: 4 }) {
      if (this.title) {
        Text(this.title).fontSize(14).fontColor($r('sys.color.font_secondary')).margin({ left: 12, bottom: 2 })
      }
      Column() { this.content() }
        .width('100%')
        .padding({ left: 16, right: 16, top: 6, bottom: 6 })
        .borderRadius(20)
        .backgroundColor($r('sys.color.comp_background_primary'))
    }.alignItems(HorizontalAlign.Start).width('100%')
  }
}

// A switch that shows what is so (read from every new View), not what was tapped: one that was
// refused, or changed on the computer, goes back by itself.
@Component
struct SwitchRow {
  @StorageProp('view') @Watch('sync') view: View = new View();
  @State on: boolean = false;
  text: string = ''; // with {name}: the computer's
  read: (v: View) => boolean = () => false;
  set: (on: boolean) => void = () => {};

  aboutToAppear(): void { this.sync(); }
  sync(): void { this.on = this.read(this.view); }

  build() {
    Row() {
      Text(tr(this.text, { 'name': this.view.computer })).fontSize(15).fontColor($r('sys.color.font_primary')).layoutWeight(1)
      Toggle({ type: ToggleType.Switch, isOn: this.on }).selectedColor(ACCENT)
        .onChange((v: boolean) => {
          if (v === this.on) return;
          this.on = v;
          this.set(v);
        })
    }.width('100%').padding({ top: 6, bottom: 6 })
  }
}

@Entry
@Component
struct Index {
  @StorageProp('view') view: View = new View();
  @StorageProp('files') files: GotFile[] = [];
  @StorageProp('audio') audio: boolean = false;
  @StorageProp('toast') @Watch('onToast') toast: string = '';
  @State address: string = '';
  private nav: NavPathStack = new NavPathStack();
  private app: App = App.get();

  onToast(): void {
    if (this.toast) this.getUIContext().getPromptAction().showToast({ message: this.toast, duration: 2500 });
  }

  @Builder screens(name: string, mode: Object) {
    if (name === 'viewer') ViewerScreen({ nav: this.nav })
    else RemoteScreen({ nav: this.nav, mode: mode as string })
  }

  @Builder device(i: Item) {
    Row({ space: 12 }) {
      Column({ space: 2 }) {
        Text(i.name).fontSize(16).fontColor($r('sys.color.font_primary')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(`${i.os === 'mac' ? 'Mac' : i.os === 'linux' ? 'Linux' : 'Windows'} · ${i.near ? tr('Nearby') : i.address}`)
          .fontSize(13).fontColor($r('sys.color.font_secondary'))
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
      if (i.paired) {
        Button(tr('Forget'), { buttonStyle: ButtonStyleMode.TEXTUAL, controlSize: ControlSize.SMALL }).onClick(() => this.forget(i))
      }
      Button(tr(i.paired ? 'Connect' : 'Pair'), { controlSize: ControlSize.SMALL }).backgroundColor(ACCENT)
        .enabled(this.view.state !== 'connecting')
        .onClick(() => this.app.connect(i))
    }.width('100%').padding({ top: 10, bottom: 10 })
  }

  private forget(i: Item): void {
    this.getUIContext().showAlertDialog({
      message: `${tr('Forget')} ${i.name}?`,
      primaryButton: { value: tr('Cancel'), action: () => {} },
      secondaryButton: { value: tr('Forget'), fontColor: $r('sys.color.warning'), action: () => this.app.hub.forget(i.id) }
    });
  }

  @Builder computers() {
    if (this.view.message || this.view.state === 'connecting') {
      Text(this.view.state === 'connecting' ? tr('Connecting…') : this.view.message)
        .fontSize(14).width('100%').padding({ left: 12, right: 12 })
        .fontColor(this.view.state === 'failed' ? $r('sys.color.warning') : $r('sys.color.font_secondary'))
    }
    if (this.view.paired.length > 0) {
      Card({ title: tr('Your computers') }) {
        ForEach(this.view.paired, (i: Item) => this.device(i), (i: Item) => JSON.stringify(i))
      }
    }
    Card({ title: tr('Nearby') }) {
      ForEach(this.view.near, (i: Item) => this.device(i), (i: Item) => JSON.stringify(i))
      if (this.view.near.length === 0) {
        Row({ space: 12 }) {
          LoadingProgress().width(24).height(24)
          Column({ space: 2 }) {
            Text(tr('Looking for computers…')).fontSize(15).fontColor($r('sys.color.font_primary'))
            Text(tr('Open TwinDesk on a computer on the same network.')).fontSize(13).fontColor($r('sys.color.font_secondary'))
          }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        }.width('100%').padding({ top: 10, bottom: 10 })
      }
    }
    Card({ title: tr('By address') }) {
      Row({ space: 12 }) {
        TextInput({ placeholder: tr('The computer’s IP address'), text: $$this.address }).layoutWeight(1).type(InputType.URL).maxLength(80)
        Button(tr('Pair'), { controlSize: ControlSize.SMALL }).enabled(this.address.trim() !== '').onClick(() => this.byAddress())
      }.width('100%').padding({ top: 6, bottom: 6 })
    }
    Card({ title: tr('Name') }) {
      TextInput({ text: this.view.name }).maxLength(64)
        .onSubmit((_: EnterKeyType, e: SubmitEvent) => { this.app.hub.name = e.text; })
        .margin({ top: 6, bottom: 6 })
    }
  }

  private byAddress(): void {
    const s = this.address.trim(), m = s.match(/^([^:\s]+):(\d{1,5})$/);
    const port = m ? Number(m[2]) : PORT;
    if (port < 1 || port > 65535) return;
    this.app.hub.pair(m ? m[1] : s, port, m ? m[1] : s);
  }

  @Builder action(icon: Resource, label: string, act: () => void) {
    Column({ space: 6 }) {
      SymbolGlyph(icon).fontSize(26).fontColor([ACCENT])
      Text(label).fontSize(13).fontColor($r('sys.color.font_primary')).textAlign(TextAlign.Center).maxLines(2)
    }
    .width('100%').height(86).justifyContent(FlexAlign.Center).borderRadius(18)
    .backgroundColor($r('sys.color.comp_background_primary'))
    .accessibilityGroup(true).accessibilityText(label)
    .onClick(act)
  }

  @Builder connected() {
    Column({ space: 4 }) {
      Text(this.view.computer).fontSize(24).fontWeight(FontWeight.Bold).fontColor($r('sys.color.font_primary')).textAlign(TextAlign.Center)
      Text(tr('Connected')).fontSize(14).fontColor($r('sys.color.confirm'))
      Button(tr('Disconnect'), { buttonStyle: ButtonStyleMode.NORMAL, controlSize: ControlSize.SMALL }).margin({ top: 8 }).onClick(() => this.app.hub.disconnect())
    }.width('100%').padding(16)

    Grid() {
      GridItem() { this.action($r('sys.symbol.hand_tap'), tr('Touchpad'), () => this.nav.pushPathByName('remote', 'pad')) }
      GridItem() { this.action($r('sys.symbol.gamecontroller'), tr('Gamepad'), () => this.nav.pushPathByName('remote', 'gamepad')) }
      GridItem() { this.action($r('sys.symbol.mic'), tr('Voice typing'), () => this.nav.pushPathByName('remote', 'voice')) }
      GridItem() { this.action($r('sys.symbol.play_square'), tr('Presentation'), () => this.nav.pushPathByName('remote', 'present')) }
      GridItem() { this.action($r('sys.symbol.matebook'), tr('Screen'), () => this.nav.pushPathByName('viewer', '')) }
      GridItem() { this.action($r('sys.symbol.doc_text_badge_arrow_up'), tr('Send files'), () => { this.app.sendFiles(); }) }
    }.columnsTemplate('1fr 1fr 1fr').rowsGap(10).columnsGap(10).width('100%').height(182).scrollBar(BarState.Off)

    Card({ title: tr('Clipboard') }) {
      Row({ space: 12 }) {
        Text(tr('Tap Paste to send the clipboard.')).fontSize(15).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        // HarmonyOS's own button: the only way an app may read the clipboard, and only on this tap.
        PasteButton().onClick((_: ClickEvent, r: PasteButtonOnClickResult) => {
          if (r === PasteButtonOnClickResult.SUCCESS) this.app.sendClipboard();
        })
      }.width('100%').padding({ top: 6, bottom: 6 })
      SwitchRow({ text: 'Take the clipboard from {name}', read: (v: View) => v.clipIn, set: (on: boolean) => this.app.hub.setOn('clipboard', 'in', on) })
    }

    Card({ title: tr('Settings') }) {
      SwitchRow({ text: 'Show {name}’s notifications here', read: (v: View) => v.notifsIn, set: (on: boolean) => { this.app.setNotifs(on); } })
      SwitchRow({ text: 'Play {name}’s sound here', read: (v: View) => v.soundIn, set: (on: boolean) => this.app.hub.setOn('audio', 'in', on) })
    }
  }

  @Builder received() {
    Card({ title: tr('Received files') }) {
      Text(tr('Files from {name} are kept here. Save them where you want them.', { 'name': this.view.computer || tr('the computer') }))
        .fontSize(13).fontColor($r('sys.color.font_secondary')).width('100%').padding({ top: 6 })
      ForEach(this.files.slice(0, 50), (f: GotFile) => {
        Row({ space: 4 }) {
          Text(f.name).fontSize(15).fontColor($r('sys.color.font_primary')).maxLines(1).textOverflow({ overflow: TextOverflow.MARQUEE }).layoutWeight(1)
            .onClick(() => this.app.openFile(f))
          Button(tr('Save'), { buttonStyle: ButtonStyleMode.TEXTUAL, controlSize: ControlSize.SMALL }).onClick(() => { this.app.saveFile(f); })
          Button(tr('Delete'), { buttonStyle: ButtonStyleMode.TEXTUAL, controlSize: ControlSize.SMALL }).fontColor($r('sys.color.warning'))
            .onClick(() => this.app.deleteFile(f))
        }.width('100%').padding({ top: 4, bottom: 4 })
      }, (f: GotFile) => f.path)
    }
  }

  @Builder pairing() {
    Column({ space: 16 }) {
      Text(this.view.pairName).fontSize(20).fontWeight(FontWeight.Bold).fontColor($r('sys.color.font_primary'))
      if (this.view.pairPhase === 'code' || this.view.pairPhase === 'waiting') {
        Text(`${this.view.pairCode.slice(0, 3)} ${this.view.pairCode.slice(3)}`).fontSize(44).fontWeight(FontWeight.Bold).fontColor(ACCENT)
          .accessibilityText(this.view.pairCode.split('').join(' '))
        Text(this.view.pairPhase === 'code' ? tr('Check that {name} shows the same code.', { 'name': this.view.pairName }) : tr('Waiting for {name}…', { 'name': this.view.pairName }))
          .fontSize(15).fontColor($r('sys.color.font_secondary')).textAlign(TextAlign.Center)
      } else if (this.view.pairPhase === 'failed') {
        Text(this.view.pairError).fontSize(15).fontColor($r('sys.color.warning')).textAlign(TextAlign.Center)
      } else {
        LoadingProgress().width(40).height(40)
      }
      Row({ space: 12 }) {
        Button(tr(this.view.pairPhase === 'failed' ? 'Close' : 'Cancel'), { buttonStyle: ButtonStyleMode.NORMAL }).layoutWeight(1)
          .onClick(() => this.app.hub.link.cancelPairing())
        if (this.view.pairPhase === 'code') {
          Button(tr('Codes match')).backgroundColor(ACCENT).layoutWeight(1).onClick(() => this.app.hub.link.confirmCode())
        }
      }.width('100%')
    }
    .width('88%').constraintSize({ maxWidth: 420 }).padding(24).borderRadius(28)
    .backgroundColor($r('sys.color.comp_background_primary'))
  }

  build() {
    Stack() {
      Navigation(this.nav) {
        Scroll() {
          Column({ space: 16 }) {
            if (this.view.state === 'connected') this.connected()
            else this.computers()
            if (this.files.length > 0) this.received()
          }.width('100%').constraintSize({ maxWidth: 640 }).padding({ left: 16, right: 16, top: 8, bottom: 32 })
        }.width('100%').height('100%').align(Alignment.Top).edgeEffect(EdgeEffect.Spring)
      }
      .title('TwinDesk')
      .titleMode(NavigationTitleMode.Mini)
      .hideBackButton(true)
      .mode(NavigationMode.Stack)
      .navDestination(this.screens)
      .backgroundColor($r('sys.color.background_secondary'))

      // The computer's sound: a page that only plays, out of sight.
      if (this.audio) {
        WebPage({ page: 'audio', onReady: () => { this.app.takeAudio().forEach((j: string) => this.app.audioNow(j)); } })
          .width(1).height(1).opacity(0.01).hitTestBehavior(HitTestMode.None)
      }

      if (this.view.pairPhase) {
        Column() { this.pairing() }
          .width('100%').height('100%').justifyContent(FlexAlign.Center).backgroundColor($r('sys.color.mask_fourth'))
          .onClick(() => {}) // nothing behind it is touched
      }
    }.width('100%').height('100%')
  }
}
