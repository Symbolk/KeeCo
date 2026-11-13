import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Switch, Select, Alert, Modal, UnifiedSearchInput } from '@keeco/components/basic';

import { apiCommand, apiGet } from '@keeco/shared/api';
import {
  CapabilityDirectory,
  CapabilityRowInfo,
  CapabilityDetails,
  CapabilityStatus,
  CapabilityEmpty,
  type CapabilityItem
} from '../plugins/capabilities/CapabilityDirectory';
import './permissions.css';
import { capabilityCopy } from '../plugins/capabilities/capabilityCopy';

interface Context {
  id: string;
  name: string;
  canRemember: boolean;
}
type PermissionMode = 'unset' | 'allow' | 'deny';
interface Capability extends CapabilityItem {
  delegated: boolean;
  contexts: Context[];
  enabled?: boolean;
  configured?: boolean;
  migratedFrom?: string | null;
  defaultAllowed?: boolean;
  mode?: PermissionMode;
  canAuthorize?: boolean;
  authorizationContextIds?: string[];
  settingsRevision?: number;
  definitionDigest: string;
}
interface Catalog {
  taskConfirmations?: {
    id: string;
    runId: string;
    format?: string;
    title: string;
    expiresAt: string;
    revokedAt: string | null;
  }[];
  capabilities: Capability[];
  records?: {
    id: string;
    capability: string;
    executorKey: string;
    createdAt: string;
    basis: string;
    destination?: string;
  }[];
  executorKey?: string;
  executorNames?: Record<string, string>;
  executors?: string[];
}
interface SettingChange {
  capability: string;
  enabled: boolean;
  revision: number;
  mode?: PermissionMode;
}
interface BatchChange {
  label: string;
  enabled: boolean;
  items: Capability[];
  skipped: Capability[];
}
const endpoint = '/api/v1/account/capability-authorizations';

