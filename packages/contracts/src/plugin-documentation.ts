import type { AssetText } from './asset-localization.js';
/** Read-only public files explicitly declared by the plugin's distribution. */
export interface PluginDocumentationFile {
  path: string;
  title: string;
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  language?: 'zh' | 'en';
  /** Stable logical document path shared by language variants. */
  documentPath?: string;
  content: string;
  digest: string;
}
