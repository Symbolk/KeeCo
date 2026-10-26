import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Switch, Select, Alert, Modal, Input } from '@keeco/components/basic';
import { Search } from 'lucide-react';
import { apiCommand, apiGet } from '@keeco/shared/api';
import {
  CapabilityDirectory,
  CapabilityRowInfo,
  CapabilityDetails,
  CapabilityStatus,
  CapabilityEmpty,
  type CapabilityItem
} from '@keeco/shared/capabilities/CapabilityDirectory';
import './permissions.css';
import { capabilityCopy } from '@keeco/shared/capabilities/capabilityCopy';

interface Context {
  id: string;
  name: string;
  canRemember: boolean;
}
type PermissionMode = 'ask' | 'allow' | 'deny';
interface Capability extends CapabilityItem {
  delegated: boolean;
  contexts: Context[];
  enabled?: boolean;
  configured?: boolean;
  defaultAllowed?: boolean;
  mode?: PermissionMode;
  canAuthorize?: boolean;
  authorizationContextIds?: string[];
  settingsRevision?: number;
  definitionDigest: string;
}
interface Catalog {
  capabilities: Capability[];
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

export default function CapabilityAuthorizationPage() {
  const settings = useSettingsLayout();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [data, setData] = useState<Catalog>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'catalog' | 'grants'>('catalog');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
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
    const request = apiGet<Catalog>(endpoint)
      .then((value) => {
        if (mounted.current && requestVersion.current === version) {
          setData(value);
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
  }, []);
  useEffect(() => {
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
    const changed = () => {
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
  }, [load]);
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
                  settingsRevision: change.revision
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
              : c.mode === 'deny' || (c.configured && c.mode !== 'ask')
                ? '已停用'
                : '使用时询问'
        )}
      </CapabilityStatus>
    );
  };
  const changeMode = (c: Capability, mode: PermissionMode) =>
    mutate(
      async () =>
        (
          await apiCommand<{ changes: SettingChange[] }>(
            '/api/v1/account/capability-settings/mode',
            {
              capability: c.id,
              mode,
              definitionDigest: c.definitionDigest,
              revision: c.settingsRevision ?? 0
            }
          )
        ).changes,
      mode === 'allow'
        ? '已保存持续授权；执行时仍会检查资源范围、会话审批方式和企业策略。'
        : mode === 'ask'
          ? '已设为使用时询问。后续调用将单独请求授权。'
          : '已关闭，智能体不能再使用这项能力。'
    );
  const canEnable = (c: Capability) => c.registered !== false && c.canAuthorize !== false;
  const prepareBatch = (scope: Capability[], label: string, enabled: boolean) => {
    if (busy) return;
    const items = scope.filter((c) => (enabled ? canEnable(c) && !c.enabled : c.enabled));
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
        '/api/v1/account/capability-settings/batch',
        {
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
    const eligible = scope.filter((c) => canEnable(c) || c.enabled);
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
        {count > 0 && !all && (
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
    <section className="capability-permissions cap-page" aria-label={interfaceCopy('能力与授权')}>
      {!settings && (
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
      {notice && (
        <Alert
          type="success"
          showIcon
          title={notice}
          closable={{ afterClose: () => setNotice('') }}
        />
      )}
      <div className="cap-catalog-toolbar">
        <div className="cap-tabs" role="tablist" aria-label={interfaceCopy('授权管理')}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'catalog'}
            aria-controls="cap-catalog-panel"
            id="cap-catalog-tab"
            onClick={() => setTab('catalog')}
          >
            {interfaceCopy('系统能力')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'grants'}
            aria-controls="cap-grants-panel"
            id="cap-grants-tab"
            onClick={() => setTab('grants')}
          >
            {interfaceCopy('我的授权')}
          </button>
        </div>
        <Input
          className="cap-toolbar-search"
          allowClear
          prefix={<Search size={17} aria-hidden />}
          aria-label={interfaceCopy('搜索系统能力')}
          placeholder={interfaceCopy('搜索能力名称或用途')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {!data && !error && <p role="status">{interfaceCopy('正在读取授权…')}</p>}
      {data && (
        <div
          id={tab === 'catalog' ? 'cap-catalog-panel' : 'cap-grants-panel'}
          role="tabpanel"
          aria-labelledby={tab === 'catalog' ? 'cap-catalog-tab' : 'cap-grants-tab'}
        >
          {tab === 'grants' && !allowed.length ? (
            <CapabilityEmpty title={interfaceCopy('暂无持续授权')} />
          ) : (
            <CapabilityDirectory
              key={tab}
              capabilities={tab === 'catalog' ? data.capabilities : allowed}
              authorizationNavigation={{
                capabilities: data.capabilities,
                isAllowed: (c) => c.enabled === true && c.registered !== false
              }}
              search={{ query, onChange: setQuery }}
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
                  <Select
                    className="cap-permission-mode"
                    aria-label={interfaceCopy('{{v0}}的授权方式', {
                      v0: capabilityCopy(c).title
                    })}
                    value={
                      c.defaultAllowed
                        ? 'default'
                        : c.mode === 'allow' && !c.enabled
                          ? 'stale'
                          : (c.mode ?? (c.enabled ? 'allow' : c.configured ? 'deny' : 'ask'))
                    }
                    disabled={busy || c.registered === false}
                    options={[
                      ...(c.defaultAllowed
                        ? [{ value: 'default', label: interfaceCopy('默认允许'), disabled: true }]
                        : []),
                      ...(c.mode === 'allow' && !c.enabled
                        ? [{ value: 'stale', label: interfaceCopy('需重新授权'), disabled: true }]
                        : []),
                      { value: 'ask', label: interfaceCopy('使用时询问') },
                      {
                        value: 'allow',
                        label: interfaceCopy('持续允许'),
                        disabled: c.canAuthorize === false
                      },
                      { value: 'deny', label: interfaceCopy('停用') }
                    ]}
                    onChange={(mode: PermissionMode | 'default' | 'stale') => {
                      if (mode !== 'default' && mode !== 'stale') void changeMode(c, mode);
                    }}
                  />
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
            ? interfaceCopy('我已了解，允许这 {{v0}} 项操作', { v0: batch.items.length })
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
            <p>
              {interfaceCopy(
                '范围包含下方清单中的操作，不受当前搜索、分类或“我的授权”列表的筛选影响。'
              )}
            </p>
            {batch.enabled ? (
              <ul>
                <li>
                  {interfaceCopy(
                    '确认后，代表你的智能体可在授权范围内使用这些能力；仍须遵守会话审批方式和企业策略。你可以随时关闭。'
                  )}
                </li>
                <li>
                  <strong>{interfaceCopy('这只允许使用功能，不会增加资料的访问权限。')}</strong>
                  {interfaceCopy(
                    '你无权查看的知识库、文件或网页，智能体仍然不能查看；企业的使用限制也仍然生效。'
                  )}
                </li>
                {batch.items.some((c) => c.sideEffect !== 'none') && (
                  <li>
                    {interfaceCopy(
                      '清单中标注“可能改动内容”的操作，可以用来修改资料或执行任务，例如操作网页、写文件、运行命令。请核对每项用途后再允许。'
                    )}
                  </li>
                )}
                <li>
                  {interfaceCopy(
                    '只授权本次清单中的操作，以后新增的操作不会自动开启。已经允许的操作保持原样。'
                  )}
                </li>
              </ul>
            ) : (
              <p>
                {interfaceCopy(
                  '关闭后，智能体不能再调用这些功能。已完成的操作不会被撤销，资料本身的访问权限也不会改变。'
                )}
              </p>
            )}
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
        onCancel={() => {
          if (!busy) setSelected(undefined);
        }}
        destroyOnHidden
      >
        {capability && (
          <div className="cap-detail cap-detail--modal">
            <CapabilityDetails
              capability={capability}
              securityConfigured={(capability.settingsRevision ?? 0) > 0}
            />
          </div>
        )}
      </Modal>
    </section>
  );
}
