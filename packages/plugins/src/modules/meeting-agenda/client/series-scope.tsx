import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useId, useState } from 'react';
import { Button, ChoiceCard, Modal } from '@keeco/components/basic';
import type { AgendaSeriesScope } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export function SeriesScopeDialog({
  deleting = false,
  ruleChanged = false,
  busy,
  impact,
  error,
  onClose,
  onConfirm
}: {
  deleting?: boolean;
  ruleChanged?: boolean;
  busy: boolean;
  impact?: string;
  error?: string;
  onClose: () => void;
  onConfirm: (scope: AgendaSeriesScope, confirmed: boolean) => Promise<void>;
}) {
  const group = useId();
  const [scope, setScope] = useState<AgendaSeriesScope>(ruleChanged ? 'following' : 'one');
  const choices = [
    ['one', '仅这一次', ruleChanged ? '仅这一次不能修改重复规则。' : '其他场次保持原样。'],
    ['following', '这次及以后', '从当前场次开始生效。'],
    ['series', '整个系列', '包括已发生的场次。']
  ] as const;
  return (
    <Modal
      open
      title={interfaceCopy(deleting ? '取消重复日程' : '修改重复日程')}
      overlaySize="standard"
      onCancel={() => !busy && onClose()}
      closable={!busy}
      mask={{ closable: !busy }}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {interfaceCopy('返回')}
          </Button>
          <Button
            type="primary"
            danger={deleting}
            loading={busy}
            onClick={() => onConfirm(scope, Boolean(impact))}
          >
            {interfaceCopy(deleting ? '取消日程' : impact ? '确认并保存' : '保存')}
          </Button>
        </>
      }
    >
      {impact ? (
        <StatusNotice as="p" tone="error" role="alert">
          {impact}
        </StatusNotice>
      ) : (
        <div
          className="keeco-agenda-series-options"
          role="radiogroup"
          aria-label={interfaceCopy('应用范围')}
        >
          {choices.map(([value, label, description]) => (
            <ChoiceCard
              key={value}
              name={group}
              value={value}
              label={interfaceCopy(label)}
              description={interfaceCopy(description)}
              checked={scope === value}
              disabled={busy || (value === 'one' && ruleChanged)}
              onChange={() => setScope(value)}
            />
          ))}
        </div>
      )}
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
    </Modal>
  );
}
