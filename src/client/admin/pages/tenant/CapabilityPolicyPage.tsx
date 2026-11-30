import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { ManagementToolbarContext } from '@keeco/shared/auth/ManagementScopeContext';
import { ContentState } from '@keeco/components/basic/ContentState';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Button, Form, Grid, Input, Select, Table } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import '@keeco/components/advanced/ConsolePolicy.css';
import {
  capabilityCopy,
  matchesCapability
} from '../../../app/plugins/capabilities/capabilityCopy';
import { apiGet, apiCommand, useActiveTenantScope } from '@keeco/shared/api';
import { type CapabilityItem } from '../../../app/plugins/capabilities/CapabilityDirectory';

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
type Screen = { kind: 'list' } | { kind: 'edit'; id: string } | { kind: 'saved'; id: string };
const endpoint = '/api/v1/capability-permission-policies';
const defaults = (id: string): Policy => ({
  capability: id,
  allowUse: true,
  allowDelegation: true,
  allowPersistent: true,
  requireConfirmation: false,
  revision: 0
});
function sameRules(left: Policy, right: Policy) {
  return (
    left.allowUse === right.allowUse &&
    left.allowDelegation === right.allowDelegation &&
    left.allowPersistent === right.allowPersistent &&
    Boolean(left.requireConfirmation) === Boolean(right.requireConfirmation)
  );
}
function resourceLabel(enterprise: string, domain: string) {
  const resource = domain === '知识' ? '知识库' : domain || '资源';
  return `${enterprise || '本企业'}提供的${resource}`;
}
function ruleLabel(policy: Policy) {
  if (!policy.allowUse) return '禁止使用';
  if (!policy.allowDelegation) return '不允许委托';
  if (policy.requireConfirmation) return '每次使用确认';
  if (!policy.allowPersistent) return '不允许保留企业资源授权';
  return '允许成员授权';
}
function effectFacts(policy: Policy) {
  const facts = [{ label: '允许使用', value: policy.allowUse ? '允许' : '禁止' }];
  if (!policy.allowUse) return facts;
  facts.push(
    { label: '允许成员委托执行', value: policy.allowDelegation ? '允许' : '禁止' },
    { label: '允许保留企业资源授权', value: policy.allowPersistent ? '允许' : '禁止' },
    { label: '每次使用都需确认', value: policy.requireConfirmation ? '需要' : '不需要' }
  );
  return facts;
}
function normalize(policy: Policy): Policy {
  return { ...policy, requireConfirmation: Boolean(policy.requireConfirmation) };
}

export default function CapabilityPolicyPage() {
  const tenantId = useActiveTenantScope();
  return <EnterprisePolicy key={tenantId ?? ''} tenantId={tenantId} />;
}

