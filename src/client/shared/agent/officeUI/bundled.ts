import { Context } from '@keeco/cordis';
import { OfficeEditorRegistry } from './registry';
import type { OfficeEditorContribution, OfficeEditorKind } from './contracts';

const version = '0.1.0';
export function editorPlugin<K extends OfficeEditorKind>(definition: OfficeEditorContribution<K>) {
  return (ctx: Context) => {
    ctx.officeEditors.register(ctx, definition);
  };
}

/** Build-pinned first-party UI releases. No URLs or tenant-supplied code execute here. */
export async function createBundledOfficeUI() {
  const root = new Context();
  new OfficeEditorRegistry(root);
  const plugins = [
    root.plugin(
      editorPlugin({
        pluginKey: 'keeco.office.word',
        version,
        contractVersion: 1,
        kind: 'docx',
        load: async () => ({
          default: (await import('../OfficeStructuredEditors')).OfficeTextEditor
        })
      })
    ),
    root.plugin(
      editorPlugin({
        pluginKey: 'keeco.office.sheet',
        version,
        contractVersion: 1,
        kind: 'xlsx',
        load: async () => ({
          default: (await import('../OfficeStructuredEditors')).OfficeSheetEditor
        })
      })
    ),
    root.plugin(
      editorPlugin({
        pluginKey: 'keeco.office.slides',
        version,
        contractVersion: 1,
        kind: 'pptx',
        load: async () => ({ default: (await import('../OfficePptEditor')).OfficePptEditor })
      })
    ),
    root.plugin(
      editorPlugin({
        pluginKey: 'keeco.office.pdf',
        version,
        contractVersion: 1,
        kind: 'pdf',
        load: () => import('../OfficePdfEditor')
      })
    ),
    root.plugin(
      editorPlugin({
        pluginKey: 'keeco.office.source',
        version,
        contractVersion: 1,
        kind: 'source',
        load: async () => ({ default: (await import('../OfficeSourceEditor')).OfficeSourceEditor })
      })
    )
  ];
  try {
    await Promise.all(plugins);
    for (const kind of ['docx', 'xlsx', 'pptx', 'pdf', 'source'] as const)
      root.officeEditors.resolve(kind);
  } catch (error) {
    await Promise.all(plugins.map((plugin) => plugin.dispose()));
    throw error;
  }
  return {
    root,
    editors: root.officeEditors,
    dispose: async () => {
      await Promise.all(plugins.map((plugin) => plugin.dispose()));
    }
  };
}
