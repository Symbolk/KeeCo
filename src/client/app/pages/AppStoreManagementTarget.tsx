import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ContentState, Modal, Select } from '@keeco/components/basic';
import { pluginResourceManagementApi } from '@keeco/shared/api/pluginResourceManagement';
import { ApiError } from '@keeco/shared/api/errors';
import { MANAGEMENT_SESSION_EXPIRED } from '@keeco/shared/api/credentialAudience';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

const copy = (value: string) => interfaceCopy(value);
export function AppStoreManagementTarget({
  queryScope,
  webAccount,
  children
}: {
  queryScope: string[];
  webAccount: boolean;
  children: (target: {
    enterpriseId?: string;
    queryScope: string[];
    enabled: boolean;
    onDirtyChange: (dirty: boolean) => void;
  }) => ReactNode;
}) {
  const client = useQueryClient();
  const [enterpriseId, setEnterpriseId] = useState<string>();
  const [admitted, setAdmitted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [confirmation, setConfirmation] = useState<{ value: string | undefined }>();
  const generation = useRef(0);
  const running = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      generation.current++;
    };
  }, []);
  const targets = useQuery({
    queryKey: [...queryScope, 'management-targets'],
    queryFn: ({ signal }) => pluginResourceManagementApi.targets(signal),
    enabled: webAccount,
    retry: false
  });
  const scoped = [...queryScope, 'management-target', enterpriseId ?? 'personal'];
  useEffect(() => {
    if (!enterpriseId) return;
    const expired = () => {
      generation.current++;
      setAdmitted(false);
      setError(copy('管理授权已到期，请重新验证。'));
    };
    window.addEventListener(MANAGEMENT_SESSION_EXPIRED, expired);
    return () => window.removeEventListener(MANAGEMENT_SESSION_EXPIRED, expired);
  }, [enterpriseId]);
  const activate = async (target: string) => {
    if (running.current) return;
    running.current = true;
    const request = ++generation.current;
    setBusy(true);
    setError('');
    setAdmitted(false);
    try {
      const result = await pluginResourceManagementApi.activateTarget(target);
      if (!live.current || request !== generation.current) return;
      if (result.active.tenantId !== target)
        throw new Error(copy('管理授权与所选企业不匹配，请重新验证。'));
      const controller = new AbortController();
      const items = await pluginResourceManagementApi.items(controller.signal, target);
      if (!live.current || request !== generation.current) return;
      client.setQueryData(
        [...queryScope, 'management-target', target, 'management', 'items'],
        items
      );
      setAdmitted(true);
    } catch (failure) {
      if (live.current && request === generation.current)
        setError(
          failure instanceof ApiError &&
            failure.status === 403 &&
            failure.originalMessage === 'Forbidden'
            ? copy('此企业的应用管理访问被拒绝，请确认权限后重试。')
            : failure instanceof Error
              ? failure.message
              : copy('企业管理权限验证失败。')
        );
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  };
  const change = (value: string | undefined) => {
    generation.current++;
    setEnterpriseId(value);
    setError('');
    setDirty(false);
    setConfirmation(undefined);
    if (value) void activate(value);
    else setAdmitted(true);
  };
  const requestChange = (value: string | undefined) => {
    if (value === enterpriseId || running.current) return;
    if (dirty) setConfirmation({ value });
    else change(value);
  };
  return (
    <>
      {webAccount && (
        <section className="app-store-management-target" aria-label={copy('管理对象')}>
          <Select
            className="app-store-management-target-select"
            aria-label={copy('管理对象')}
            value={enterpriseId ?? ''}
            disabled={busy}
            onChange={(value) => requestChange(value || undefined)}
            options={[
              { value: '', label: copy('个人管理') },
              ...(targets.data?.scopes ?? [])
                .filter((scope) => !!scope.tenantId)
                .map((scope) => ({ value: scope.tenantId, label: scope.name }))
            ]}
          />
          {targets.error && (
            <ContentState
              title={copy('企业列表读取失败')}
              description={targets.error.message}
              tone="error"
              actions={
                <Button onClick={() => void targets.refetch()}>{copy('重试读取企业')}</Button>
              }
            />
          )}
          {enterpriseId && (
            <>
              <Button disabled={busy} loading={busy} onClick={() => void activate(enterpriseId)}>
                {copy('重新验证管理权限')}
              </Button>
              <Button type="text" disabled={busy} onClick={() => requestChange(undefined)}>
                {copy('返回个人管理')}
              </Button>
            </>
          )}
          {busy && <ContentState title={copy('正在验证企业管理权限')} busy />}
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      <div hidden={!admitted} inert={!admitted}>
        {children({ enterpriseId, queryScope: scoped, enabled: admitted, onDirtyChange: setDirty })}
      </div>
      <Modal
        open={!!confirmation}
        overlaySize="compact"
        title={copy('放弃当前上传草稿？')}
        okText={copy('放弃并切换')}
        cancelText={copy('继续编辑')}
        onCancel={() => setConfirmation(undefined)}
        onOk={() => confirmation && change(confirmation.value)}
      >
        <p>
          {copy(
            '切换管理对象会清除当前文件、填写内容和待确认的上传请求。已提交的发布记录保留在原管理对象中。'
          )}
        </p>
      </Modal>
    </>
  );
}