export default function CapabilityAuthorizationPage({
  embedded = false,
  active = true,
  capabilityIds,
  executorKeys,
  applicationId,
  compact = false,
  systemScope = false,
  hideUnusedHistory = false,
  descriptions
}: {
  embedded?: boolean;
  active?: boolean;
  capabilityIds?: readonly string[];
  executorKeys?: readonly string[];
  applicationId?: string;
  /** Single-plugin settings use the same policy controls without the global directory toolbar. */
  compact?: boolean;
  systemScope?: boolean;
  hideUnusedHistory?: boolean;
  descriptions?: Readonly<Record<string, string>>;
} = {}) {
  const applicationEndpoint = applicationId
    ? `/api/v1/applications/${encodeURIComponent(applicationId)}/permissions`
    : undefined;
  const settings = useSettingsLayout();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [executorKey, setExecutorKey] = useState(
    () =>
      executorKeys?.[0] ??
      new URLSearchParams(window.location.search).get('executorKey') ??
      'builtin:assistant'
  );
  const [data, setData] = useState<Catalog>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'catalog' | 'grants' | 'records'>('catalog');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | undefined>(
    () => new URLSearchParams(window.location.search).get('capability') ?? undefined
  );
  const [batch, setBatch] = useState<BatchChange>();
  const [batchError, setBatchError] = useState('');
  const requestVersion = useRef(0);
  const inFlight = useRef<Promise<void> | undefined>(undefined);
  const mounted = useRef(false);
  const writing = useRef(false);
  const refreshQueued = useRef(false);
  const load = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    const version = ++requestVersion.current;
    const request = apiGet<Catalog>(
      applicationEndpoint ?? endpoint,
      applicationEndpoint
        ? { inheritTenantScope: false }
        : { query: systemScope ? { scope: 'system' } : { executorKey } }
    )
      .then((value) => {
        if (mounted.current && requestVersion.current === version) {
          setData({
            ...value,
            capabilities: capabilityIds
              ? value.capabilities.filter(
                  (item) =>
                    capabilityIds.includes(item.id) &&
                    (!hideUnusedHistory ||
                      item.registered !== false ||
                      item.configured ||
                      item.enabled ||
                      item.mode === 'deny' ||
                      item.mode === 'allow')
                )
              : value.capabilities,
            records: capabilityIds
              ? value.records?.filter((record) => capabilityIds.includes(record.capability))
              : value.records,
            executors: executorKeys
              ? value.executors?.filter((key) => executorKeys.includes(key))
              : value.executors
          });
          setError('');
        }
      })
      .catch((error: unknown) => {
        if (mounted.current && requestVersion.current === version) throw error;
      })
      .finally(() => {
        if (inFlight.current === request) inFlight.current = undefined;
      });
    inFlight.current = request;
    return request;
  }, [
    executorKey,
    capabilityIds,
    executorKeys,
    applicationEndpoint,
    systemScope,
    hideUnusedHistory
  ]);
  useEffect(() => {
    if (!active) return;
    mounted.current = true;
    const reload = () => {
      if (writing.current) {
        refreshQueued.current = true;
        return;
      }
      void load().catch(() => {
        if (mounted.current) setError('授权信息暂时无法读取，请重试。');
      });
    };
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail === requestVersion) return;
      requestVersion.current++;
      inFlight.current = undefined;
      reload();
    };
    reload();
    window.addEventListener('keeco:authorizations-changed', changed);
    window.addEventListener('focus', reload);
    return () => {
      mounted.current = false;
      requestVersion.current++;
      inFlight.current = undefined;
      window.removeEventListener('keeco:authorizations-changed', changed);
      window.removeEventListener('focus', reload);
    };
  }, [load, active]);
  const beginWrite = () => {
    if (writing.current) return false;
    writing.current = true;
    // Reads begun before the write must not overwrite its confirmed result.
    requestVersion.current++;
    inFlight.current = undefined;
    setBusy(true);
    return true;
  };
  const finishWrite = () => {
    writing.current = false;
    setBusy(false);
    if (refreshQueued.current) {
      refreshQueued.current = false;
      void load().catch(() => setError('授权信息暂时无法读取，请重试。'));
    }
  };
  const applyChanges = (changes: SettingChange[]) => {
    const byId = new Map(changes.map((c) => [c.capability, c]));
    setData(
      (current) =>
        current && {
          ...current,
          capabilities: current.capabilities.map((c) => {
            const change = byId.get(c.id);
            return change
              ? {
                  ...c,
                  configured: true,
                  defaultAllowed: false,
                  enabled: change.enabled,
                  mode: change.mode ?? (change.enabled ? 'allow' : 'deny'),
                  settingsRevision: change.revision,
                  migratedFrom: null
                }
              : c;
          })
        }
    );
  };
  const mutate = async (work: () => Promise<SettingChange[]>, success: string) => {
    if (!beginWrite()) return;
    setError('');
    setNotice('');
    try {
      applyChanges(await work());
      setNotice(success);
      window.dispatchEvent(
        new CustomEvent('keeco:authorizations-changed', { detail: requestVersion })
      );
    } catch {
      // A failed response can follow a committed write; read back authoritative state.
      try {
        await load();
      } catch {
        /* Keep the last confirmed state until retry. */
      }
      setError('保存失败或权限已变化，请刷新后核对。');
    } finally {
      finishWrite();
    }
  };
  const allowed = data?.capabilities.filter((c) => c.enabled && c.registered !== false) ?? [];
  const capability = data?.capabilities.find((c) => c.id === selected);
  const open = (c: Capability) => {
    setSelected(c.id);
    setNotice('');
  };
  const status = (c: Capability) => {
    if (c.registered === false)
      return <CapabilityStatus tone="muted">{interfaceCopy('暂不可用')}</CapabilityStatus>;
    if (c.mode === 'allow' && !c.enabled)
      return <CapabilityStatus tone="warning">{interfaceCopy('需重新授权')}</CapabilityStatus>;
    if (c.canAuthorize === false)
      return <CapabilityStatus tone="warning">{interfaceCopy('不支持持续授权')}</CapabilityStatus>;
    return (
      <CapabilityStatus tone={c.enabled || c.defaultAllowed ? 'success' : 'muted'}>
        {interfaceCopy(
          c.enabled
            ? '持续允许'
            : c.defaultAllowed
              ? '默认允许'
              : c.mode === 'deny' || (c.configured && c.mode !== 'unset')
                ? '已停用'
                : '未设置'
        )}
      </CapabilityStatus>
    );
  };
  const changeMode = (c: Capability, mode: PermissionMode) =>
    mutate(
      async () =>
        (
          await apiCommand<{ changes: SettingChange[] }>(
            applicationEndpoint
              ? `${applicationEndpoint}/mode`
              : '/api/v1/account/capability-settings/mode',
            {
              ...(applicationEndpoint ? {} : systemScope ? { scope: 'system' } : { executorKey }),
              capability: c.id,
              mode,
              definitionDigest: c.definitionDigest,
              revision: c.settingsRevision ?? 0
            }
          )
        ).changes,
      mode === 'allow' ? '已保存持续授权。' : mode === 'unset' ? '已设为未设置。' : '已撤销授权。'
    );
  const canEnable = (c: Capability) =>
    !c.defaultAllowed && c.registered !== false && c.canAuthorize !== false;
  const permissionControl = (c: Capability) => (
    <Select
      className="cap-permission-mode"
      aria-label={interfaceCopy('{{v0}}的授权方式', { v0: capabilityCopy(c).title })}
      value={
        c.defaultAllowed
          ? 'default'
          : c.mode === 'allow' && !c.enabled
            ? 'stale'
            : (c.mode ?? (c.enabled ? 'allow' : c.configured ? 'deny' : 'unset'))
      }
      disabled={busy || c.defaultAllowed}
      options={[
        ...(c.defaultAllowed
          ? [{ value: 'default', label: interfaceCopy('默认允许'), disabled: true }]
          : []),
        ...(c.mode === 'allow' && !c.enabled
          ? [{ value: 'stale', label: interfaceCopy('需重新授权'), disabled: true }]
          : []),
        { value: 'unset', label: interfaceCopy('未设置') },
        {
          value: 'allow',
          label: interfaceCopy('持续允许'),
          disabled: c.canAuthorize === false || c.registered === false
        },
        { value: 'deny', label: interfaceCopy('撤销授权') }
      ]}
      onChange={(mode: PermissionMode | 'default' | 'stale') => {
        if (mode !== 'default' && mode !== 'stale') void changeMode(c, mode);
      }}
    />
  );
  const prepareBatch = (scope: Capability[], label: string, enabled: boolean) => {
    if (busy) return;
    const items = scope.filter((c) =>
      enabled ? canEnable(c) && !c.enabled : c.enabled || c.mode === 'allow'
    );
    if (!items.length) return;
    setBatch({
      label,
      enabled,
      items: items.map((c) => ({ ...c })),
      skipped: enabled ? scope.filter((c) => !canEnable(c)) : []
    });
    setBatchError('');
    setNotice('');
  };
  const saveBatch = async () => {
    if (!batch || !beginWrite()) return;
    setBatchError('');
    try {
      const result = await apiCommand<{ changes: SettingChange[] }>(
        applicationEndpoint
          ? `${applicationEndpoint}/batch`
          : '/api/v1/account/capability-settings/batch',
        {
          ...(applicationEndpoint ? {} : systemScope ? { scope: 'system' } : { executorKey }),
          enabled: batch.enabled,
          items: batch.items.map((c) => ({
            capability: c.id,
            revision: c.settingsRevision ?? 0,
            definitionDigest: c.definitionDigest
          }))
        }
      );
      applyChanges(result.changes);
      setBatch(undefined);
      setNotice(`已${batch.enabled ? '允许' : '关闭'} ${batch.items.length} 项操作。`);
    } catch {
      setBatchError('未能完成保存，或授权状态已变化。请关闭弹窗，刷新列表后重新确认。');
      setError('未能确认批量修改结果，请刷新列表后核对。');
      // A connection may fail after commit: never optimistically show the requested state.
      try {
        await load();
      } catch {
        setError('列表暂时无法刷新，请重试。');
      }
    } finally {
      finishWrite();
    }
  };
  const bulkControl = (scope: Capability[], label: string) => {
    const eligible = scope.filter((c) => canEnable(c) || c.enabled || c.mode === 'allow');
    const hasSavedAuthorization = eligible.some((c) => c.enabled || c.mode === 'allow');
    const count = eligible.filter((c) => c.enabled).length;
    const all = eligible.length > 0 && count === eligible.length;
    const scopeName = `${label}分组全部操作`;
    return (
      <div className="cap-bulk-control">
        <div className="cap-bulk-label">
          <span>{interfaceCopy('全部持续允许')}</span>
          <small>
            {eligible.length
              ? interfaceCopy('{{v0}}/{{v1}} 已允许', { v0: count, v1: eligible.length })
              : interfaceCopy('暂不可用')}
          </small>
        </div>
        {hasSavedAuthorization && !all && (
          <Button
            type="text"
            disabled={busy}
            aria-label={interfaceCopy('关闭{{v0}}', { v0: scopeName })}
            onClick={() => prepareBatch(scope, label, false)}
          >
            {interfaceCopy('全部关闭')}
          </Button>
        )}
        <Switch
          aria-label={interfaceCopy('允许{{v0}}', { v0: scopeName })}
          checked={all}
          disabled={busy || !eligible.length}
          onChange={(enabled) => prepareBatch(scope, label, enabled)}
        />
      </div>
    );
  };
  return (
    <section
      className={`capability-permissions cap-page${applicationId || (embedded && capabilityIds) ? ' capability-permissions--application' : ''}${compact ? ' capability-permissions--compact' : ''}`}
      aria-label={interfaceCopy('能力与授权')}
    >
      {!settings && !embedded && (
        <header className="cap-page-header cap-page-header--inline">
          <div>
            <h1>{interfaceCopy('能力与授权')}</h1>
          </div>
        </header>
      )}
      {error && !capability && (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            <Button type="text" onClick={() => void load().catch(() => setError('读取失败'))}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      {notice &&
        !capability &&
        (compact ? (
          <p className="application-permission-notice" role="status">
            {notice}
          </p>
        ) : (
          <Alert
            type="success"
            showIcon
            title={notice}
            closable={{ afterClose: () => setNotice('') }}
          />
        ))}
      {!applicationId && !(systemScope && compact && (data?.capabilities.length ?? 0) <= 8) && (
        <div className="cap-catalog-toolbar">
          {!systemScope && (
            <Select
              className="cap-executor-select"
              aria-label={interfaceCopy('执行主体')}
              value={executorKey}
              disabled={busy}
              options={(data?.executors ?? [executorKey]).map((key) => ({
                value: key,
                label:
                  data?.executorNames?.[key] ??
                  (key === 'builtin:assistant' ? 'KeeCo 内置助手' : key)
              }))}
              onChange={(key: string) => {
                setExecutorKey(key);
                setData(undefined);
                setSelected(undefined);
                setNotice('');
                setError('');
              }}
            />
          )}
          {compact ? null : embedded ? (
            <Select
              aria-label={interfaceCopy('授权记录范围')}
              value={tab}
              options={[
                { value: 'catalog', label: interfaceCopy('全部能力') },
                { value: 'grants', label: interfaceCopy('我的授权') },
                { value: 'records', label: interfaceCopy('调用记录') }
              ]}
              onChange={setTab}
            />
          ) : (
            <div className="cap-tabs" role="tablist" aria-label={interfaceCopy('授权管理')}>
              <Button
                htmlType="button"
                role="tab"
                aria-selected={tab === 'catalog'}
                aria-controls="cap-catalog-panel"
                id="cap-catalog-tab"
                onClick={() => setTab('catalog')}
              >
                {interfaceCopy('系统能力')}
              </Button>
              <Button
                htmlType="button"
                role="tab"
                aria-selected={tab === 'grants'}
                aria-controls="cap-grants-panel"
                id="cap-grants-tab"
                onClick={() => setTab('grants')}
              >
                {interfaceCopy('我的授权')}
              </Button>
              <Button
                htmlType="button"
                role="tab"
                aria-selected={tab === 'records'}
                aria-controls="cap-records-panel"
                id="cap-records-tab"
                onClick={() => setTab('records')}
              >
                {interfaceCopy('调用记录')}
              </Button>
            </div>
          )}
          {(!compact || (data?.capabilities.length ?? 0) > 8) && (
            <UnifiedSearchInput
              className="cap-toolbar-search"
              allowClear

              aria-label={interfaceCopy('搜索系统能力')}
              placeholder={interfaceCopy('搜索能力名称或用途')}
              value={query}
              onChange={(e) => setQuery(e)}
            />
          )}
        </div>
      )}
      {!data && !error && <p role="status">{interfaceCopy('正在读取授权…')}</p>}
      {data && (
        <div
          id={`cap-${tab}-panel`}
          role={embedded ? 'region' : 'tabpanel'}
          aria-label={embedded ? interfaceCopy('授权记录') : undefined}
          aria-labelledby={embedded ? undefined : `cap-${tab}-tab`}
        >
          {tab === 'grants' &&
            data.taskConfirmations?.map((grant) => (
              <div className="cap-batch-item" key={grant.id}>
                <strong>{grant.title}</strong>
                <span>
                  {grant.revokedAt
                    ? '已撤销'
                    : Date.parse(grant.expiresAt) <= Date.now()
                      ? '已过期'
                      : `本任务的 ${({ pptx: 'PPT', docx: 'Word', xlsx: 'Excel', pdf: 'PDF', markdown: 'Markdown', text: '文本', code: '代码' } as Record<string, string>)[grant.format ?? 'pptx'] ?? '文档'} · 编辑、预览、生成下载文件`}
                </span>
                <time dateTime={grant.expiresAt}>
                  最晚 {new Date(grant.expiresAt).toLocaleString()}
                </time>
                {!grant.revokedAt && Date.parse(grant.expiresAt) > Date.now() && (
                  <Button
                    type="text"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError('');
                      try {
                        await apiCommand(
                          `/api/v1/account/office-task-authorizations/${encodeURIComponent(grant.id)}/revoke`,
                          {}
                        );
                        await load();
                      } catch {
                        setError('撤销未完成，请重试。');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    撤销本任务授权
                  </Button>
                )}
              </div>
            ))}
          {tab === 'records' ? (
            data.records?.length ? (
              <div className="cap-authorization-records">
                {data.records.map((record) => {
                  const capability = data.capabilities.find(
                    (entry) => entry.id === record.capability
                  );
                  return (
                    <div key={record.id} className="cap-batch-item">
                      <strong>
                        {capability ? capabilityCopy(capability).title : record.capability}
                      </strong>
                      <span>
                        {record.basis === 'application-declaration'
                          ? `已申报 · ${record.destination ?? '本机个人日程'}`
                          : interfaceCopy('本任务完全访问')}{' '}
                        · {data.executorNames?.[record.executorKey] ?? record.executorKey}
                      </span>
                      <time dateTime={record.createdAt}>
                        {new Date(record.createdAt).toLocaleString()}
                      </time>
                    </div>
                  );
                })}
              </div>
            ) : (
              <CapabilityEmpty title={interfaceCopy('暂无调用授权记录')} />
            )
          ) : tab === 'grants' && !allowed.length ? (
            <CapabilityEmpty title={interfaceCopy('暂无持续授权')} />
          ) : (
            <CapabilityDirectory
              scoped={!!applicationId || (embedded && !!capabilityIds)}
              key={tab}
              capabilities={tab === 'catalog' ? data.capabilities : allowed}
              authorizationNavigation={{
                capabilities: data.capabilities,
                isAllowed: (c) => c.enabled === true && c.registered !== false
              }}
              search={{ query: applicationId ? '' : query, onChange: setQuery }}
              renderGroupAction={(domain) =>
                bulkControl(
                  data.capabilities.filter((c) => c.domain === domain),
                  domain
                )
              }
              renderRow={(c) => (
                <>
                  <CapabilityRowInfo
                    capability={c}
                    description={descriptions?.[c.id]}
                    securityConfigured={(c.settingsRevision ?? 0) > 0}
                    onClick={() => open(c)}
                  />
                  {(c.registered === false ||
                    c.canAuthorize === false ||
                    (c.mode === 'allow' && !c.enabled)) && (
                    <div className="cap-row-status">
                      {status(c)}
                      {c.registered === false && <small>{interfaceCopy('查看启用条件')}</small>}
                    </div>
                  )}
                  {c.migratedFrom === 'account:agents' && (
                    <span className="cap-scope-note">
                      {interfaceCopy('沿用原账号授权，仅限迁移时已有原生智能体')}
                    </span>
                  )}
                  {permissionControl(c)}
                </>
              )}
            />
          )}
        </div>
      )}
      <Modal
        title={batch?.enabled ? interfaceCopy('确认批量授权') : interfaceCopy('确认批量关闭')}
        overlaySize="wide"
        centered
        open={!!batch}
        onCancel={() => {
          if (!busy) setBatch(undefined);
        }}
        onOk={() => void saveBatch()}
        okText={
          batch?.enabled
            ? interfaceCopy('允许这 {{v0}} 项操作', { v0: batch.items.length })
            : interfaceCopy('关闭这 {{v0}} 项操作', { v0: batch?.items.length ?? 0 })
        }
        cancelText={interfaceCopy('取消')}
        confirmLoading={busy}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
        destroyOnHidden
      >
        {batch && (
          <div className="cap-batch-notice">
            {batchError && <Alert type="error" showIcon title={batchError} />}
            <h3>
              {batch.enabled ? interfaceCopy('将允许') : interfaceCopy('将关闭')}「{batch.label}
              {interfaceCopy('」中的 ')}
              {batch.items.length}
              {interfaceCopy(' 项操作')}
            </h3>
            {!applicationId && <p>{interfaceCopy('范围：以下全部操作，不受列表筛选影响。')}</p>}
            <p>
              {interfaceCopy(
                batch.enabled
                  ? '仅授权本次清单，不扩大资料访问权限；会话审批与企业限制仍生效。新增操作不自动授权。'
                  : '关闭后停止后续调用，已完成的操作和资料访问权限不变。'
              )}
            </p>
            {!!batch.skipped.length && (
              <p>
                {interfaceCopy('另有 ')}
                {batch.skipped.length}
                {interfaceCopy(' 项暂时不可用或不允许授权，本次不会开启：')}
                {batch.skipped.map((c) => capabilityCopy(c).title).join('、')}。
              </p>
            )}
            <div
              className="cap-batch-items"
              role="region"
              aria-label={interfaceCopy('本次批量操作清单')}
              tabIndex={0}
            >
              {batch.items.map((c) => (
                <div className="cap-batch-item" key={c.id}>
                  <strong>{capabilityCopy(c).title}</strong>
                  <span>
                    {c.domain}
                    {batch.enabled && c.sideEffect !== 'none'
                      ? interfaceCopy(' · 可能改动内容')
                      : ''}
                  </span>
                  <p>{capabilityCopy(c).purpose}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
      <Modal
        title={interfaceCopy('能力详情')}
        overlaySize="wide"
        bodyLayout="fixed"
        centered
        footer={null}
        open={!!capability}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
        onCancel={() => {
          if (!busy) setSelected(undefined);
        }}
        destroyOnHidden
      >
        {capability && (
          <div className="cap-detail cap-detail--modal">
            {error && (
              <Alert
                type="error"
                showIcon
                title={error}
                action={
                  <Button
                    type="text"
                    disabled={busy}
                    onClick={() =>
                      void load().catch(() => setError('授权信息暂时无法读取，请重试。'))
                    }
                  >
                    {interfaceCopy('重试')}
                  </Button>
                }
              />
            )}
            {notice && <Alert type="success" showIcon title={notice} />}
            <div className="cap-detail-permission">
              {!applicationId && !systemScope && (
                <span>
                  {data?.executorNames?.[executorKey] ??
                    (executorKey === 'builtin:assistant'
                      ? interfaceCopy('KeeCo 内置助手')
                      : executorKey)}
                </span>
              )}
              {permissionControl(capability)}
              {(capability.registered === false || capability.canAuthorize === false) &&
                status(capability)}
            </div>
            <CapabilityDetails
              capability={capability}
              securityConfigured={(capability.settingsRevision ?? 0) > 0}
              showIdentifier={!applicationId}
            />
          </div>
        )}
      </Modal>
    </section>
  );
}
