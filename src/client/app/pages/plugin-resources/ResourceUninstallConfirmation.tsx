import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { usePluginResourceClient } from '@keeco/shared/api/pluginResourceContext';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ContentState, Modal } from '@keeco/components/basic';
import type { AppStoreInstallation, AppStoreUninstallImpact } from '@keeco/contracts';
import { ApiError } from '@keeco/shared/api/errors';
import { createClientCorrelationToken } from '@keeco/shared/api/idempotency';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
const copy = (value: string) => interfaceCopy(value);
type Snapshot = {
  scope: string[];
  itemId: string;
  name: string;
  versionId: string;
  installationId: string;
  controlRevision: number;
  effectiveRevisionId: string | null | undefined;
  read: number;
};
export function ResourceUninstallConfirmation({
  installation,
  itemId,
  itemName,
  dataDeletionDescription,
  versionId,
  queryScope,
  unavailable,
  visible
}: {
  installation?: AppStoreInstallation;
  itemId: string;
  itemName: string;
  dataDeletionDescription?: string;
  versionId: string;
  queryScope: string[];
  unavailable: boolean;
  visible: boolean;
}) {
  const api = usePluginResourceClient();
  const client = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [needsFresh, setNeedsFresh] = useState(false);
  const [ambiguous, setAmbiguous] = useState(false);
  const running = useRef(false);
  const live = useRef(true);
  const attempt = useRef<{ snapshot: Snapshot; key: string } | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const sameTarget =
    !!snapshot &&
    JSON.stringify(snapshot.scope) === JSON.stringify(queryScope) &&
    snapshot.itemId === itemId &&
    snapshot.installationId === installation?.id;
  const sameRevision =
    sameTarget &&
    snapshot!.controlRevision === installation?.controlRevision &&
    snapshot!.effectiveRevisionId === installation?.effectiveRevisionId &&
    snapshot!.versionId === versionId;
  const current = useRef({ sameTarget, sameRevision, unavailable });
  current.current = { sameTarget, sameRevision, unavailable };
  const impactKey = [
    ...(snapshot?.scope ?? queryScope),
    'uninstall-impact',
    snapshot?.installationId,
    snapshot?.controlRevision,
    snapshot?.read
  ];
  const impact = useQuery({
    queryKey: impactKey,
    queryFn: async ({ signal }) => {
      const result = await api.uninstallImpact(snapshot!.installationId, signal);
      if (
        result.installationId !== snapshot!.installationId ||
        result.controlRevision !== snapshot!.controlRevision
      )
        throw new Error(copy('安装状态已变化，请重新读取卸载影响。'));
      return result;
    },
    enabled: !!snapshot && sameRevision && !unavailable && !ambiguous && !needsFresh && !pending,
    retry: false,
    refetchOnWindowFocus: false
  });
  const capture = () => {
    if (running.current) return;
    if (ambiguous) {
      setDialogOpen(true);
      return;
    }
    if (unavailable || !installation) return;
    setDialogOpen(true);
    attempt.current = null;
    setError('');
    setNeedsFresh(false);
    setSnapshot((previous) => ({
      scope: [...queryScope],
      itemId,
      name: itemName,
      versionId,
      installationId: installation.id,
      controlRevision: installation.controlRevision,
      effectiveRevisionId: installation.effectiveRevisionId,
      read: (previous?.read ?? 0) + 1
    }));
  };
  const ready =
    !!snapshot &&
    sameRevision &&
    !unavailable &&
    !impact.isFetching &&
    !impact.error &&
    impact.data?.available === true &&
    !!impact.data.effects &&
    !needsFresh;
  const confirm = async () => {
    if (running.current || !snapshot) return;
    if (
      ambiguous
        ? !current.current.sameTarget
        : !ready || !current.current.sameRevision || current.current.unavailable
    )
      return;
    if (!ambiguous) {
      const latest = client.getQueryState<AppStoreUninstallImpact>(impactKey);
      if (
        latest?.status !== 'success' ||
        latest.fetchStatus !== 'idle' ||
        latest.data !== impact.data ||
        latest.data?.available !== true ||
        !latest.data.effects ||
        latest.data.installationId !== snapshot.installationId ||
        latest.data.controlRevision !== snapshot.controlRevision
      ) {
        setNeedsFresh(true);
        setError(copy('卸载影响已变化，请重新读取后确认。'));
        return;
      }
    }
    const request = attempt.current ?? { snapshot, key: createClientCorrelationToken() };
    attempt.current = request;
    running.current = true;
    setPending(true);
    setError('');
    try {
      await api.control(request.snapshot.installationId, {
        action: 'uninstall',
        expectedRevision: request.snapshot.controlRevision,
        idempotencyKey: request.key
      });
      void client.invalidateQueries({ queryKey: request.snapshot.scope });
      if (!live.current) return;
      attempt.current = null;
      setAmbiguous(false);
      setSnapshot(null);
      setDialogOpen(false);
    } catch (failure) {
      if (!live.current) return;
      setError(failure instanceof Error ? failure.message : copy('卸载未完成，请重试。'));
      // A rejected replay says nothing about whether the original request committed.
      // Only an initial definitive rejection permits abandoning this request key.
      const definitive =
        !ambiguous && failure instanceof ApiError && failure.status >= 400 && failure.status < 500;
      setAmbiguous(!definitive);
      if (definitive) {
        attempt.current = null;
        setNeedsFresh(true);
      }
    } finally {
      running.current = false;
      if (live.current) setPending(false);
    }
  };
  return (
    <>
      {(visible || ambiguous) && (
        <Button
          type="text"
          danger
          disabled={pending || (!ambiguous && unavailable)}
          onClick={capture}
        >
          {copy(ambiguous ? '核对卸载结果' : '卸载')}
        </Button>
      )}
      <Modal
        open={dialogOpen && !!snapshot}
        overlaySize="standard"
        title={`${copy('卸载')}${snapshot?.name ?? itemName}？`}
        okText={copy(ambiguous ? '重试原卸载请求' : '确认卸载')}
        cancelText={copy('取消')}
        okButtonProps={{
          'aria-label': copy(ambiguous ? '重试原卸载请求' : '确认卸载'),
          danger: true,
          disabled: pending || (ambiguous ? !sameTarget : !ready)
        }}
        confirmLoading={pending}
        cancelButtonProps={{ disabled: pending }}
        closable={!pending}
        keyboard={!pending}
        mask={{ closable: !pending }}
        onCancel={() => {
          if (running.current) return;
          setDialogOpen(false);
          if (!ambiguous) setSnapshot(null);
        }}
        onOk={() => void confirm()}
      >
        {!pending && (!sameTarget || (!ambiguous && !sameRevision)) ? (
          <StatusNotice as="p" tone="error" role="alert">
            {copy(
              ambiguous
                ? '请返回原身份和安装记录核对卸载结果。'
                : '安装对象或版本已变化，请重新读取卸载影响。'
            )}
          </StatusNotice>
        ) : null}
        {pending ? (
          <ContentState title={copy(ambiguous ? '正在核对卸载请求' : '正在提交卸载请求')} busy />
        ) : !sameTarget || (!ambiguous && !sameRevision) ? null : ambiguous ? (
          <StatusNotice as="p" tone="neutral" role="status">
            {copy('尚未确认原卸载请求的结果。重试将核对同一安装和同一请求；请勿重复发起卸载。')}
          </StatusNotice>
        ) : unavailable ? (
          <StatusNotice as="p" tone="warning" role="alert">
            {copy('安装状态暂不可用，请刷新后重新确认。')}
          </StatusNotice>
        ) : impact.isPending || impact.isFetching ? (
          <ContentState title={copy('读取卸载影响')} busy />
        ) : impact.error ? (
          <ContentState
            title={copy('卸载影响读取失败')}
            description={impact.error.message}
            tone="error"
          />
        ) : impact.data?.available !== true || !impact.data.effects ? (
          <StatusNotice as="p" tone="warning" role="status">
            {copy('卸载影响暂不可用，暂不能确认卸载。')}
          </StatusNotice>
        ) : (
          <>
            <p>{copy('卸载后拒绝新的使用；运行中的任务在后续使用时重新校验，不代表立即停止。')}</p>
            <p>{copy('来源内容和其他安装保留。')}</p>
            {impact.data.effects.installationData === 'deleted' && (
              <p>{copy(dataDeletionDescription ?? '此安装的本地数据将被删除。')}</p>
            )}
            {impact.data.moreActiveRuns || impact.data.activeRunIds.length > 0 ? (
              <p>
                {copy(
                  impact.data.moreActiveRuns
                    ? '本次只读取部分活动运行绑定，尚有更多。'
                    : '活动运行绑定为本次读取时的快照。'
                )}
              </p>
            ) : (
              <p>{copy('本次读取未发现活动运行绑定，不代表不存在其他影响。')}</p>
            )}
            {impact.data.activeRunIds.length > 0 && (
              <dl className="plugin-resource-facts">
                <div>
                  <dt>{copy('已知活动运行绑定')}</dt>
                  <dd>{impact.data.activeRunIds.length}</dd>
                </div>
              </dl>
            )}
          </>
        )}
        {!pending && error && sameTarget && (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
        {!pending && !ambiguous && (
          <Button disabled={pending || unavailable} onClick={capture}>
            {copy('重新读取卸载影响')}
          </Button>
        )}
      </Modal>
    </>
  );
}
