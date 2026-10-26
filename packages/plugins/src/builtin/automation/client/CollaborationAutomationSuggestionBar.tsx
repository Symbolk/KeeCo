import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { IconButton } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ChoiceCard, Radio } from '@keeco/components/basic';
import { Clock3, X } from 'lucide-react';
import './CollaborationAutomationSuggestionBar.css';

export function CollaborationAutomationSuggestionBar({
  collaborationTitle,
  candidates,
  selectedIndex,
  confirmPending,
  confirmDisabled,
  onSelect,
  onConfirm,
  onDismiss
}: {
  collaborationTitle: string;
  candidates: string[];
  selectedIndex: number;
  confirmPending: boolean;
  confirmDisabled: boolean;
  onSelect: (index: number) => void;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <section
      className="collaboration-automation-suggestion"
      aria-label={interfaceCopy('定时任务建议')}
    >
      <header>
        <span aria-hidden>
          <Clock3 size={16} />
        </span>
        <div>
          <strong>{interfaceCopy('本轮结果中有可安排的任务')}</strong>
          {collaborationTitle ? <small>{collaborationTitle}</small> : null}
        </div>
        <IconButton
          htmlType="button"
          label={interfaceCopy('关闭定时任务建议')}
          onClick={onDismiss}
          size="small"
          icon={<X size={15} aria-hidden />}
        />
      </header>
      <Radio.Group
        aria-label={interfaceCopy('选择待创建的自动化任务')}
        value={selectedIndex}
        onChange={(event) => onSelect(event.target.value)}
      >
        {candidates.map((candidate, index) => (
          <ChoiceCard key={candidate} value={index} label={candidate} />
        ))}
      </Radio.Group>
      <footer>
        <p>{interfaceCopy('核对任务内容与执行时间，确认后即可创建。')}</p>
        <div>
          <ControlButton htmlType="button" onClick={onDismiss}>
            {interfaceCopy('暂不创建')}
          </ControlButton>
          <ControlButton
            htmlType="button"
            type="primary"
            loading={confirmPending}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {interfaceCopy('核对并创建')}
          </ControlButton>
        </div>
      </footer>
    </section>
  );
}
