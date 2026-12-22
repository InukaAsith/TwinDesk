import { hvigor, HvigorNode, HvigorPlugin } from '@ohos/hvigor';
import { hapTasks, OhosAppContext, OhosHapContext, OhosPluginId } from '@ohos/hvigor-ohos-plugin';
import * as fs from 'fs';
import * as path from 'path';

// The Remote, screen and sound pages and the translations are the Android app's, copied in at build
// time (as android-tv's sharePhone does): change those in ../android only.
const assets = path.resolve(__dirname, '../../android/app/src/main/assets');
const raw = path.resolve(__dirname, 'src/main/resources/rawfile');
for (const dir of ['web', 'i18n']) {
  const to = path.join(raw, dir);
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(path.join(assets, dir))) fs.copyFileSync(path.join(assets, dir, f), path.join(to, f));
}

// HarmonyOS calls a phone "phone" (module.json5); the public OpenHarmony SDK knows only "default".
const deviceTypes: HvigorPlugin = {
  pluginId: 'twindeskDeviceTypes',
  apply(node: HvigorNode) {
    hvigor.nodesEvaluated(() => {
      const app = hvigor.getRootNode().getContext(OhosPluginId.OHOS_APP_PLUGIN) as OhosAppContext;
      if (!app || app.getCurrentProduct().getProductName() !== 'openharmony') return;
      const hap = node.getContext(OhosPluginId.OHOS_HAP_PLUGIN) as OhosHapContext;
      const json = hap.getModuleJsonOpt();
      json.module.deviceTypes = json.module.deviceTypes.map((d: string) => (d === 'phone' ? 'default' : d));
      hap.setModuleJsonOpt(json);
    });
  },
};

export default { system: hapTasks, plugins: [deviceTypes] };
