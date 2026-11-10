import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Modal } from '@keeco/components/basic';
import { Link2 } from 'lucide-react';
import { apiRequest } from '@keeco/shared/api/client';
import { claimRemoteAccount } from '../../shared/host/accountClaim';
import type { AccountClaimPlanDto } from '@keeco/contracts';

export function ProfileAccountClaim() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [scope, setScope] = useState('');
  const [plan, setPlan] = useState<AccountClaimPlanDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [issued, setIssued] = useState('');
  const [completed, setCompleted] = useState(false);
  const capabilities = useQuery({
    queryKey: ['account-claim-capabilities'],
    queryFn: () => apiRequest<{ mode: 'local' | 'cloud' }>('/api/v1/account-claims/capabilities'),
    enabled: open,
    retry: false
  });
  const close = () => {
    setOpen(false);
    setText('');
    setIssued('');
    setPlan(null);
    setError('');
    setCompleted(false);
  };
  const run = async (action: 'issue' | 'plan' | 'execute') => {
    setBusy(true);
    setError('');
    try {
      if (action === 'issue') {
        const material = await apiRequest('/api/v1/account-claims/materials', {
          method: 'POST',
          body: { attestation: 'explicit-account-owner-confirmation' }
        });
        setIssued(JSON.stringify(material));
      } else {
        const material: unknown = JSON.parse(text);
        if (
          typeof material !== 'object' ||
          material === null ||
          !('materialId' in material) ||
          !('token' in material) ||
          typeof material.materialId !== 'string' ||
          typeof material.token !== 'string'
        ) {
          throw new Error('认领材料格式无效');
        }
        const result = await claimRemoteAccount({
          targetScope: scope.trim(),
          materialId: material.materialId,
          token: material.token,
          ...(action === 'execute' && plan
            ? { planId: plan.planId, confirmAccountId: plan.to.accountId }
            : {})
        });
        if (result.status === 'planned' && result.plan) setPlan(result.plan);
        else if (result.status === 'completed' || result.status === 'already_claimed') {
          setCompleted(true);
          setText('');
          setPlan(null);
        } else throw new Error(`认领未完成：${result.status}`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '认领失败');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button type="text" icon={<Link2 size={16} />} onClick={() => setOpen(true)}>
        {interfaceCopy('账号认领')}
      </Button>
      <Modal
        title={interfaceCopy('账号认领')}
        open={open}
        onCancel={() => {
          if (!busy) close();
        }}
        footer={null}
        overlaySize="standard"
        destroyOnHidden
      >
        {error && <Alert type="error" title={error} />}
        {completed ? (
          <Alert type="success" title={interfaceCopy('认领已完成，请刷新页面')} />
        ) : (
          <>
            {capabilities.isError && (
              <Alert type="error" title={interfaceCopy('账号认领能力暂不可用')} />
            )}
            {capabilities.data?.mode === 'cloud' && (
              <>
                <Button type="text" loading={busy} onClick={() => void run('issue')}>
                  {interfaceCopy('生成当前云端账号的认领材料')}
                </Button>
                {issued && (
                  <Input.TextArea
                    aria-label={interfaceCopy('已签发认领材料')}
                    readOnly
                    value={issued}
                    autoSize
                  />
                )}
              </>
            )}
            {capabilities.data?.mode === 'local' && (
              <>
                <Input
                  aria-label={interfaceCopy('已登记云端范围')}
                  placeholder={interfaceCopy('cloud:租户 ID')}
                  value={scope}
                  disabled={busy}
                  onChange={(e) => {
                    setScope(e.target.value);
                    setPlan(null);
                  }}
                />
                <Input.TextArea
                  aria-label={interfaceCopy('云端认领材料')}
                  placeholder={interfaceCopy('云端认领材料')}
                  value={text}
                  disabled={busy}
                  onChange={(e) => {
                    setText(e.target.value);
                    setPlan(null);
                  }}
                  autoSize
                />
                {plan ? (
                  <>
                    <Alert
                      type="warning"
                      title={interfaceCopy('保留云端账号 {{v0}}', { v0: plan.to.accountId })}
                      description={`本机账号将退役，本机会话、文件和常驻会话设置保留，不自动上传；常驻会话任务将暂停，重新启用前需核验授权。待处理引用共 ${plan.steps.length} 项。此操作需要你明确确认。`}
                    />
                    <Button type="primary" loading={busy} onClick={() => void run('execute')}>
                      {interfaceCopy('确认保留此云端账号')}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="text"
                    loading={busy}
                    disabled={!scope || !text}
                    onClick={() => void run('plan')}
                  >
                    {interfaceCopy('核验并预览')}
                  </Button>
                )}
              </>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
