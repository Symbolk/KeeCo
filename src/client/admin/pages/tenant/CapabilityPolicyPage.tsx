import { ContentState } from '@keeco/components/basic/ContentState';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Switch, Modal } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { Building2 } from 'lucide-react';
import { apiGet, apiCommand, useActiveTenantScope } from '@keeco/shared/api';
import {
  CapabilityDirectory,
  CapabilityRowInfo,
  CapabilityDetails,
  CapabilityStatus,
  type CapabilityItem
} from '@keeco/shared/capabilities/CapabilityDirectory';
interface Policy {
  capability: string;
  allowUse: boolean;
  allowDelegation: boolean;
  allowPersistent: boolean;
  requireConfirmation?: boolean;
  revision: number;
}
interface Catalog {
  tenantId: string;
  capabilities: CapabilityItem[];
  policies: Policy[];
}
const endpoint = '/api/v1/capability-permission-policies';
const defaults = (id: string): Policy => ({
  capability: id,
  allowUse: true,
  allowDelegation: true,
  allowPersistent: true,
  revision: 0
});
export default function CapabilityPolicyPage() {
  const tenantId = useActiveTenantScope();
  const currentTenant = useRef(tenantId);
  currentTenant.current = tenantId;
  const [data, setData] = useState<Catalog>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Policy>();
  const load = useCallback(async () => {
    const next = await apiGet<Catalog>(endpoint, { query: { tenantId } });
    if (currentTenant.current === tenantId) {
      setData(next);
      setError('');
    }
  }, [tenantId]);
  useEffect(() => {
    setData(undefined);
    setDraft(undefined);
    setError('');
    setNotice('');
    void load().catch(() => {
      if (currentTenant.current === tenantId) setError('无法读取企业授权策略。');
    });
  }, [load, tenantId]);
  const catalog = data?.tenantId === tenantId ? data : undefined;
  const capability = catalog?.capabilities.find((c) => c.id === draft?.capability);
  const save = async (value = draft) => {
    if (!catalog || !value || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    const targetTenant = tenantId;
    try {
      await apiCommand(endpoint, { ...value, tenantId: catalog.tenantId });
      await load();
      if (currentTenant.current === targetTenant) {
        setDraft(undefined);
        setNotice('企业策略已保存。用户后续使用这项企业能力时会按新策略检查。');
      }
    } catch {
      if (currentTenant.current === targetTenant)
        setError('策略保存失败或已被他人修改，请重新读取后核对。');
    } finally {
      setBusy(false);
    }
  };
  if (!catalog)
    return (
      <ContentState
        layout="fill"
        busy={!error}
        tone={error ? 'error' : 'neutral'}
        title={error || '正在读取企业授权策略'}
        actions={
          error ? (
            <Button
              type="text"
              onClick={() => {
                setError('');
                void load().catch(() => setError('无法读取企业授权策略。'));
              }}
            >
              重试
            </Button>
          ) : undefined
        }
      />
    );
  return (
    <ProPageContainer surface="admin" workspace title="智能体授权策略">
      <section className="cap-page cap-enterprise-page" aria-label="企业能力授权策略">
        <header className="cap-page-header">
          <div>
            <h2>企业能力授权策略</h2>
          </div>
        </header>
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            action={
              <Button
                type="text"
                onClick={() => {
                  setDraft(undefined);
                  void load().catch(() => setError('读取失败'));
                }}
              >
                重新读取
              </Button>
            }
          />
        )}
        {notice && (
          <Alert
            type="success"
            showIcon
            message={notice}
            closable
            afterClose={() => setNotice('')}
          />
        )}
        <div className="cap-guide">
          <Building2 size={18} aria-hidden />
          <div>
            <strong>只约束本企业提供的资源。</strong>{' '}
            用户仍需自行授权智能体；这里的策略不会改变他们的个人资料和个人授权。
          </div>
        </div>
        {!catalog && !error && <p role="status">正在读取策略…</p>}
        {catalog && (
          <CapabilityDirectory
            searchLabel="搜索企业系统能力"
            capabilities={catalog.capabilities}
            renderRow={(c) => {
              const p = catalog.policies.find((p) => p.capability === c.id) ?? defaults(c.id);
              const open = () => {
                setDraft({ ...p });
                setNotice('');
              };
              return (
                <>
                  <CapabilityRowInfo
                    capability={c}
                    securityConfigured={p.revision > 0}
                    onClick={open}
                  />
                  <div className="cap-row-status">
                    <CapabilityStatus
                      tone={!p.allowUse || !p.allowDelegation ? 'warning' : 'success'}
                    >
                      {!p.allowUse
                        ? '禁止使用'
                        : !p.allowDelegation
                          ? '不允许委托'
                          : p.allowPersistent
                            ? '允许成员授权'
                            : '不允许长期授权'}
                    </CapabilityStatus>
                    <small>
                      {c.registered === false
                        ? '能力尚未启用'
                        : p.revision
                          ? '已设置企业策略'
                          : '使用默认策略'}
                    </small>
                  </div>
                  <Switch
                    aria-label={`允许企业使用${c.title}`}
                    checked={p.allowUse}
                    disabled={busy}
                    onChange={(allowUse) => void save({ ...p, allowUse })}
                  />
                </>
              );
            }}
          />
        )}
        <Modal
          title="企业能力授权策略"
          overlaySize="wide"
          bodyLayout="fixed"
          centered
          footer={null}
          open={!!capability}
          onCancel={() => {
            if (!busy) setDraft(undefined);
          }}
          destroyOnHidden
        >
          {capability && draft && (
            <div className="cap-detail">
              <CapabilityDetails capability={capability} securityConfigured={draft.revision > 0} />
              {error && <Alert type="error" showIcon message={error} />}
              {capability.registered === false && (
                <div className="cap-guide">
                  {capability.unavailableReason ??
                    '该能力尚未启用。可先设置策略，启用后再按策略使用。'}
                </div>
              )}
              <section className="cap-detail-section">
                <h3>本企业的使用规则</h3>
                <div className="cap-policy-choices">
                  <label className="cap-policy-choice">
                    <Checkbox
                      checked={draft.allowUse}
                      disabled={busy}
                      onChange={(e) => setDraft({ ...draft, allowUse: e.target.checked })}
                    />
                    <span>
                      <strong>允许使用这项企业能力</strong>
                      <p>关闭后，该能力不能用于本企业范围内的资源。</p>
                    </span>
                  </label>
                  <label className="cap-policy-choice">
                    <Checkbox
                      checked={draft.allowDelegation && draft.allowUse}
                      disabled={busy || !draft.allowUse}
                      onChange={(e) => setDraft({ ...draft, allowDelegation: e.target.checked })}
                    />
                    <span>
                      <strong>允许成员委托智能体</strong>
                      <p>成员可以让智能体使用这个功能，但原本无权查看的资料，智能体也不能查看。</p>
                    </span>
                  </label>
                  <label className="cap-policy-choice">
                    <Checkbox
                      checked={draft.allowPersistent && draft.allowUse && draft.allowDelegation}
                      disabled={busy || !draft.allowUse || !draft.allowDelegation}
                      onChange={(e) => setDraft({ ...draft, allowPersistent: e.target.checked })}
                    />
                    <span>
                      <strong>允许成员保存长期授权</strong>
                      <p>
                        成员可在“能力与授权”中打开开关，允许智能体持续使用。关闭后，这项能力的账号授权不能用于本企业资源。
                      </p>
                    </span>
                  </label>
                </div>
              </section>
              <div className="cap-detail-actions">
                <Checkbox
                  checked={draft.requireConfirmation === true}
                  disabled={busy}
                  onChange={(e) => setDraft({ ...draft, requireConfirmation: e.target.checked })}
                >
                  每次使用都需确认
                </Checkbox>
                <Button type="text" disabled={busy} onClick={() => setDraft(undefined)}>
                  取消
                </Button>
                <Button type="primary" loading={busy} onClick={() => void save()}>
                  保存策略
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </section>
    </ProPageContainer>
  );
}
