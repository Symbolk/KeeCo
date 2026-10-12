import { Modal } from '@keeco/components/basic';
import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useResponsiveModalWidth } from '../basic/responsiveOverlay';

export function AgentFullAccessConfirmation({
  onCancel,
  onConfirm
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const width = useResponsiveModalWidth('38vw');
  return (
    <Modal
      open
      title="启用完全访问权限"
      width={width}
      closable={false}
      mask={{ closable: false }}
      keyboard={false}
      className="agent-home-full-access-modal"
      footer={
        <div className="agent-home-full-access-actions">
          <button type="button" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="danger"
            disabled={!acknowledged}
            onClick={() => {
              if (acknowledged) onConfirm();
            }}
          >
            启用完全访问
          </button>
        </div>
      }
    >
      <div className="agent-home-full-access-content">
        <div className="agent-home-full-access-warning">
          <ShieldAlert size={20} aria-hidden />
          <p>
            完全访问会跳过当前任务允许范围内的批准询问。智能体可能访问互联网以及执行环境中可见的文件。
          </p>
        </div>
        <label>
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          <span>我了解此设置会降低操作前的人工确认，并愿意承担相应风险。</span>
        </label>
      </div>
    </Modal>
  );
}
