import { i18n, normalizeLanguage } from './i18n';
/** Display locale only. Never changes stored timestamps, business time zones or currencies. */
export function interfaceLocale(): 'zh-CN' | 'en-US' {
  return normalizeLanguage(i18n.language);
}
