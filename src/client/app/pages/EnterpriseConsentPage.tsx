import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { EnterpriseConsentView } from '@keeco/contracts';
import { Alert, Button, Modal, Select } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import './EnterpriseAccess.css';

type Selection = {
  accountId: string;
  deviceId: string;
  tenantId: string;
  tenantName: string;
  modelId: string;
  modelName: string;
  revision: number;
  hours: number;
  grantId?: string;
};
export default function EnterpriseConsentPage() {
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const [params, setParams] = useSearchParams();
  const deviceId = params.get('deviceId') ?? '';
  const query = useQuery({
    queryKey: ['enterprise-consent', deviceId],
    queryFn: () =>
      apiRequest<EnterpriseConsentView>('/api/v1/account/enterprise-access', {
        query: { deviceId: deviceId || undefined }
      }),
    enabled: status === 'authenticated',
    retry: false
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const targetName = deviceId
    ? (query.data?.devices.find((device) => device.id === deviceId)?.name ?? '所选桌面设备')
    : '当前 Web 会话';
  const perform = async () => {
    if (!selection || !query.data) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (selection.grantId)
        await apiRequest(`/api/v1/account/enterprise-access/${selection.grantId}/revoke`, {
          method: 'POST',
          body: {}
        });
      else
        await apiRequest('/api/v1/account/enterprise-access/consent', {
          method: 'POST',
          body: {
            tenantId: selection.tenantId,
            modelIds: [selection.modelId],
            revision: selection.revision,
            confirmAccountId: selection.accountId,
            ...(selection.deviceId ? { deviceId: selection.deviceId } : {})
          }
        });
      setNotice(
        selection.grantId
          ? '服务端已撤销此模型授权。后续调用会停止，其他模型、企业和个人资料保留。'
          : '已授权此端使用所选模型。返回原任务后可重试；不会自动重放写操作。'
      );
      setSelection(null);
      await query.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="enterprise-access-page">
      <div className="enterprise-access-content">
        <header>
          <p>KeeCo · {window.location.host}</p>
          <h1>我的企业授权</h1>
          <p>按需允许当前网页或已连接的桌面端使用企业模型。</p>
        </header>
        {status !== 'authenticated' ? (
          <section className="enterprise-access-section">
            <p>使用已有统一账号登录，再确认企业和设备。无需新建企业账号。</p>
            <Button type="text" onClick={() => requestLogin('manual')}>
              登录继续
            </Button>
          </section>
        ) : query.isPending ? (
          <p role="status">正在读取企业与授权状态…</p>
        ) : query.isError ? (
          <Alert
            type="error"
            title="无法读取授权状态"
            description="请检查登录账号、设备状态或企业服务连接。"
            action={
              <Button type="text" onClick={() => void query.refetch()}>
                重试
              </Button>
            }
          />
        ) : (
          query.data && (
            <>
              <section className="enterprise-access-section" aria-label="授权对象">
                <h2>{query.data.displayName}</h2>
                <details>
                  <summary>账号详情</summary>
                  <code>{query.data.accountId}</code>
                </details>
                <div className="enterprise-access-form">
                  <label>
                    授权客户端
                    <Select
                      aria-label="授权客户端"
                      value={deviceId}
                      options={[
                        { value: '', label: '当前 Web 会话' },
                        ...query.data.devices.map((device) => ({
                          value: device.id,
                          label: device.name
                        }))
                      ]}
                      onChange={(value) => {
                        setParams(value ? { deviceId: value } : {});
                        setSelection(null);
                        setNotice('');
                        setError('');
                      }}
                    />
                  </label>
                </div>
                <p>选择的是授权对象，不会切换你的账号或个人资料。新增设备需单独连接并确认。</p>
              </section>
              {!query.data.enterprises.length && (
                <section className="enterprise-access-section">
                  <h2>尚无企业资源</h2>
                  <p>加入企业并获得授权后，可在这里管理各端使用范围。你仍可继续个人使用。</p>
                </section>
              )}
              {query.data.enterprises.map((enterprise) => (
                <section
                  className="enterprise-access-section"
                  key={enterprise.id}
                  aria-label={enterprise.name}
                >
                  <header>
                    <h2>{enterprise.name}</h2>
                    <span>
                      {!enterprise.policy
                        ? '存量接入'
                        : enterprise.eligible
                          ? '可申请授权'
                          : '暂不可申请'}
                    </span>
                  </header>
                  {!enterprise.policy ? (
                    <p>此企业尚未登记新的接入策略，继续遵循已有资源授权规则。</p>
                  ) : !enterprise.eligible ? (
                    <p>
                      企业未启用接入，或当前成员/客户端不在允许范围内。请联系企业管理员；登录成功不代表已获得资源权限。
                    </p>
                  ) : !enterprise.models.length ? (
                    <p>已连接，暂未获得可申请的模型。无需重复登录。</p>
                  ) : (
                    enterprise.models.map((model) => {
                      const grant = query.data.grants.find(
                        (g) => g.tenantId === enterprise.id && g.modelId === model.id && !g.inactive
                      );
                      return (
                        <div className="enterprise-access-resource" key={model.id}>
                          <div>
                            <strong>{model.name}</strong>
                            <small>
                              {grant
                                ? `已授权 · 至 ${new Date(grant.expiresAt).toLocaleString()}`
                                : '待授权 · 仅允许使用此模型'}
                            </small>
                          </div>
                          <Button
                            type="text"
                            danger={Boolean(grant)}
                            onClick={() => {
                              setError('');
                              setSelection({
                                accountId: query.data.accountId,
                                deviceId,
                                tenantId: enterprise.id,
                                tenantName: enterprise.name,
                                modelId: model.id,
                                modelName: model.name,
                                revision: enterprise.policy!.revision,
                                hours: enterprise.policy!.lifetimeHours,
                                ...(grant ? { grantId: grant.id } : {})
                              });
                            }}
                          >
                            {grant ? '撤销授权' : '授权使用'}
                          </Button>
                        </div>
                      );
                    })
                  )}
                  {query.data.grants
                    .filter(
                      (grant) =>
                        grant.tenantId === enterprise.id &&
                        !grant.inactive &&
                        !enterprise.models.some((model) => model.id === grant.modelId)
                    )
                    .map((grant) => (
                      <div className="enterprise-access-resource" key={grant.id}>
                        <span>此前模型授权 · 当前资源不可用</span>
                        <Button
                          type="text"
                          danger
                          onClick={() =>
                            setSelection({
                              accountId: query.data.accountId,
                              deviceId,
                              tenantId: enterprise.id,
                              tenantName: enterprise.name,
                              modelId: grant.modelId,
                              modelName: '此前授权的模型',
                              revision: enterprise.policy?.revision ?? 0,
                              hours: 0,
                              grantId: grant.id
                            })
                          }
                        >
                          撤销授权
                        </Button>
                      </div>
                    ))}
                </section>
              ))}
            </>
          )
        )}
        {notice && <Alert type="success" title={notice} />}
        {error && !selection && <Alert type="error" title={error} />}
        <Modal
          title={selection?.grantId ? '撤销此模型授权？' : '确认新增授权'}
          open={Boolean(selection)}
          overlaySize="standard"
          onCancel={() => {
            if (!busy) setSelection(null);
          }}
          onOk={() => void perform()}
          confirmLoading={busy}
          okText={selection?.grantId ? '撤销此授权' : '允许本次申请'}
          cancelText="取消"
        >
          {error && <Alert type="error" title={error} />}
          {selection && (
            <>
              <dl className="enterprise-access-details">
                <dt>企业 / 服务</dt>
                <dd>
                  {selection.tenantName} · {window.location.host}
                </dd>
                <dt>客户端</dt>
                <dd>{targetName}</dd>
                <dt>资源与操作</dt>
                <dd>{selection.modelName} · 发送任务输入并获取模型回复</dd>
                <dt>数据去向与费用</dt>
                <dd>企业模型服务及其配置的提供方；按该资源的企业预算和计费规则处理。</dd>
                {!selection.grantId && (
                  <>
                    <dt>期限与后台运行</dt>
                    <dd>最多 {selection.hours} 小时，不授予独立后台任务权限。</dd>
                  </>
                )}
              </dl>
              <p>
                {selection.grantId
                  ? '此端后续使用该模型会被拒绝。已发送的请求无法追回；其他授权及个人资料保留。'
                  : '连接和授权不会自动上传本地项目、会话或记忆。实际任务仅应发送所需内容；不授予管理权限。'}
              </p>
            </>
          )}
        </Modal>
      </div>
    </main>
  );
}
