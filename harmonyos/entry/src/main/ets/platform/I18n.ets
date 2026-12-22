// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's language: the Android app's translations (rawfile/i18n, copied at build time) and this
// app's own few texts (rawfile/i18n-harmony.json). A text without one stays English.
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { i18n, intl } from '@kit.LocalizationKit';

const LANGS: string[] = ['de', 'es', 'he', 'it', 'pa', 'pl', 'pt-BR', 'ru', 'tr', 'zh-CN', 'zh-TW'];

let messages: Record<string, string> = {};
let lang: string = 'en';

function read(ctx: common.UIAbilityContext, name: string): string {
  return util.TextDecoder.create('utf-8').decodeToString(ctx.resourceManager.getRawFileContentSync(name));
}

export function loadLanguage(ctx: common.UIAbilityContext): void {
  const l: intl.Locale = new intl.Locale(i18n.System.getAppPreferredLanguage()).maximize();
  let want: string = l.language === 'iw' ? 'he' : l.language === 'pt' ? 'pt-BR' : l.language;
  if (l.language === 'zh') want = l.script === 'Hant' ? 'zh-TW' : 'zh-CN';
  if (!LANGS.includes(want)) return;
  try {
    const all = JSON.parse(read(ctx, `i18n/${want}.json`)) as Record<string, string>;
    const own = (JSON.parse(read(ctx, 'i18n-harmony.json')) as Record<string, Record<string, string>>)[want];
    if (own) Object.keys(own).forEach((k: string) => { all[k] = own[k]; });
    messages = all;
    lang = want;
  } catch (e) { /* English */ }
}

export function language(): string { return lang; }

// "gamepad|Back": the part before | only tells translators which Back it is.
export function tr(text: string, args?: Record<string, string>): string {
  const s = messages[text] ?? text.replace(/^[^|]*\|/, '');
  if (!args) return s;
  return s.replace(/\{(\w+)\}/g, (all: string, k: string) => args[k] ?? all);
}
