import { useState } from 'react';
import { Alert, App, Button, Drawer, Input, Modal, Select } from '@keeco/components/basic';
import { Plus, Search, ShieldCheck } from 'lucide-react';
import {
  useCatalog,
  useCreateGrant,
  useDeleteGrant,
  useGrants,
  useTeams,
  useUsers
} from '@keeco/shared/hooks';
import type { GrantView } from '@keeco/shared/api';
import './EnterpriseIntegration.css';

/** Admin-owned resource grants. Device pairing is deliberately not configured here. */
export default function EnterpriseAccessSettings({
  tenantId,
  canManage
}: {
  tenantId: string;
  canManage: boolean;
}) {
  const { message } = App.useApp();
  const options = { enabled: Boolean(tenantId) && canManage };
  const catalog = useCatalog(options);
  const grants = useGrants(options);
  const users = useUsers(options);
  const teams = useTeams(options);
  const create = useCreateGrant();
  const remove = useDeleteGrant();
  const [editing, setEditing] = useState(false);
  const [scope, setScope] = useState<GrantView['scope']>('user');
  const [subjectId, setSubjectId] = useState<string>();
  const [modelId, setModelId] = useState<string>();
  const [revoking, setRevoking] = useState<GrantView | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const busy = create.isPending || remove.isPending;
  const queries = [catalog, grants, users, teams];
  const refresh = () => Promise.all(queries.map((query) => query.refetch()));
  const modelName = (id: string) =>
    catalog.data?.find((item) => item.id === id)?.displayName || '模型已不可用';
  const subjectName = (grant: GrantView) =>
    grant.scope === 'tenant'
      ? '全体有效成员'
      : grant.scope === 'team'
        ? teams.data?.find((item) => item.id === grant.subjectId)?.name || '团队已不可用'
        : users.data?.find((item) => item.id === grant.subjectId)?.displayName ||
          users.data?.find((item) => item.id === grant.subjectId)?.email ||
          '成员已不可用';
  const scopeName = { user: '成员', team: '团队', tenant: '全企业' };
  const rows = (grants.data ?? []).filter(
    (item) => item.tenantId === tenantId && item.status === 'enabled'
  );
  const filtered = rows.filter((item) =>
    `${modelName(item.modelCatalogId)} ${subjectName(item)}`
      .toLowerCase()
      .includes(search.trim().toLowerCase())
  );
  const selectedSubject = scope === 'tenant' ? tenantId : subjectId;
  const duplicate = rows.some(
    (item) =>
      item.scope === scope && item.subjectId === selectedSubject && item.modelCatalogId === modelId
  );
  const submit = async () => {
    if (!modelId || !selectedSubject || duplicate || busy) return;
    setError('');
    try {
      await create.mutateAsync({ modelCatalogId: modelId, scope, subjectId: selectedSubject });
      setEditing(false);
      void message.success('权限已分配，Web 和已连接设备按同一权限使用');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '分配失败，请重试。');
    }
  };
  const revoke = async () => {
    if (!revoking || busy) return;
    setError('');
    try {
      await remove.mutateAsync(revoking.id);
      setRevoking(null);
      void message.success('此项授权已撤销');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '撤销失败，请重试。');
    }
  };
  if (!canManage) return <Alert type="info" title="需要模型授权管理权限才能分配企业资源。" />;
  return (
    <section className="enterprise-integration-access" aria-label="成员与权限">
      <header className="enterprise-integration-overview">
        <div className="enterprise-integration-heading">
          <span className="enterprise-integration-icon">
            <ShieldCheck size={22} aria-hidden />
          </span>
          <div className="enterprise-integration-title-copy">
            <h2>成员与权限</h2>
            <p>分配企业模型的使用权限，Web 和已连接设备共用。</p>
          </div>
        </div>
        <Button
          type="text"
          className="enterprise-integration-primary"
          icon={<Plus size={16} />}
          disabled={queries.some((q) => q.isPending || q.isError)}
          onClick={() => {
            setScope('user');
            setSubjectId(undefined);
            setModelId(undefined);
            setError('');
            setEditing(true);
          }}
        >
          分配权限
        </Button>
      </header>
      {queries.some((q) => q.isError) ? (
        <Alert
          type="error"
          title="权限信息读取失败"
          description="请重新读取后操作，已有权限不会被修改。"
          action={
            <Button type="text" onClick={() => void refresh()}>
              重新读取
            </Button>
          }
        />
      ) : queries.some((q) => q.isPending) ? (
        <p role="status">正在读取成员与权限…</p>
      ) : (
        <>
          <div className="enterprise-permissions-toolbar">
            <span>{rows.length} 项授权</span>
            <Input
              aria-label="搜索成员、团队或模型"
              placeholder="搜索成员、团队或模型"
              prefix={<Search size={16} />}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              allowClear
            />
          </div>
          {filtered.length ? (
            <div className="enterprise-permissions-table-wrap">
              <table className="enterprise-permissions-table">
                <thead>
                  <tr>
                    <th>授权对象</th>
                    <th>企业模型</th>
                    <th>适用范围</th>
                    <th>
                      <span className="enterprise-integration-muted">操作</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((grant) => (
                    <tr key={grant.id}>
                      <td>
                        <strong>{subjectName(grant)}</strong>
                        <small>{scopeName[grant.scope]}</small>
                      </td>
                      <td>{modelName(grant.modelCatalogId)}</td>
                      <td>Web · 已连接设备</td>
                      <td>
                        <Button
                          type="text"
                          danger
                          aria-label={`撤销${subjectName(grant)}的${modelName(grant.modelCatalogId)}权限`}
                          onClick={() => {
                            setError('');
                            setRevoking(grant);
                          }}
                        >
                          撤销
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="enterprise-permissions-empty">
              <ShieldCheck size={30} aria-hidden />
              <h3>{search ? '没有匹配的授权' : '还未分配模型权限'}</h3>
              <p>
                {search
                  ? '试试其他成员、团队或模型名称。'
                  : '分配后，成员连接企业即可使用，无需再次申请。'}
              </p>
            </div>
          )}
          <p className="enterprise-integration-footnote">
            连接设备不会增加权限。使用企业模型时仍校验成员状态、团队模型池和额度；个人资源不受影响。
          </p>
        </>
      )}
      <Drawer
        title="分配权限"
        open={editing}
        overlaySize="standard"
        onClose={() => {
          if (!busy) setEditing(false);
        }}
        footer={
          <div className="enterprise-permissions-actions">
            <Button type="text" disabled={busy} onClick={() => setEditing(false)}>
              取消
            </Button>
            <Button
              type="text"
              className="enterprise-integration-primary"
              loading={create.isPending}
              disabled={!modelId || !selectedSubject || duplicate}
              onClick={() => void submit()}
            >
              保存授权
            </Button>
          </div>
        }
      >
        <div className="enterprise-integration-editor">
          <p>只授予所选企业模型的使用权限，不包含管理权限。</p>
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
                    ? (users.data ?? [])
                        .filter((item) => item.tenantId === tenantId && item.status === 'active')
                        .map((item) => ({
                          value: item.id,
                          label: `${item.displayName || item.email}${item.displayName && item.email ? ` · ${item.email}` : ''}`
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
              options={(catalog.data ?? [])
                .filter((item) => item.tenantId === tenantId && item.status === 'enabled')
                .map((item) => ({ value: item.id, label: item.displayName || item.modelId }))}
            />
          </label>
          {duplicate && <Alert type="info" title="已存在相同授权，无需重复分配。" />}
          {scope === 'team' && (
            <p className="enterprise-integration-muted">
              团队沿用最近配置层的模型池；子团队未单独配置时继承此池。
            </p>
          )}
          {scope === 'tenant' && (
            <p className="enterprise-integration-muted">
              加入企业的有效成员可使用；已配置团队模型池的成员以团队模型池为准。
            </p>
          )}
        </div>
      </Drawer>
      <Modal
        title="撤销这项权限？"
        open={!!revoking}
        overlaySize="compact"
        onCancel={() => {
          if (!busy) setRevoking(null);
        }}
        footer={
          <div className="enterprise-permissions-actions">
            <Button type="text" disabled={busy} onClick={() => setRevoking(null)}>
              取消
            </Button>
            <Button type="text" danger loading={remove.isPending} onClick={() => void revoke()}>
              确认撤销
            </Button>
          </div>
        }
      >
        {revoking && (
          <p>
            撤销「{subjectName(revoking)}」对「{modelName(revoking.modelCatalogId)}
            」的这项授权，后续请求会重新校验。
          </p>
        )}
        <p>如仍有成员、团队或全企业授权，资源仍可能可用。设备连接、个人资料和已有记录保留。</p>
        {error && <Alert type="error" title={error} />}
      </Modal>
    </section>
  );
}
