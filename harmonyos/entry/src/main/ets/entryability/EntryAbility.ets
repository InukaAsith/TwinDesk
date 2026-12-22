// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { App } from '../platform/App';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, param: AbilityConstant.LaunchParam): void { App.start(this.context); }
  onWindowStageCreate(stage: window.WindowStage): void { stage.loadContent('pages/Index'); }
  onForeground(): void { App.get().foreground(); }
  onBackground(): void { App.get().background(); }
}
