import { Dropdown } from 'antd';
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
    label: '智能模式',
    description: '按需求自动查找相关事项，能接着就接着，没有就新开。'
  },
  {
    value: 'explicit',
    label: '指定模式',
    description: '先选定要参考的事项、协作或资料，再围绕需求开始。'
  },
  { value: 'new', label: '新建协作', description: '不参考已有事项或协作，直接开始一段新协作。' }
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
      <button
        type="button"
        className="entry-toolbar-action entry-mode-trigger"
        aria-label={`超级入口模式：${selected.label}`}
        title={selected.description}
        aria-haspopup="menu"
        disabled={disabled}
      >
        <Icon size={15} aria-hidden />
        <span>{selected.label}</span>
        <ChevronDown size={13} className="entry-mode-chevron" aria-hidden />
      </button>
    </Dropdown>
  );
}