function EnterprisePolicy({ tenantId }: { tenantId: string | null }) {
  const enterprise = useContext(ManagementToolbarContext)?.name ?? '';
  const { md: wideTable } = Grid.useBreakpoint();
  const heading = useRef<HTMLHeadingElement>(null);
  const [data, setData] = useState<Catalog>();
  const [screen, setScreen] = useState<Screen>({ kind: 'list' });
  const [draft, setDraft] = useState<Policy>();
  const [baseline, setBaseline] = useState<Policy>();
  const [latest, setLatest] = useState<Policy>();
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [term, setTerm] = useState('');
  const [domain, setDomain] = useState('all');
  const [filter, setFilter] = useState<{ term: string; domain: string }>({
    term: '',
    domain: 'all'
  });
  const load = useCallback(async () => {
    const next = await apiGet<Catalog>(endpoint, { query: { tenantId } });
    if (next.tenantId !== tenantId) throw new Error('企业范围已变更');
    setData({ ...next, policies: next.policies.map(normalize) });
    setError('');
    return next;
  }, [tenantId]);
  const policyFor = useCallback(
    (id: string, source = data) =>
      normalize(source?.policies.find((policy) => policy.capability === id) ?? defaults(id)),
    [data]
  );
  const open = (id: string) => {
    const policy = policyFor(id);
    setDraft(policy);
    setBaseline(policy);
    setLatest(undefined);
    setConflict(false);
    setFailure('');
    setError('');
    setScreen({ kind: 'edit', id });
  };
  const refresh = async (reread = false) => {
    setBusy(true);
    try {
      const next = await load();
      if (screen.kind === 'edit' && draft) {
        const current = normalize(
          next.policies.find((policy) => policy.capability === draft.capability) ??
            defaults(draft.capability)
        );
        if (reread) {
          setDraft({ ...draft, revision: current.revision });
          setBaseline(current);
          setLatest(current);
          setConflict(false);
          setFailure('');
        } else if (current.revision !== draft.revision) setConflict(true);
        else if (baseline && sameRules(draft, baseline)) {
          setDraft(current);
          setBaseline(current);
        }
      }
    } catch (reason) {
      if (denied(reason)) {
        setData(undefined);
        setDraft(undefined);
        setScreen({ kind: 'list' });
      }
      setError('无法读取企业授权策略。');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load().catch(() => setError('无法读取企业授权策略。'));
  }, [load]);
  useEffect(() => {
    if (screen.kind !== 'list') heading.current?.focus();
  }, [screen]);
  const catalog = data?.tenantId === tenantId ? data : undefined;
  const selectedId = screen.kind === 'list' ? undefined : screen.id;
  const capability = catalog?.capabilities.find((item) => item.id === selectedId);
  const savedPolicy = selectedId ? policyFor(selectedId) : undefined;
  useManagementDraft(
    Boolean(screen.kind === 'edit' && draft && baseline && !sameRules(draft, baseline)),
    busy
  );
  const save = async () => {
    if (!catalog || !draft || !capability || busy || conflict) return;
    if (capability.registered === false && draft.allowUse) return;
    const changes = commitRules(draft, capability.registered !== false);
    setBusy(true);
    setFailure('');
    setError('');
    try {
      const result = await apiCommand<{ revision: number }>(endpoint, { ...changes, tenantId });
      const saved = { ...changes, revision: result.revision };
      setData({
        ...catalog,
        policies: [
          ...catalog.policies.filter((policy) => policy.capability !== saved.capability),
          saved
        ]
      });
      setDraft(undefined);
      setBaseline(saved);
      setLatest(undefined);
      setScreen({ kind: 'saved', id: saved.capability });
    } catch (reason) {
      const status =
        reason && typeof reason === 'object' && 'status' in reason ? reason.status : undefined;
      if (status === 401 || status === 403) {
        setData(undefined);
        setDraft(undefined);
        setScreen({ kind: 'list' });
        setError('无权修改企业策略。');
      } else if (status === 409) {
        setConflict(true);
        setFailure('');
      } else setFailure('策略未保存，请重试。当前修改仍保留。');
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
              type="primary"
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
  const title = capability ? capabilityCopy(capability).title || capability.title : '能力策略';
  const scope = capability ? resourceLabel(enterprise, capability.domain) : '';
  const registered = Boolean(capability && capability.registered !== false);
  const leave = () => {
    if (busy) return;
    setDraft(undefined);
    setConflict(false);
    setFailure('');
    setScreen({ kind: 'list' });
  };
  return (
    <ProPageContainer surface="admin">
      <section className="keeco-policy-flow" aria-label="企业能力授权策略">
        <header className="keeco-policy-header">
          <h2 ref={heading} tabIndex={-1}>
            {screen.kind === 'list' ? '能力策略' : title}
          </h2>
          <div className="keeco-policy-actions">
            <Button type="link" loading={busy} onClick={() => void refresh(false)}>
              刷新
            </Button>
            {screen.kind === 'saved' && (
              <StatusNotice as="span" tone="success" className="keeco-policy-saved" role="status">
                企业策略已保存
              </StatusNotice>
            )}
            {screen.kind === 'edit' && !conflict && registered && (
              <Button type="link" disabled={busy} onClick={leave}>
                取消
              </Button>
            )}
            {screen.kind !== 'list' && (screen.kind === 'saved' || !registered) && !conflict && (
              <Button type="link" disabled={busy} onClick={leave}>
                返回能力策略
              </Button>
            )}
            {screen.kind === 'edit' && !conflict && capability && (
              <Button
                type="primary"
                disabled={capability.registered === false && Boolean(draft?.allowUse)}
                loading={busy}
                onClick={() => void save()}
              >
                保存策略
              </Button>
            )}
          </div>
        </header>
        {screen.kind === 'list' ? (
          <PolicyList
            catalog={catalog}
            wide={Boolean(wideTable)}
            term={term}
            domain={domain}
            filter={filter}
            error={error}
            policyFor={(id) => policyFor(id)}
            onTerm={setTerm}
            onDomain={setDomain}
            onFilter={() => setFilter({ term, domain })}
            onOpen={open}
            onRetry={() => void refresh()}
          />
        ) : capability && savedPolicy && (screen.kind === 'saved' || draft) ? (
          screen.kind === 'saved' ? (
            <PolicyReceipt scope={scope} policy={savedPolicy} />
          ) : draft ? (
            <PolicyEditor
              capability={capability}
              title={title}
              scope={scope}
              draft={draft}
              latest={latest}
              conflict={conflict}
              failure={failure}
              busy={busy}
              onDraft={setDraft}
              onReread={() => void refresh(true)}
            />
          ) : null
        ) : (
          <ContentState layout="fill" tone="error" title="这项能力已不在当前企业范围。" />
        )}
      </section>
    </ProPageContainer>
  );
}

function PolicyList({
  catalog,
  wide,
  term,
  domain,
  filter,
  error,
  policyFor,
  onTerm,
  onDomain,
  onFilter,
  onOpen,
  onRetry
}: {
  catalog: Catalog;
  wide: boolean;
  term: string;
  domain: string;
  filter: { term: string; domain: string };
  error: string;
  policyFor: (id: string) => Policy;
  onTerm: (value: string) => void;
  onDomain: (value: string) => void;
  onFilter: () => void;
  onOpen: (id: string) => void;
  onRetry: () => void;
}) {
  const domains = [...new Set(catalog.capabilities.map((item) => item.domain))].sort();
  const metadata = [
    { title: '领域', value: (item: CapabilityItem) => item.domain },
    {
      title: '可用性',
      value: (item: CapabilityItem) => (item.registered === false ? '尚未启用' : '可用')
    },
    { title: '企业使用规则', value: (item: CapabilityItem) => ruleLabel(policyFor(item.id)) },
    {
      title: '策略来源',
      value: (item: CapabilityItem) => (policyFor(item.id).revision ? '已设置' : '默认策略')
    }
  ];
  return (
    <>
      {error && (
        <Notice
          tone="error"
          title="无法读取企业授权策略"
          body="当前列表仍是上次读取的结果。"
          action="重试"
          onAction={onRetry}
        />
      )}
      <Form layout="vertical" className="keeco-policy-search" onFinish={onFilter}>
        <Form.Item label="搜索能力" htmlFor="policy-capability">
          <Input
            id="policy-capability"
            value={term}
            onChange={(event) => onTerm(event.target.value)}
            placeholder="名称、标识或来源"
            allowClear
          />
        </Form.Item>
        <Form.Item label="领域" htmlFor="policy-domain">
          <Select
            id="policy-domain"
            value={domain}
            onChange={onDomain}
            options={[
              { value: 'all', label: '全部' },
              ...domains.map((value) => ({ value, label: value }))
            ]}
          />
        </Form.Item>
        <Button variant="outlined" htmlType="submit">
          查询
        </Button>
      </Form>
      <div className="keeco-policy-table">
        <Table<CapabilityItem>
          rowKey="id"
          showHeader={wide}
          pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
          locale={{ emptyText: '没有匹配的能力' }}
          dataSource={catalog.capabilities.filter(
            (item) =>
              (filter.domain === 'all' || item.domain === filter.domain) &&
              matchesCapability(item, filter.term)
          )}
          onRow={(item) => ({ onClick: () => onOpen(item.id), style: { cursor: 'pointer' } })}
          columns={[
            {
              title: '能力',
              render: (_, item) => {
                const name = capabilityCopy(item).title || item.title;
                return (
                  <div>
                    <Button
                      type="text"
                      inline
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(item.id);
                      }}
                    >
                      {name}
                    </Button>
                    <div className="keeco-policy-secondary">{item.id}</div>
                    {!wide && (
                      <dl className="keeco-policy-record">
                        {metadata.map(({ title, value }) => (
                          <div key={title}>
                            <dt>{title}</dt>
                            <dd>{value(item)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                );
              }
            },
            ...(wide
              ? metadata.map(({ title, value }) => ({
                  title,
                  key: title,
                  render: (_: unknown, item: CapabilityItem) => value(item)
                }))
              : [])
          ]}
        />
      </div>
      <p className="keeco-policy-secondary">
        策略仅约束本企业资源；不会直接授予应用或智能体权限，也不改变个人授权。
      </p>
    </>
  );
}

function PolicyEditor({
  capability,
  title,
  scope,
  draft,
  latest,
  conflict,
  failure,
  busy,
  onDraft,
  onReread
}: {
  capability: CapabilityItem;
  title: string;
  scope: string;
  draft: Policy;
  latest?: Policy;
  conflict: boolean;
  failure: string;
  busy: boolean;
  onDraft: (policy: Policy) => void;
  onReread: () => void;
}) {
  const registered = capability.registered !== false;
  const blocked = registered && !draft.allowUse;
  const delegationBlocked = blocked || !draft.allowDelegation;
  return (
    <>
      {conflict && (
        <Notice
          tone="error"
          title="策略未保存"
          body="策略已被他人修改。当前草稿保留，请重新读取后核对。"
          action="重新读取"
          onAction={onReread}
        />
      )}
      {failure && <Notice tone="error" title="策略未保存" body={failure} />}
      <Property label="能力" value={`${title} · ${capability.id}`} />
      {registered && <Property label="资源范围" value={scope} />}
      {!registered && (
        <Notice
          title="能力尚未启用"
          body="当前不能调用。保存策略不会自动启用这项能力，也不会授予资源访问。"
        />
      )}
      {registered && <div className="keeco-policy-divider" />}
      {registered && <h3 className="keeco-policy-section-title">使用规则</h3>}
      <RuleSelect
        id="policy-allow-use"
        label="允许使用这项企业能力"
        disabled={busy}
        value={draft.allowUse ? 'allow' : 'deny'}
        options={[
          { value: 'allow', label: '允许' },
          { value: 'deny', label: '禁止' }
        ]}
        onChange={(value) => onDraft({ ...draft, allowUse: value === 'allow' })}
      />
      {registered && (
        <RuleSelect
          id="policy-allow-delegation"
          label="允许成员委托执行"
          disabled={busy || blocked}
          value={blocked ? 'na' : draft.allowDelegation ? 'allow' : 'deny'}
          options={choiceOptions(blocked)}
          onChange={(value) => onDraft({ ...draft, allowDelegation: value === 'allow' })}
        />
      )}
      {registered && (
        <RuleSelect
          id="policy-allow-persistent"
          label="允许保留企业资源授权"
          disabled={busy || delegationBlocked}
          value={delegationBlocked ? 'na' : draft.allowPersistent ? 'allow' : 'deny'}
          options={choiceOptions(delegationBlocked)}
          onChange={(value) => onDraft({ ...draft, allowPersistent: value === 'allow' })}
        />
      )}
      <RuleSelect
        id="policy-confirmation"
        label="每次使用都需确认"
        disabled={busy || blocked}
        value={blocked ? 'na' : draft.requireConfirmation ? 'need' : 'skip'}
        options={
          blocked
            ? [{ value: 'na', label: '不适用' }]
            : [
                { value: 'need', label: '需要' },
                { value: 'skip', label: '不需要' }
              ]
        }
        onChange={(value) => onDraft({ ...draft, requireConfirmation: value === 'need' })}
      />
      {registered && (
        <p className="keeco-policy-secondary">成员及其委托执行均不能超出原有资源权限。</p>
      )}
      {registered && !draft.allowUse && (
        <Notice
          title="保存后的影响"
          body={`后续使用本企业${title}能力时将被新策略限制。个人资源和个人授权保留。`}
        />
      )}
      {latest && !sameRules(draft, latest) && (
        <div className="keeco-policy-facts">
          <h3 className="keeco-policy-section-title">已读取的规则</h3>
          <Property label="资源范围" value={scope} />
          {effectFacts(latest).map((fact) => (
            <Property key={fact.label} label={fact.label} value={fact.value} />
          ))}
        </div>
      )}
    </>
  );
}

function PolicyReceipt({ scope, policy }: { scope: string; policy: Policy }) {
  return (
    <>
      <Property label="资源范围" value={scope} />
      {effectFacts(policy).map((fact) => (
        <Property key={fact.label} label={fact.label} value={fact.value} />
      ))}
      <p className="keeco-policy-secondary">后续使用按新策略检查；此回执不表示已有运行已经停止。</p>
    </>
  );
}

function Property({ label, value }: { label: string; value: string }) {
  return (
    <div className="keeco-policy-property">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Notice({
  title,
  body,
  tone = 'warning',
  action,
  onAction
}: {
  title: string;
  body: string;
  tone?: 'warning' | 'error';
  action?: string;
  onAction?: () => void;
}) {
  return (
    <>
      <StatusNotice
        as="div"
        tone={tone === 'error' ? 'error' : 'info'}
        className={`keeco-policy-notice keeco-policy-notice--${tone}`}
        role={tone === 'error' ? 'alert' : 'status'}
      >
        <strong>{title}</strong>
        <p>{body}</p>
      </StatusNotice>
      {action && onAction && (
        <Button type="link" onClick={onAction}>
          {action}
        </Button>
      )}
    </>
  );
}

function RuleSelect({
  id,
  label,
  value,
  disabled,
  options,
  onChange
}: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="keeco-policy-field">
      <span id={`${id}-label`}>{label}</span>
      <Select
        id={id}
        aria-labelledby={`${id}-label`}
        disabled={disabled}
        value={value}
        options={options}
        onChange={onChange}
      />
    </div>
  );
}

function choiceOptions(blocked: boolean) {
  return blocked
    ? [{ value: 'na', label: '不适用' }]
    : [
        { value: 'allow', label: '允许' },
        { value: 'deny', label: '禁止' }
      ];
}

function commitRules(draft: Policy, registered: boolean): Policy {
  if (!draft.allowUse)
    return {
      ...draft,
      allowDelegation: false,
      allowPersistent: false,
      requireConfirmation: registered ? false : Boolean(draft.requireConfirmation)
    };
  if (!draft.allowDelegation) return { ...draft, allowPersistent: false };
  return draft;
}

function denied(reason: unknown) {
  return Boolean(
    reason &&
    typeof reason === 'object' &&
    'status' in reason &&
    (reason.status === 403 || reason.status === 401)
  );
}
