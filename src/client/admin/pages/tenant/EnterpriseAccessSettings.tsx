import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { EnterpriseAccessSettingsView, EnterprisePolicyView } from '@keeco/contracts';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  InputNumber,
  Modal,
  Radio,
  Select,
  copyTextToClipboard
} from '@keeco/components/basic';
import { Copy, Ellipsis, Monitor, Pencil, ShieldCheck, Globe } from 'lucide-react';
import { apiRequest } from '@keeco/shared/api/client';
import './EnterpriseIntegration.css';

const statusLabel = { draft: '待校验', verified: '待启用', enabled: '已启用', disabled: '已停用' };
export default function EnterpriseAccessSettings({
  tenantId,
  canManage
}: {
  tenantId: string;
  canManage: boolean;
}) {
  const { message } = App.useApp();
  const query = useQuery({
    queryKey: ['enterprise-access-settings', tenantId],
    queryFn: () => apiRequest<EnterpriseAccessSettingsView>('/api/v1/settings/enterprise-access'),
    enabled: Boolean(tenantId) && canManage,
    retry: false
  });
  const [editing, setEditing] = useState(false);
  const [modelIds, setModelIds] = useState<string[]>([]);
  const [clients, setClients] = useState<('web' | 'desktop')[]>(['web', 'desktop']);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [allMembers, setAllMembers] = useState(false);
  const [hours, setHours] = useState(24);
  const [editRevision, setEditRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDisable, setConfirmDisable] = useState(false);
  const policy = query.data?.policy;
  const link = `${window.location.origin}/enterprise/authorizations`;
  const openEditor = () => {
    setModelIds(policy?.modelIds ?? []);
    setClients(policy?.clients ?? ['web', 'desktop']);
    setMemberIds(policy?.memberIds ?? []);
    setAllMembers(policy?.allMembers ?? false);
    setHours(policy?.lifetimeHours ?? 24);
    setEditRevision(policy?.revision ?? 0);
    setError('');
    setEditing(true);
  };
  const command = (action: string, revision: number, body = {}) =>
    apiRequest<{ policy: EnterprisePolicyView }>(`/api/v1/settings/enterprise-access/${action}`, {
      method: 'POST',
      body: { revision, ...body }
    });
  const perform = async (action: 'save' | 'verify' | 'enable' | 'disable') => {
    setBusy(true);
    setError('');
    try {
      if (action === 'save') {
        const saved = await command('save', editRevision, {
          modelIds,
          clients,
          memberIds,
          allMembers,
          lifetimeHours: hours
        });
        setEditRevision(saved.policy.revision);
        await command('verify', saved.policy.revision);
        setEditing(false);
      } else await command(action, policy?.revision ?? 0);
      setConfirmDisable(false);
      await query.refetch();
      void message.success({
        key: 'enterprise-access-result',
        duration: 2,
        content: {
          save: '配置已校验，可启用接入',
          verify: '配置已校验，可启用接入',
          enable: '应用接入已启用',
          disable: '接入已停用，模型授权已撤销'
        }[action]
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
      await query.refetch();
    } finally {
      setBusy(false);
    }
  };
  if (!canManage) return <p>需要企业管理权限才能配置应用接入。</p>;
  if (query.isPending) return <p role="status">正在读取接入配置…</p>;
  if (query.isError)
    return (
      <Alert
        type="error"
        title="无法读取接入配置"
        action={
          <Button type="text" onClick={() => void query.refetch()}>
            重试
          </Button>
        }
      />
    );
  const canSave = modelIds.length > 0 && clients.length > 0 && (allMembers || memberIds.length > 0);
  return (
    <section className="enterprise-integration-access" aria-label="企业应用接入">
      <header className="enterprise-integration-overview">
        <div className="enterprise-integration-heading">
          <span className="enterprise-integration-icon">
            <ShieldCheck size={22} aria-hidden />
          </span>
          <div>
            <div className="enterprise-integration-title">
              <h2>企业应用接入</h2>
              <span
                role="status"
                className="enterprise-integration-status"
                data-state={policy?.status ?? 'none'}
              >
                <i />
                {policy ? statusLabel[policy.status] : '未开启按端授权'}
              </span>
            </div>
            <p>允许成员在网页和桌面应用中，按需使用企业模型。</p>
          </div>
        </div>
        <div className="enterprise-integration-actions">
          {!policy || policy.status === 'disabled' ? (
            <Button type="text" className="enterprise-integration-primary" onClick={openEditor}>
              {policy ? '重新配置' : '配置接入'}
            </Button>
          ) : (
            <>
              {policy.status === 'draft' && (
                <Button
                  type="text"
                  className="enterprise-integration-primary"
                  loading={busy}
                  onClick={() => void perform('verify')}
                >
                  校验配置
                </Button>
              )}
              {policy.status === 'verified' && (
                <Button
                  type="text"
                  className="enterprise-integration-primary"
                  loading={busy}
                  onClick={() => void perform('enable')}
                >
                  启用接入
                </Button>
              )}
              <Button type="text" icon={<Pencil size={15} />} disabled={busy} onClick={openEditor}>
                编辑配置
              </Button>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    {
                      key: 'disable',
                      label: '停用接入',
                      danger: true,
                      onClick: () => {
                        setError('');
                        setConfirmDisable(true);
                      }
                    }
                  ]
                }}
              >
                <Button
                  type="text"
                  aria-label="更多接入操作"
                  icon={<Ellipsis size={18} />}
                  disabled={busy}
                />
              </Dropdown>
            </>
          )}
        </div>
      </header>
      {error && !editing && !confirmDisable && <Alert type="error" title={error} />}
      {!policy ? (
        <div className="enterprise-integration-empty">
          <h3>为每个客户端明确授权范围</h3>
          <p>选择模型、成员和授权期限。启用后，成员再为自己的网页或桌面应用确认授权。</p>
          <p className="enterprise-integration-muted">
            当前资源继续遵循已有权限；保存配置后开始按新规则管理。
          </p>
        </div>
      ) : (
        <>
          {(policy.status === 'draft' ||
            policy.status === 'verified' ||
            policy.status === 'disabled') && (
            <p className="enterprise-integration-next" role="note">
              {policy.status === 'verified'
                ? '配置已校验。启用后，成员即可申请授权。'
                : policy.status === 'draft'
                  ? '配置尚未启用。请校验配置，确认后启用。'
                  : '已停止通过此配置使用企业模型。重新启用后，成员需要再次授权。'}
            </p>
          )}
          <section className="enterprise-integration-scope" aria-label="授权范围">
            <h3>授权范围</h3>
            <dl>
              <div>
                <dt>企业模型</dt>
                <dd className="enterprise-integration-tags">
                  {policy.modelIds.length
                    ? policy.modelIds.map((id) => (
                        <span key={id}>
                          {query.data?.models.find((m) => m.id === id)?.name ?? '已不可用的模型'}
                        </span>
                      ))
                    : '未选择'}
                </dd>
              </div>
              <div>
                <dt>可用客户端</dt>
                <dd className="enterprise-integration-clients">
                  {policy.clients.includes('web') && (
                    <span>
                      <Globe size={16} aria-hidden />
                      Web 网页
                    </span>
                  )}
                  {policy.clients.includes('desktop') && (
                    <span>
                      <Monitor size={16} aria-hidden />
                      桌面应用
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>成员范围</dt>
                <dd>
                  {policy.allMembers ? '所有有效企业成员' : `${policy.memberIds.length} 位指定成员`}
                </dd>
              </div>
              <div>
                <dt>授权期限</dt>
                <dd>
                  {policy.lifetimeHours} 小时
                  <span className="enterprise-integration-muted">到期后需重新确认</span>
                </dd>
              </div>
            </dl>
          </section>
          {policy.status === 'enabled' && (
            <section className="enterprise-integration-sharing" aria-label="成员接入指引">
              <div>
                <h3>让成员开始使用</h3>
                <p>使用已有账号登录 → 选择企业模型 → 确认授权客户端</p>
              </div>
              <Button
                type="text"
                icon={<Copy size={15} />}
                onClick={() =>
                  void copyTextToClipboard(link).then((ok) =>
                    ok ? message.success('授权链接已复制') : message.error('复制失败，请重试')
                  )
                }
              >
                复制授权链接
              </Button>
            </section>
          )}
          <p className="enterprise-integration-footnote">
            企业只管理所授权资源的使用，不会因此获得成员的个人会话或本地资料。
          </p>
        </>
      )}
      <Drawer
        title={policy ? '编辑应用接入' : '配置应用接入'}
        open={editing}
        overlaySize="standard"
        onClose={() => {
          if (!busy) setEditing(false);
        }}
        footer={
          <div className="enterprise-integration-editor-actions">
            <Button type="text" disabled={busy} onClick={() => setEditing(false)}>
              取消
            </Button>
            <Button
              type="text"
              className="enterprise-integration-primary"
              loading={busy}
              disabled={!canSave}
              onClick={() => void perform('save')}
            >
              保存并校验
            </Button>
          </div>
        }
      >
        <div className="enterprise-integration-editor">
          <p className="enterprise-integration-muted">
            设置成员可以申请的范围。保存后，回到概览确认启用。
          </p>
          {policy?.status === 'enabled' && (
            <Alert
              type="warning"
              title="修改期间暂停模型接入"
              description="保存后需重新启用。未变更的有效授权会保留；移除资源或成员会撤销相应授权。"
            />
          )}
          <div className="enterprise-integration-field">
            <label htmlFor="enterprise-model-selection">企业模型</label>
            <Select
              id="enterprise-model-selection"
              aria-label="企业模型"
              disabled={busy}
              mode="multiple"
              value={modelIds}
              options={query.data?.models.map((m) => ({
                value: m.id,
                label: m.name,
                disabled: !m.ready
              }))}
              onChange={setModelIds}
              placeholder="选择成员可申请的模型"
            />
            {!query.data?.models.some((m) => m.ready) && (
              <small>暂无可用企业模型，请先完成模型配置。</small>
            )}
          </div>
          <fieldset className="enterprise-integration-field">
            <legend>可用客户端</legend>
            <div className="enterprise-integration-client-options">
              {(['web', 'desktop'] as const).map((kind) => (
                <Checkbox
                  key={kind}
                  disabled={busy}
                  checked={clients.includes(kind)}
                  onChange={(event) =>
                    setClients((current) =>
                      event.target.checked
                        ? [...current, kind]
                        : current.filter((item) => item !== kind)
                    )
                  }
                >
                  {kind === 'web' ? 'Web 网页' : '桌面应用'}
                </Checkbox>
              ))}
            </div>
          </fieldset>
          <div className="enterprise-integration-field">
            <span id="enterprise-members-label">成员范围</span>
            <Radio.Group
              aria-labelledby="enterprise-members-label"
              value={allMembers}
              disabled={busy}
              onChange={(event) => setAllMembers(event.target.value)}
              options={[
                { value: true, label: '所有有效成员' },
                { value: false, label: '指定成员' }
              ]}
            />
            {!allMembers && (
              <Select
                aria-label="指定成员"
                disabled={busy}
                mode="multiple"
                value={memberIds}
                options={query.data?.members.map((m) => ({ value: m.id, label: m.name }))}
                onChange={setMemberIds}
                placeholder="选择成员"
              />
            )}
          </div>
          <div className="enterprise-integration-field">
            <label htmlFor="enterprise-consent-hours">授权期限</label>
            <div className="enterprise-integration-duration">
              <InputNumber
                id="enterprise-consent-hours"
                aria-label="授权期限（小时）"
                disabled={busy}
                min={1}
                max={720}
                value={hours}
                onChange={(value) => setHours(Number(value ?? 24))}
              />
              <span>小时</span>
            </div>
            <small>到期后需重新确认。延长期限不会自动延长已发出的授权。</small>
          </div>
          {error && <Alert type="error" title={error} />}
        </div>
      </Drawer>
      <Modal
        title="停用应用接入？"
        open={confirmDisable}
        overlaySize="compact"
        onCancel={() => {
          if (!busy) setConfirmDisable(false);
        }}
        onOk={() => void perform('disable')}
        confirmLoading={busy}
        okText="停用并撤销授权"
        okButtonProps={{ danger: true }}
      >
        <p>此配置下的模型授权将被撤销。重新启用后，成员需再次授权。</p>
        <p>个人资料与其他企业不受影响。已发送给模型的请求无法撤回。</p>
        {error && <Alert type="error" title={error} />}
      </Modal>
    </section>
  );
}
