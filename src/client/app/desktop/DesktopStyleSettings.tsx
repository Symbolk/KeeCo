import { Disclosure } from '@keeco/components/basic/Disclosure';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { SystemAppearancePreview } from '../../shared/systemAppearance/SystemAppearancePreview';
import { Check, Monitor, Smartphone } from 'lucide-react';
import {
  useDesktopStyle,
  type DesktopPreferences
} from '../../shared/systemAppearance/preferences';
import './DesktopStyleSettings.css';

export default function DesktopStyleSettings() {
  const { preferences, style, setPreferences } = useDesktopStyle();
  return (
    <section className="desktop-style-settings" aria-label="应用风格">
      <div className="desktop-style-settings-heading">
        <div>
          <h3>应用风格</h3>
          <p>桌面与业务页面共用这一风格，切换后立即生效。</p>
        </div>
        <span>当前：{styleNames[style]}</span>
      </div>
      {(['desktop', 'mobile'] as const).map((device) => (
        <fieldset key={device}>
          <legend>
            {device === 'desktop' ? <Monitor size={17} /> : <Smartphone size={17} />}
            {device === 'desktop' ? '电脑端' : '移动端'}
          </legend>
          <div className="desktop-style-options">
            {(device === 'desktop'
              ? (['web', 'system', 'windows', 'macos'] as const)
              : (['system', 'android', 'ios'] as const)
            ).map((value) => (
              <ControlButton
                key={value}
                htmlType="button"
                aria-pressed={preferences[device] === value}
                onClick={() => setPreferences({ [device]: value } as Partial<DesktopPreferences>)}
              >
                <span className={`desktop-style-preview preview-${value}`} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>
                  <strong>{styleNames[value]}</strong>
                  <small>{styleDescriptions[value]}</small>
                </span>
                {preferences[device] === value && <Check size={17} aria-hidden="true" />}
              </ControlButton>
            ))}
          </div>
        </fieldset>
      ))}
      <Disclosure className="desktop-style-preview-details">
        <Disclosure.Summary>查看组件预览</Disclosure.Summary>
        <SystemAppearancePreview />
      </Disclosure>
    </section>
  );
}

export const styleNames = {
  web: 'Web',
  system: '跟随系统',
  windows: 'Windows',
  macos: 'macOS',
  android: 'Android',
  ios: 'iOS'
};
const styleDescriptions = {
  web: '默认模式 · 简洁无壁纸',
  system: '自动匹配设备风格',
  windows: 'Fluent 卡片 · 清晰层次',
  macos: '通透材质 · 柔和层次',
  android: 'Material 卡片 · 灵动圆角',
  ios: '圆角分组 · 轻盈标签栏'
};
