import { localizedAssetField } from './asset-localization.js';
import type { PluginDocumentDeclaration } from './plugin-references.js';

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

/** Resolve the documents a manifest declares through the caller's packaged files.
 * Only the declared paths are read; an English variant comes from en/<path>. */
export function pluginDocumentationFiles(
  declarations: readonly PluginDocumentDeclaration[],
  read: (path: string) => { content: Uint8Array; digest: string } | undefined
): PluginDocumentationFile[] {
  const text = (content: Uint8Array) => new TextDecoder().decode(content);
  return declarations.flatMap((declaration) => {
    const source = read(declaration.path);
    if (!source) return [];
    const english = read('en/' + declaration.path);
    const title = {
      'zh-CN': localizedAssetField(declaration, 'title', 'zh-CN', declaration.path),
      en: localizedAssetField(declaration, 'title', 'en', declaration.path)
    };
    const i18n = {
      defaultLocale: 'zh-CN',
      translations: { 'zh-CN': { title: title['zh-CN'] }, en: { title: title.en } }
    };
    return [
      {
        path: declaration.path,
        documentPath: declaration.path,
        language: 'zh',
        title: title['zh-CN'],
        content: text(source.content),
        digest: source.digest,
        i18n
      },
      ...(english
        ? [
            {
              path: 'en/' + declaration.path,
              documentPath: declaration.path,
              language: 'en' as const,
              title: title.en,
              content: text(english.content),
              digest: english.digest,
              i18n
            }
          ]
        : [])
    ];
  });
}
