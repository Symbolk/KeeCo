import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { useContext, useEffect, useRef, useState } from 'react';
import {
  Alert,
  ListItemButton,
  Button,
  UnifiedSearchInput,
  Modal,
  Select
} from '@keeco/components/basic';
import {
  useCatalog,
  useCreateGrant,
  useDeleteGrant,
  useGrants,
  useTeams,
  useUsers
} from '@keeco/shared/hooks';
import { ApiError, type GrantView } from '@keeco/shared/api';
import { ManagementToolbarContext } from '@keeco/shared/auth/ManagementScopeContext';
import { IntegrationView, useIntegrationNavigation } from './EnterpriseIntegrationLayout';

const scopes = { user: '指定成员', team: '团队', tenant: '全企业' };
const entryScope = 'Web · 已连接设备';
const grantActive = (status: string) => status === 'active' || status === 'enabled';

export default function EnterpriseAccessSettings({
  tenantId,
  canManage
}: {
  tenantId: string;
  canManage: boolean;
}) {
  const tenantName = useContext(ManagementToolbarContext)?.name || tenantId;
  const options = { enabled: Boolean(tenantId) && canManage };
  const catalog = useCatalog(options);
  const grants = useGrants(options);
  const users = useUsers(options);
  const teams = useTeams(options);
  const create = useCreateGrant();
  const remove = useDeleteGrant();
  const { params, navigate } = useIntegrationNavigation();
  const [scope, setScope] = useState<GrantView['scope']>('user');
  const [subjectId, setSubjectId] = useState<string>();
  const [modelId, setModelId] = useState<string>();
  const [revoking, setRevoking] = useState(false);
  const [receipt, setReceipt] = useState<{ grant: GrantView; revoked: boolean }>();
  const search = params.get('q') || '';
  const [draft, setDraft] = useState(search);
  const [error, setError] = useState('');
  const queries = [catalog, grants, users, teams];
  const busy = create.isPending || remove.isPending;
  const pending = queries.some((query) => query.isPending);
  const failed = queries.some((query) => query.isError);
  const refresh = (
    <Button
      color="primary"
      variant="text"
      loading={queries.some((query) => query.isFetching)}
      disabled={busy}
      onClick={() => void Promise.all(queries.map((query) => query.refetch()))}
    >
      刷新
    </Button>
  );
  const rows = (grants.data ?? []).filter((item) => item.tenantId === tenantId);
  const models = (catalog.data ?? []).filter((item) => item.tenantId === tenantId);
  const members = (users.data ?? []).filter((item) => item.tenantId === tenantId);
  const modelName = (id: string) => {
    const model = models.find((item) => item.id === id);
    return model?.displayName || model?.modelId || '模型已不可用';
  };
  const subjectName = (grant: GrantView) => {
    if (grant.scope === 'tenant') return '全体有效成员';
    if (grant.scope === 'team')
      return teams.data?.find((item) => item.id === grant.subjectId)?.name || '团队已不可用';
    const member = members.find((item) => item.id === grant.subjectId);
    return member?.displayName || member?.email || '成员已不可用';
  };
  const selectedSubject = scope === 'tenant' ? tenantId : subjectId;
  const duplicate = rows.some(
    (item) =>
      grantActive(item.status) &&
      item.scope === scope &&
      item.subjectId === selectedSubject &&
      item.modelCatalogId === modelId
  );
  const editing = params.get('view') === 'assign';
  const draftGuard = useManagementDraft(
    editing && Boolean(modelId || subjectId || scope !== 'user'),
    create.isPending
  );
  const grantId = params.get('grant');
  const lastOpened = useRef<string | undefined>(undefined);
  const listTable = useRef<HTMLTableElement>(null);
  const assignButton = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  useEffect(() => {
    if (grantId || editing) {
      lastOpened.current = grantId ?? 'assign';
    } else if (lastOpened.current && !pending && !failed) {
      const target = Array.from(
        listTable.current?.querySelectorAll('button[data-grant-id]') ?? []
      ).find((button) => button.getAttribute('data-grant-id') === lastOpened.current);
      if (target instanceof HTMLButtonElement) target.focus();
      else assignButton.current?.focus();
      lastOpened.current = undefined;
    }
  }, [grantId, editing, pending, failed]);
  const selectedReceipt = grantId && receipt?.grant.id === grantId ? receipt : undefined;
  const selected =
    rows.find((item) => item.id === grantId) ??
    (selectedReceipt && (selectedReceipt.revoked || grants.isFetching)
      ? selectedReceipt.grant
      : undefined);
  const remaining = selected
    ? rows.filter(
        (item) =>
          item.id !== selected.id &&
          grantActive(item.status) &&
          item.modelCatalogId === selected.modelCatalogId
      )
    : [];
  const list = () => {
    setError('');
    setReceipt(undefined);
    navigate({ grant: null, view: null }, true);
  };
  const start = () => {
    setScope('user');
    setSubjectId(undefined);
    setModelId(undefined);
    setError('');
    setReceipt(undefined);
    navigate({ view: 'assign', grant: null });
  };
  const submit = async () => {
    if (!selectedSubject || !modelId || duplicate || busy || failed || pending) return;
    setError('');
    try {
      const grant = await create.mutateAsync({
        modelCatalogId: modelId,
        scope,
        subjectId: selectedSubject
      });
      setReceipt({ grant, revoked: false });
      const showGrant = () => navigate({ grant: grant.id, view: null }, true);
      if (draftGuard) draftGuard.navigate(showGrant);
      else showGrant();
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.isConflict
          ? '相同授权已存在。可刷新查看最新授权。'
          : cause instanceof Error
            ? cause.message
            : '分配失败，请重试。'
      );
    }
  };
  const revoke = async () => {
    if (!selected || busy) return;
    setError('');
    try {
      await remove.mutateAsync(selected.id);
      setReceipt({ grant: selected, revoked: true });
      setRevoking(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '撤销失败，请重试。');
    }
  };
  const loadState = failed ? (
    <Alert
      type="error"
      title="权限信息读取失败"
      action={
        <Button onClick={() => void Promise.all(queries.map((query) => query.refetch()))}>
          重新读取
        </Button>
      }
    />
  ) : pending ? (
    <StatusNotice as="p" tone="warning" role="status">
      正在读取成员与权限…
    </StatusNotice>
  ) : null;
  if (!canManage)
    return (
      <IntegrationView title="企业集成" tab="access">
        <Alert type="info" title="需要模型授权管理权限才能查看和分配企业资源。" />
      </IntegrationView>
    );

  if (editing)
    return (
      <IntegrationView
        title="分配权限"
        actions={
          <>
            {refresh}
            <Button disabled={busy} onClick={list}>
              取消
            </Button>
            <Button
              type="primary"
              loading={create.isPending}
              disabled={!modelId || !selectedSubject || duplicate || failed || pending}
              onClick={() => void submit()}
            >
              保存授权
            </Button>
          </>
        }
      >
        {loadState || (
          <div className="enterprise-integration-editor">
            {error && <Alert type="error" title={error} />}
            <label className="enterprise-integration-field">
              <span>授权范围</span>
              <Select
                aria-label="授权范围"
                value={scope}
                disabled={busy}
                onChange={(value) => {
                  setScope(value);
                  setSubjectId(undefined);
                }}
                options={[
                  { value: 'user', label: '指定成员' },
                  { value: 'team', label: '指定团队' },
                  { value: 'tenant', label: '全体有效成员' }
                ]}
              />
            </label>
            {scope !== 'tenant' && (
              <label className="enterprise-integration-field">
                <span>{scope === 'user' ? '成员' : '团队'}</span>
                <Select
                  aria-label="授权对象"
                  placeholder="请选择"
                  showSearch
                  optionFilterProp="label"
                  value={subjectId}
                  disabled={busy}
                  onChange={setSubjectId}
                  options={
                    scope === 'user'
                      ? members
                          .filter((item) => item.status === 'active')
                          .map((item) => ({
                            value: item.id,
                            label: [item.displayName, item.email].filter(Boolean).join(' · ')
                          }))
                      : (teams.data ?? [])
                          .filter((item) => item.status === 'active')
                          .map((item) => ({ value: item.id, label: item.name }))
                  }
                />
              </label>
            )}
            <label className="enterprise-integration-field">
              <span>企业模型</span>
              <Select
                aria-label="企业模型"
                placeholder="选择要授予的模型"
                showSearch
                optionFilterProp="label"
                value={modelId}
                disabled={busy}
                onChange={setModelId}
                options={models
                  .filter((item) => item.status === 'enabled')
                  .map((item) => ({ value: item.id, label: modelName(item.id) }))}
              />
            </label>
            {duplicate && <Alert type="info" title="已存在相同授权，无需重复分配。" />}
            <p>只授予所选企业模型的使用权限，不包含管理权限。</p>
            {scope === 'team' && <p>团队沿用最近配置层的模型池；子团队未单独配置时继承此池。</p>}
            {scope === 'tenant' && (
              <p>授权适用于当前有效成员；已配置团队模型池的成员以团队模型池为准。</p>
            )}
            <dl className="enterprise-integration-details">
              <dt>适用企业</dt>
              <dd>{tenantName}</dd>
              <dt>适用入口</dt>
              <dd>{entryScope}</dd>
            </dl>
          </div>
        )}
      </IntegrationView>
    );
  if (grantId)
    return (
      <IntegrationView
        title="模型授权"
        actions={
          <>
            {refresh}
            {selectedReceipt && (
              <StatusNotice
                as="span"
                tone={selectedReceipt.revoked ? 'warning' : 'success'}
                className="enterprise-integration-status"
                role="status"
              >
                {selectedReceipt.revoked ? '此项授权已撤销' : '已保存'}
              </StatusNotice>
            )}
            <Button color="primary" variant="text" disabled={busy} onClick={list}>
              返回授权列表
            </Button>
            {selected && grantActive(selected.status) && !selectedReceipt?.revoked && !failed && (
              <Button
                color="danger"
                variant="outlined"
                onClick={() => {
                  setError('');
                  setRevoking(true);
                }}
              >
                撤销此项授权
              </Button>
            )}
          </>
        }
      >
        {loadState ||
          (selected ? (
            <>
              <dl className="enterprise-integration-details">
                <dt>授权对象</dt>
                <dd>
                  {subjectName(selected)} · {scopes[selected.scope]}
                </dd>
                <dt>企业模型</dt>
                <dd>{modelName(selected.modelCatalogId)}</dd>
                <dt>适用企业</dt>
                <dd>{tenantName}</dd>
                <dt>状态</dt>
                <dd>
                  {selectedReceipt?.revoked || !grantActive(selected.status) ? '已撤销' : '有效'}
                </dd>
                <dt>范围</dt>
                <dd>{entryScope}</dd>
              </dl>
              {selectedReceipt?.revoked && remaining.some((item) => item.scope === 'tenant') && (
                <StatusNotice as="p" tone="info" role="status">
                  仍有全企业授权
                </StatusNotice>
              )}
              <p className="enterprise-integration-footnote">
                {selectedReceipt?.revoked
                  ? remaining.length
                    ? `此项授权已撤销，${modelName(selected.modelCatalogId)}仍可能通过其他授权可用。`
                    : '此项授权已撤销。'
                  : selected.scope === 'user'
                    ? '此项是成员直接授权；有效访问仍需综合其他授权及当前资源策略判断。'
                    : '有效访问仍需综合其他授权及当前资源策略判断。'}
              </p>
              <Modal
                title="撤销这项模型权限？"
                open={revoking}
                overlaySize="compact"
                okText="确认撤销"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                confirmLoading={remove.isPending}
                onCancel={() => {
                  if (!busy) setRevoking(false);
                }}
                onOk={() => void revoke()}
              >
                <p>
                  撤销「{subjectName(selected)}」对「{modelName(selected.modelCatalogId)}
                  」的这项授权，后续请求会重新校验。
                </p>
                <p>
                  如仍有成员、团队或全企业授权，资源仍可能可用。设备连接、个人资料和已有记录保留。
                </p>
                {error && <Alert type="error" title={error} />}
              </Modal>
            </>
          ) : (
            <Alert type="info" title="此授权已不可用" />
          ))}
      </IntegrationView>
    );
  const filtered = rows.filter((item) =>
    (subjectName(item) + ' ' + modelName(item.modelCatalogId))
      .toLowerCase()
      .includes(search.toLowerCase())
  );
  const open = (id: string) => {
    setReceipt(undefined);
    navigate({ grant: id });
  };
  return (
    <IntegrationView
      title="企业集成"
      tab="access"
      actions={
        <>
          {refresh}
          <Button ref={assignButton} type="primary" disabled={pending || failed} onClick={start}>
            分配权限
          </Button>
        </>
      }
    >
      {loadState || (
        <div className="enterprise-integration-stack">
          <form
            className="enterprise-integration-filter"
            onSubmit={(event) => {
              event.preventDefault();
              navigate({ q: draft.trim() || null }, true);
            }}
          >
            <label className="enterprise-integration-field">
              <span>授权对象或模型</span>
              <UnifiedSearchInput
                aria-label="授权对象或模型"
                placeholder="搜索成员、团队、模型"
                value={draft}
                allowClear
                onChange={(value) => {
                  setDraft(value);
                  if (!value) navigate({ q: null }, true);
                }}
              />
            </label>
            <Button color="primary" variant="outlined" htmlType="submit">
              查询
            </Button>
          </form>
          <div
            className="enterprise-permissions-table-wrap"
            role="region"
            aria-label="模型授权表格"
            tabIndex={0}
          >
            <table ref={listTable} className="enterprise-permissions-table">
              <thead>
                <tr>
                  {['授权对象', '企业模型', '范围', '状态', '授权类型'].map((title) => (
                    <th key={title} scope="col">
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((grant) => (
                  <tr key={grant.id} onClick={() => open(grant.id)}>
                    <td>
                      <ListItemButton
                        variant="cell"
                        data-grant-id={grant.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          open(grant.id);
                        }}
                      >
                        {subjectName(grant)}
                      </ListItemButton>
                    </td>
                    <td>{modelName(grant.modelCatalogId)}</td>
                    <td>{entryScope}</td>
                    <td>{grantActive(grant.status) ? '有效' : '已撤销'}</td>
                    <td>{scopes[grant.scope]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!filtered.length && (
            <StatusNotice as="p" tone={search ? 'neutral' : 'warning'} role="status">
              {search ? '没有匹配的授权' : '还未分配模型权限'}
            </StatusNotice>
          )}
          <p className="enterprise-integration-footnote">
            使用企业模型时仍校验成员状态、团队模型池与额度；连接设备不增加权限。
          </p>
        </div>
      )}
    </IntegrationView>
  );
}
