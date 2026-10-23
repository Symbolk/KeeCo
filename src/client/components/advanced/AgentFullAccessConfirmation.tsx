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
              ? interfaceCopy('新建任务将默认使用完全访问，跳过任务允许范围内的批准询问。')
              : interfaceCopy(
                  '完全访问会立即应用于当前任务，放行等待中的普通工具审批，后续普通工具调用不再询问。'
                )}
            {interfaceCopy(
              '智能体仍受账号权限、资源授权和沙箱限制；此设置不会授予额外的文件或网络访问权限。'
            )}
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
