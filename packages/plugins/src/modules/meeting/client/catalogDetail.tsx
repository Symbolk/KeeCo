import { SlotOutlet } from '@keeco/components/advanced/PluginSurface';
import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

/** This catalog bridge exposes setup before the first recording; active UI stays plugin-owned. */
export const recordingCatalogDetail: CatalogDetailProvider = ({ pkg, active }) => {
  if ((pkg.hostKey ?? pkg.builtin) !== 'meeting' && pkg.packageKey !== '@keeco/plugins/meeting')
    return;
  return {
    leadingSections: [
      {
        key: 'recording-settings',
        label: interfaceCopy('语音与录制设置'),
        children: active ? (
          <SlotOutlet
            name="plugin.settings"
            entryKey="speech"
            bundledPluginKey="keeco.meeting"
            owner={{ scopeKey: 'recording-plugin-settings', purpose: 'meeting' }}
            fallback={<p role="status">{interfaceCopy('语音与录制插件暂不可用')}</p>}
          />
        ) : (
          <p>{interfaceCopy('启用插件后，可选择语音输入与会议共用的默认模型。')}</p>
        )
      }
    ]
  };
};
