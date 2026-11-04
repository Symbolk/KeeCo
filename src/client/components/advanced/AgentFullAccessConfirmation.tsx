import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, Checkbox, FormActions, Modal } from '@keeco/components/basic';
import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';

export function AgentFullAccessConfirmation({
  onCancel,
  onConfirm,
  scope = 'task'
}: {
  onCancel: () => void;
  onConfirm: () => void;
  scope?: 'task' | 'defaults';
}) {
  useInterfaceLanguage();
  const [acknowledged, setAcknowledged] = useState(false);

  return (
    <Modal
      open
      title={interfaceCopy('启用完全访问权限')}
      overlaySize="compact"
      closable={false}
      mask={{ closable: false }}
      keyboard={false}
      className="agent-home-full-access-modal"
      footer={
        <FormActions>
          <Button onClick={onCancel}>{interfaceCopy('取消')}</Button>
          <Button
            type="primary"
            danger
            disabled={!acknowledged}
            onClick={() => {
              if (acknowledged) onConfirm();
            }}
          >
            {interfaceCopy('启用完全访问')}
          </Button>
        </FormActions>
      }
    >
      <div className="agent-home-full-access-content">
        <div className="agent-home-full-access-warning">
          <ShieldAlert size={20} aria-hidden />
          <p>
            {scope === 'defaults'
              ? interfaceCopy(
                  '新建任务将默认使用完全访问；本任务内未停用的能力都可使用，不再普通询问。'
                )
              : interfaceCopy(
                  '完全访问会立即应用于当前任务，未停用的能力都可使用，等待中的授权申请和普通确认会重新判定。'
                )}
            {interfaceCopy('仍受企业策略、资源权限和沙箱限制；必须逐次确认的操作仍会询问。')}
          </p>
        </div>
        <Checkbox
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.target.checked)}
        >
          {interfaceCopy('我了解此设置会降低操作前的人工确认，并愿意承担相应风险。')}
        </Checkbox>
      </div>
    </Modal>
  );
}
