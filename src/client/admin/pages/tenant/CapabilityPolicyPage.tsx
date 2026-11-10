import { ContentState } from '@keeco/components/basic/ContentState';
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Modal,
  Form,
  Grid,
  Input,
  Select,
  Table,
  Tag
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import './ConsolePolicy.css';
import { capabilityCopy, matchesCapability } from '@keeco/shared/capabilities/capabilityCopy';
import { apiGet, apiCommand, useActiveTenantScope } from '@keeco/shared/api';
import {
  CapabilityDetails,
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
  return <EnterprisePolicy key={tenantId} tenantId={tenantId} />;
}
function EnterprisePolicy({ tenantId }: { tenantId: string | null }) {
  const { md: wideTable } = Grid.useBreakpoint();
  const [data, setData] = useState<Catalog>();
  const [draft, setDraft] = useState<Policy>();
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [term, setTerm] = useState(''),
    [domain, setDomain] = useState<string>();
  const [filter, setFilter] = useState<{ term: string; domain?: string }>({ term: '' });
  const load = useCallback(async () => {
    const next = await apiGet<Catalog>(endpoint, { query: { tenantId } });
    if (next.tenantId !== tenantId) throw new Error('企业范围已变更');
    setData(next);
    setError('');
    return next;
  }, [tenantId]);
  const refresh = async (restore = false) => {
    setBusy(true);
    try {
      const next = await load();
      if (restore && draft) {
        setDraft(
          next.policies.find((p) => p.capability === draft.capability) ?? defaults(draft.capability)
        );
        setConflict(false);
      }
    } catch (e) {
      if (e && typeof e === 'object' && 'status' in e && (e.status === 403 || e.status === 401)) {
        setData(undefined);
        setDraft(undefined);
      }
      setError('无法读取企业授权策略。');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load().catch(() => setError('无法读取企业授权策略。'));
  }, [load]);
  const catalog = data?.tenantId === tenantId ? data : undefined;
  const capability = catalog?.capabilities.find((c) => c.id === draft?.capability);
  const save = async () => {
    if (
      !catalog ||
      !draft ||
      busy ||
      conflict ||
      (capability?.registered === false && draft.allowUse)
    )
      return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const changes =
        capability?.registered === false
          ? { ...draft, allowDelegation: false, allowPersistent: false }
          : draft;
      const result = await apiCommand<{ revision: number }>(endpoint, { ...changes, tenantId });
      const saved = { ...changes, revision: result.revision };
      setData({
        ...catalog,
        policies: [...catalog.policies.filter((p) => p.capability !== saved.capability), saved]
      });
      setDraft(undefined);
      setNotice('企业策略已保存。');
    } catch (e) {
      const status = e && typeof e === 'object' && 'status' in e ? e.status : undefined;
      if (status === 401 || status === 403) {
        setData(undefined);
        setDraft(undefined);
        setError('无权修改企业策略。');
      } else if (status === 409) {
        setConflict(true);
        setError('策略已变更。请读取最新规则并重新核对。');
      } else setError('策略未保存，请重试。');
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
  const policyFor = (id: string) =>
    catalog.policies.find((p) => p.capability === id) ?? defaults(id);
  const metadata = [
    { title: '领域', value: (c: CapabilityItem) => c.domain },
    {
      title: '可用性',
      value: (c: CapabilityItem) => <Tag>{c.registered === false ? '尚未启用' : '可用'}</Tag>
    },
    {
      title: '企业使用规则',
      value: (c: CapabilityItem) => {
        const p = policyFor(c.id);
        return !p.allowUse
          ? '禁止使用'
          : !p.allowDelegation
            ? '不允许委托'
            : [
                p.allowPersistent ? '允许成员授权' : '不允许长期授权',
                ...(p.requireConfirmation ? ['每次使用确认'] : [])
              ].join(' · ');
      }
    },
    {
      title: '策略来源',
      value: (c: CapabilityItem) => (policyFor(c.id).revision ? '已设置' : '默认策略')
    }
  ];
  return (
    <ProPageContainer surface="admin">
      <section className="keeco-policy-flow" aria-label="企业能力授权策略">
        <header className="keeco-policy-header">
          <h2>能力策略</h2>
          <Button type="text" loading={busy} onClick={() => void refresh()}>
            刷新
          </Button>
        </header>
        {error && !draft && (
          <Alert
            type="error"
            showIcon
            title={error}
            action={<Button onClick={() => void refresh()}>重试</Button>}
          />
        )}
        {notice && <div role="status">{notice}</div>}
        <Form
          layout="vertical"
          className="keeco-policy-search"
          onFinish={() => setFilter({ term, domain })}
        >
          <Form.Item label="搜索能力" htmlFor="policy-capability">
            <Input
              id="policy-capability"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="名称、标识或来源"
              allowClear
            />
          </Form.Item>
          <Form.Item label="领域" htmlFor="policy-domain">
            <Select
              id="policy-domain"
              value={domain}
              allowClear
              placeholder="全部领域"
              onChange={setDomain}
              options={[...new Set(catalog.capabilities.map((c) => c.domain))]
                .sort()
                .map((v) => ({ value: v, label: v }))}
            />
          </Form.Item>
          <Button type="link" htmlType="submit">
            查询
          </Button>
        </Form>
        <div className="keeco-policy-table">
          <Table<CapabilityItem>
            rowKey="id"
            showHeader={Boolean(wideTable)}
            pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
            locale={{ emptyText: '没有匹配的能力' }}
            dataSource={catalog.capabilities.filter(
              (c) =>
                (!filter.domain || c.domain === filter.domain) && matchesCapability(c, filter.term)
            )}
            columns={[
              {
                title: '能力',
                render: (_, c) => {
                  const title = capabilityCopy(c).title || c.title;
                  return (
                    <div>
                      <Button
                        type="link"
                        aria-label={`查看${title}详情`}
                        onClick={() => {
                          setDraft({ ...policyFor(c.id) });
                          setConflict(false);
                          setError('');
                          setNotice('');
                        }}
                      >
                        {title}
                      </Button>
                      <div className="keeco-policy-secondary">{c.id}</div>
                      {!wideTable && (
                        <dl className="keeco-policy-record">
                          {metadata.map(({ title: label, value }) => (
                            <div key={label}>
                              <dt>{label}</dt>
                              <dd>{value(c)}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  );
                }
              },
              ...(wideTable
                ? metadata.map(({ title, value }) => ({
                    title,
                    key: title,
                    render: (_: unknown, c: CapabilityItem) => value(c)
                  }))
                : [])
            ]}
          />
        </div>
        <p className="keeco-policy-secondary">
          策略仅约束本企业资源；不会直接授予应用或智能体权限，也不改变个人授权。
        </p>
        <Modal
          title={capability ? capabilityCopy(capability).title : '企业能力授权策略'}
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
              {error && (
                <Alert
                  type="error"
                  showIcon
                  title={error}
                  action={
                    conflict ? (
                      <Button disabled={busy} onClick={() => void refresh(true)}>
                        读取最新规则
                      </Button>
                    ) : undefined
                  }
                />
              )}
              {capability.registered === false && (
                <div className="cap-guide">
                  {capability.unavailableReason ?? '该能力尚未启用，只能保存禁止使用规则。'}
                </div>
              )}
              <section className="cap-detail-section">
                <h3>本企业的使用规则</h3>
                <div className="cap-policy-choices">
                  <label className="cap-policy-choice">
                    <Checkbox
                      checked={draft.allowUse}
                      disabled={busy || (capability.registered === false && !draft.allowUse)}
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
                      disabled={busy || capability.registered === false || !draft.allowUse}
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
                      disabled={
                        busy ||
                        capability.registered === false ||
                        !draft.allowUse ||
                        !draft.allowDelegation
                      }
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
                <Button
                  type="primary"
                  disabled={conflict || (capability.registered === false && draft.allowUse)}
                  loading={busy}
                  onClick={() => void save()}
                >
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
