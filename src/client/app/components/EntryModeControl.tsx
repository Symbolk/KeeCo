import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Dropdown } from '@keeco/components/basic';
import { ChevronDown, Focus, ScanLine, Sparkles } from 'lucide-react';
import './EntryModeControl.css';

export type EntryMode = 'smart' | 'explicit' | 'new';

export function readEntryMode(value: string | null): EntryMode {
  if (value === 'explicit') return 'explicit';
  // Keep existing entry links usable while restoring the original new-collaboration flow.
  if (value === 'new' || value === 'isolated') return 'new';
  return 'smart';
}

export const entryModeOptions = [
  {
    value: 'smart',
    get label() {
      return interfaceCopy('智能模式');
    },
    description: '按需求自动查找相关事项，能接着就接着，没有就新开。'
  },
  {
    value: 'explicit',
    get label() {
      return interfaceCopy('指定模式');
    },
    description: '先选择要参考的事项、会话或资料，再开始处理需求。'
  },
  {
    value: 'new',
    get label() {
      return interfaceCopy('新建会话');
    },
    description: '不引用已有事项或会话，直接开启新会话。'
  }
] satisfies Array<{ value: EntryMode; label: string; description: string }>;

const modeIcons = { smart: Sparkles, new: ScanLine, explicit: Focus };

export function EntryModeControl({
  value,
  onChange,
  disabled
}: {
  value: EntryMode;
  onChange: (value: EntryMode) => void;
  disabled?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const Icon = modeIcons[value];
  const selected = entryModeOptions.find((option) => option.value === value)!;
  return (
    <Dropdown
      trigger={['click']}
      placement="bottomLeft"
      disabled={disabled}
      menu={{
        selectable: true,
        selectedKeys: [value],
        items: entryModeOptions.map((option) => {
          const OptionIcon = modeIcons[option.value];
          return {
            key: option.value,
            label: (
              <span className="entry-mode-option">
                <span className="entry-mode-option-title">{option.label}</span>
                <span className="entry-mode-option-description">{option.description}</span>
              </span>
            ),
            icon: <OptionIcon size={15} aria-hidden />
          };
        }),
        onClick: ({ key }) => onChange(key as EntryMode)
      }}
    >
      <ControlButton
        htmlType="button"
        className="entry-toolbar-action entry-mode-trigger"
        aria-label={interfaceCopy('超级入口模式：{{v0}}', { v0: selected.label })}
        title={selected.description}
        aria-haspopup="menu"
        disabled={disabled}
      >
        <Icon size={15} aria-hidden />
        <span>{selected.label}</span>
        <ChevronDown size={13} className="entry-mode-chevron" aria-hidden />
      </ControlButton>
    </Dropdown>
  );
}
