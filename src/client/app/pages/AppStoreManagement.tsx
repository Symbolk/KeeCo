import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AuthContext } from '@keeco/shared/auth/AuthContext';
import { hasManagementSurface } from '@keeco/shared/auth/managementSurface';
import { AppStoreManagementTarget } from './AppStoreManagementTarget';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ContentState, Modal, Tabs } from '@keeco/components/basic';
import type { AppStoreVersion } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  pluginResourceManagementApi,
  type ExternalPublication,
  type PublicationAction
} from '@keeco/shared/api/pluginResourceManagement';
import {
  AppStorePublicationUpload,
  type PublicationUploadSource
} from './AppStorePublicationUpload';

const copy = (value: string) => interfaceCopy(value);
const scanReasons: Record<string, string> = {
  'scanner-unconfigured': '扫描服务尚未配置，配置完成后可重试。',
  'blocking-findings': '检测到阻止发布的问题，请修正列出的文件后重新上传。'
};
const failureCopy = (value: string) => copy(scanReasons[value] ?? value);
const publicationStatus: Record<ExternalPublication['status'], string> = {
  'awaiting-upload': '等待上传',
  'awaiting-authorization': '等待授权',
  queued: '等待扫描',
  scanning: '扫描中',
  publishing: '发布中',
  published: '发布完成',
  partial: '部分完成',
  blocked: '已阻止',
  cancelled: '已取消'
};
const scanStatus = {
  passed: '通过当前检查',
  failed: '扫描未通过',
  timeout: '扫描超时',
  unsupported: '不支持扫描',
  unavailable: '扫描不可用',
  cancelled: '扫描已取消'
};
const actionLabels: Record<PublicationAction, string> = {
  retry: '重试发布',
  cancel: '取消发布',
  rescan: '重新扫描',
  revoke: '撤销来源'
};
const checkNames = {
  inventory: '文件清单',
  secrets: '秘密检测',
  instructions: '指令检查',
  dependencies: '依赖检查',
  source: '来源验证'
};
const checkStates = {
  complete: '已完成',
  'not-run': '未执行',
  'not-applicable': '不适用',
  'external-required': '需要外部验证'
};

export function AppStoreManagement({
  queryScope,
  onDirtyChange: onNavigationDirtyChange
}: {
  queryScope: string[];
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const auth = useContext(AuthContext);
  const account = auth?.user;
  const webAccount =
    account?.kind !== 'local-owner' && !!account?.accountId && hasManagementSurface(account);
  return (
    <AppStoreManagementTarget
      key={JSON.stringify([queryScope, account?.accountId, account?.ownerId, webAccount])}
      queryScope={[...queryScope, 'principal', account?.accountId ?? account?.ownerId ?? 'current']}
      webAccount={webAccount}
    >
      {({ enterpriseId, queryScope: targetScope, enabled, onDirtyChange }) => (
        <ManagementContent
          key={enterpriseId ?? 'personal'}
          queryScope={targetScope}
          enterpriseId={enterpriseId}
          enabled={enabled}
          onDirtyChange={onDirtyChange}
          onNavigationDirtyChange={onNavigationDirtyChange}
        />
      )}
    </AppStoreManagementTarget>
  );
}
type ManagementProps = {
  queryScope: string[];
  enabled: boolean;
  enterpriseId?: string;
  onDirtyChange?: (dirty: boolean) => void;
};
function ManagementContent({
  queryScope,
  enabled,
  enterpriseId,
  onDirtyChange,
  onNavigationDirtyChange
}: ManagementProps & { onNavigationDirtyChange?: (dirty: boolean) => void }) {
  useInterfaceLanguage();
  const [tab, setTab] = useState('items');
  const reportDirty = useCallback(
    (dirty: boolean) => {
      onDirtyChange?.(dirty);
      onNavigationDirtyChange?.(dirty);
    },
    [onDirtyChange, onNavigationDirtyChange]
  );
  useEffect(() => () => onNavigationDirtyChange?.(false), [onNavigationDirtyChange]);
  return (
    <>
      <section className="app-store-contribution-intro" aria-label={copy('贡献方式')}>
        <div>
          <h2>{copy('从真实文件开始贡献')}</h2>
          <p>
            {copy(
              '当前支持上传技能来源。每个技能入口单独填写名称、版本和发布者，保留文件清单与来源关系。'
            )}
          </p>
          <Button type="primary" onClick={() => setTab('publications')} disabled={!enabled}>
            {copy('上传与扫描')}
          </Button>
        </div>
        <ol aria-label={copy('贡献流程')}>
          <li>
            <strong>{copy('上传来源')}</strong>
            <span>{copy('选择文件并填写入口信息')}</span>
          </li>
          <li>
            <strong>{copy('检查结果')}</strong>
            <span>{copy('查看扫描项、问题与未执行项')}</span>
          </li>
          <li>
            <strong>{copy('管理版本')}</strong>
            <span>{copy('检查各组件发布结果与来源')}</span>
          </li>
        </ol>
      </section>
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'items',
            label: copy('条目与版本'),
            children: (
              <ManagedItems
                queryScope={queryScope}
                enterpriseId={enterpriseId}
                enabled={enabled && tab === 'items'}
              />
            )
          },
          {
            key: 'publications',
            label: copy('发布与扫描'),
            children: (
              <Publications
                queryScope={queryScope}
                enterpriseId={enterpriseId}
                onDirtyChange={reportDirty}
                enabled={enabled && tab === 'publications'}
              />
            )
          }
        ]}
      />
    </>
  );
}

type ItemAction = {
  action: 'publish' | 'withdraw' | 'revoke';
  itemId: string;
  revision: number;
  version?: AppStoreVersion;
};
function ManagedItems({ queryScope, enabled, enterpriseId }: ManagementProps) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ItemAction | null>(null);
  const running = useRef(false);
  const items = useQuery({
    queryKey: [...queryScope, 'management', 'items'],
    queryFn: ({ signal }) => pluginResourceManagementApi.items(signal, enterpriseId),
    enabled,
    retry: false
  });
  const detail = useQuery({
    queryKey: [...queryScope, 'management', 'item', selected],
    queryFn: ({ signal }) => pluginResourceManagementApi.detail(selected!, signal, enterpriseId),
    enabled: enabled && !!selected,
    retry: false
  });
  const mutation = useMutation({
    mutationFn: async (value: ItemAction) => {
      if (!enabled || running.current) throw new Error(copy('操作正在进行。'));
      running.current = true;
      try {
        if (value.action === 'withdraw')
          return await pluginResourceManagementApi.withdraw(
            value.itemId,
            value.revision,
            enterpriseId
          );
        if (!value.version) throw new Error(copy('请重新选择版本。'));
        return value.action === 'publish'
          ? await pluginResourceManagementApi.publish(
              value.itemId,
              value.version.id,
              value.revision,
              enterpriseId
            )
          : await pluginResourceManagementApi.revoke(
              value.itemId,
              value.version.id,
              value.revision,
              enterpriseId
            );
      } finally {
        running.current = false;
      }
    },
    onSuccess: async () => {
      setConfirmation(null);
      await client.invalidateQueries({ queryKey: queryScope });
    }
  });
  const openConfirmation = (action: ItemAction['action'], version?: AppStoreVersion) => {
    if (!detail.data || detail.error) return;
    const allowed = detail.data.actions;
    if (
      !allowed ||
      (action === 'withdraw' && !allowed.withdraw) ||
      (action === 'revoke' && !allowed.revokeVersion) ||
      (action === 'publish' && (!version || !allowed.publishVersionIds.includes(version.id)))
    )
      return;
    mutation.reset();
    setConfirmation({
      action,
      itemId: detail.data.item.id,
      revision: detail.data.item.head.revision,
      version
    });
  };
  const label =
    confirmation?.action === 'publish'
      ? '发布'
      : confirmation?.action === 'withdraw'
        ? '撤下'
        : '撤销版本';
  return (
    <section className="app-store-section" aria-label={copy('条目与版本')}>
      {selected ? (
        <>
          <Button type="text" onClick={() => setSelected(null)}>
            {copy('返回条目列表')}
          </Button>
          {detail.isPending ? (
            <ContentState title={copy('读取中')} busy />
          ) : detail.error ? (
            <ContentState
              title={copy('条目读取失败')}
              description={detail.error.message}
              tone="error"
              actions={<Button onClick={() => void detail.refetch()}>{copy('重试')}</Button>}
            />
          ) : (
            detail.data && (
              <>
                <h2>{detail.data.item.name}</h2>
                <dl className="app-store-facts">
                  <div>
                    <dt>{copy('发布者')}</dt>
                    <dd>{detail.data.item.publisherName}</dd>
                  </div>
                  <div>
                    <dt>{copy('可见范围')}</dt>
                    <dd>{copy(detail.data.item.visibility === 'public' ? '公开' : '仅所有者')}</dd>
                  </div>
                  <div>
                    <dt>{copy('当前发布')}</dt>
                    <dd>
                      {detail.data.versions.find(
                        (version) => version.id === detail.data.item.head.versionId
                      )?.label ?? copy('未发布')}
                    </dd>
                  </div>
                </dl>
                {detail.data.item.head.versionId && detail.data.actions?.withdraw && (
                  <Button
                    type="text"
                    disabled={mutation.isPending}
                    onClick={() => openConfirmation('withdraw')}
                  >
                    {copy('撤下')}
                  </Button>
                )}
                {!detail.data.versions.length && <ContentState title={copy('尚无版本')} />}
                {detail.data.versions.map((version) => {
                  return (
                    <div className="app-store-capability-row" key={version.id}>
                      <strong>{version.label}</strong>
                      <p>
                        {copy(
                          version.revokedAt
                            ? '已撤销'
                            : detail.data.item.head.versionId === version.id
                              ? '当前发布版本'
                              : '未作为当前版本发布'
                        )}
                      </p>
                      {!version.revokedAt && (
                        <div className="app-store-install-buttons">
                          {detail.data.actions?.publishVersionIds.includes(version.id) && (
                            <Button
                              disabled={mutation.isPending}
                              aria-label={`${copy('发布')} ${version.label}`}
                              onClick={() => openConfirmation('publish', version)}
                            >
                              {copy('发布')}
                            </Button>
                          )}
                          {detail.data.actions?.revokeVersion && (
                            <Button
                              type="text"
                              disabled={mutation.isPending}
                              aria-label={`${copy('撤销版本')} ${version.label}`}
                              onClick={() => openConfirmation('revoke', version)}
                            >
                              {copy('撤销版本')}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )
          )}
        </>
      ) : items.isPending ? (
        <ContentState title={copy('读取中')} busy />
      ) : items.error ? (
        <ContentState
          title={copy('管理条目读取失败')}
          description={items.error.message}
          tone="error"
          actions={<Button onClick={() => void items.refetch()}>{copy('重试')}</Button>}
        />
      ) : !items.data?.length ? (
        <ContentState title={copy('暂无可管理条目')} />
      ) : (
        <div className="app-store-compact-grid">
          {items.data.map((item) => (
            <div className="app-store-capability-row" key={item.id}>
              <Button type="text" onClick={() => setSelected(item.id)}>
                {item.name}
              </Button>
              <p>
                {copy(item.head.versionId ? '已发布' : '未发布')} · {item.publisherName}
              </p>
            </div>
          ))}
        </div>
      )}
      <Modal
        open={enabled && !!confirmation}
        overlaySize="standard"
        title={`${copy(label)}${confirmation?.version ? ` ${confirmation.version.label}` : ''}？`}
        okText={copy(`确认${label}`)}
        cancelText={copy('取消')}
        confirmLoading={mutation.isPending}
        okButtonProps={{ danger: confirmation?.action !== 'publish' }}
        closable={!mutation.isPending}
        keyboard={!mutation.isPending}
        mask={{ closable: !mutation.isPending }}
        cancelButtonProps={{ disabled: mutation.isPending }}
        onCancel={() => setConfirmation(null)}
        onOk={() => confirmation && mutation.mutate(confirmation)}
      >
        <p>
          {copy(
            confirmation?.action === 'publish'
              ? '将此版本设为当前发布版本。安装和使用仍需满足各自的授权要求。'
              : confirmation?.action === 'withdraw'
                ? '撤下后不再作为当前版本提供安装；历史版本和记录保留。'
                : '撤销后此版本不能再通过版本校验，已有任务的后续使用也会受到限制。历史记录保留。'
          )}
        </p>
        {confirmation?.action === 'publish' && confirmation.version && (
          <>
            <strong>{copy('权限声明')}</strong>
            {confirmation.version.manifest.permissions.length ? (
              <ul>
                {confirmation.version.manifest.permissions.map((permission) => (
                  <li key={permission}>{permission}</li>
                ))}
              </ul>
            ) : (
              <p>{copy('未提供权限声明，授权要求未知。')}</p>
            )}
          </>
        )}
        {mutation.error && (
          <ContentState
            title={copy('操作未完成')}
            description={mutation.error.message}
            tone="error"
            actions={
              <Button
                onClick={async () => {
                  const result = await detail.refetch();
                  if (!result.error) {
                    setConfirmation(null);
                    mutation.reset();
                  }
                }}
              >
                {copy('刷新版本')}
              </Button>
            }
          />
        )}
      </Modal>
    </section>
  );
}

function Publications({ queryScope, enabled, enterpriseId, onDirtyChange }: ManagementProps) {
  const client = useQueryClient();
  const [uploading, setUploading] = useState(false);
  const [uploadSource, setUploadSource] = useState<PublicationUploadSource>();
  const [uploadTarget, setUploadTarget] = useState<{ source?: PublicationUploadSource }>();
  const [uploadDirty, setUploadDirty] = useState(false);
  const handleDirtyChange = useCallback(
    (dirty: boolean) => {
      setUploadDirty(dirty);
      onDirtyChange?.(dirty);
    },
    [onDirtyChange]
  );
  const changeUpload = (source?: PublicationUploadSource) => {
    setUploadTarget(undefined);
    setUploadSource(source);
    setUploading(true);
  };
  const beginUpload = (source?: PublicationUploadSource) => {
    if (uploadDirty && source?.publicationId !== uploadSource?.publicationId)
      setUploadTarget({ source });
    else changeUpload(source);
  };
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<PublicationAction | null>(null);
  const running = useRef(false);
  const active = (entry: ExternalPublication) =>
    ['queued', 'scanning', 'publishing'].includes(entry.status);
  const list = useInfiniteQuery({
    queryKey: [...queryScope, 'management', 'publications', 'pages'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      pluginResourceManagementApi.publications(signal, enterpriseId, { after: pageParam }),
    getNextPageParam: (page) => (page.length === 100 ? page.at(-1)?.id : undefined),
    enabled,
    retry: false,
    refetchInterval: (query) =>
      enabled &&
      query.state.status !== 'error' &&
      query.state.data?.pages.some((page) => page.some(active))
        ? 2000
        : false
  });
  const records = [
    ...new Map(list.data?.pages.flat().map((record) => [record.id, record])).values()
  ];
  const detail = useQuery({
    queryKey: [...queryScope, 'management', 'publication', selected],
    queryFn: ({ signal }) =>
      pluginResourceManagementApi.publication(selected!, signal, enterpriseId),
    enabled: enabled && !!selected,
    retry: false,
    refetchInterval: (query) =>
      enabled && query.state.data && active(query.state.data) ? 2000 : false
  });
  const mutation = useMutation({
    mutationFn: async (action: PublicationAction) => {
      if (!enabled || !selected || running.current) throw new Error(copy('操作正在进行。'));
      running.current = true;
      try {
        return await pluginResourceManagementApi.controlPublication(selected, action, enterpriseId);
      } finally {
        running.current = false;
      }
    },
    onSuccess: async (result) => {
      client.setQueryData([...queryScope, 'management', 'publication', result.id], result);
      setConfirmation(null);
      await client.invalidateQueries({ queryKey: queryScope });
    }
  });
  const entry = detail.data;
  const sourceReadable = (source: PublicationUploadSource) => {
    const state = client.getQueryState<ExternalPublication>([
      ...queryScope,
      'management',
      'publication',
      source.publicationId
    ]);
    return (
      enabled &&
      state?.status === 'success' &&
      state.fetchStatus === 'idle' &&
      !state.isInvalidated &&
      state.data?.id === source.publicationId &&
      state.data.sourceId === source.sourceId &&
      !state.data.revokedAt &&
      !active(state.data)
    );
  };
  const controls: PublicationAction[] =
    !entry || entry.revokedAt
      ? []
      : active(entry)
        ? ['cancel']
        : entry.status === 'awaiting-upload'
          ? ['cancel']
          : entry.status === 'published'
            ? ['rescan', 'revoke']
            : [
                'retry',
                ...(entry.scan ? ['rescan' as const] : []),
                ...(entry.status !== 'cancelled' ? ['cancel' as const] : []),
                'revoke'
              ];
  return (
    <section className="app-store-section" aria-label={copy('发布与扫描')}>
      <AppStorePublicationUpload
        key={uploadSource?.publicationId ?? 'new-source'}
        open={enabled && uploading}
        enterpriseId={enterpriseId}
        source={uploadSource}
        validateSource={() => !uploadSource || sourceReadable(uploadSource)}
        refreshSource={() => detail.refetch()}
        onDirtyChange={handleDirtyChange}
        onCancel={() => setUploading(false)}
        onSubmitted={(result) => {
          client.setQueryData([...queryScope, 'management', 'publication', result.id], result);
          setSelected(result.id);
          setUploading(false);
          void client.invalidateQueries({
            queryKey: [...queryScope, 'management', 'publications']
          });
        }}
      />
      <div hidden={uploading}>
        {!selected && (
          <Button type="primary" onClick={() => beginUpload()}>
            {copy('上传来源')}
          </Button>
        )}
        {selected ? (
          <>
            <Button type="text" onClick={() => setSelected(null)}>
              {copy('返回发布列表')}
            </Button>
            {detail.isPending ? (
              <ContentState title={copy('读取中')} busy />
            ) : detail.error ? (
              <ContentState
                title={copy('发布记录读取失败')}
                description={detail.error.message}
                tone="error"
                actions={<Button onClick={() => void detail.refetch()}>{copy('重试')}</Button>}
              />
            ) : (
              entry && (
                <>
                  <h2>{entry.components.map((component) => component.entryPath).join('、')}</h2>
                  <dl className="app-store-facts">
                    <div>
                      <dt>{copy('处理状态')}</dt>
                      <dd>
                        {copy(entry.revokedAt ? '来源已撤销' : publicationStatus[entry.status])}
                      </dd>
                    </div>
                    <div>
                      <dt>{copy('发布结果')}</dt>
                      <dd>
                        {copy(
                          entry.publicationStatus === 'published'
                            ? '全部组件已发布'
                            : entry.publicationStatus === 'partial'
                              ? '部分组件已发布'
                              : '尚无已发布组件'
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>{copy('可见范围')}</dt>
                      <dd>{copy(entry.visibility === 'public' ? '公开' : '仅所有者')}</dd>
                    </div>
                    <div>
                      <dt>{copy('保留文件')}</dt>
                      <dd>
                        {entry.retainedFiles} / {entry.totalFiles}
                      </dd>
                    </div>
                  </dl>
                  {entry.failure && <p role="alert">{failureCopy(entry.failure)}</p>}
                  <div className="app-store-install-buttons">
                    {!entry.revokedAt && !active(entry) && (
                      <Button
                        disabled={mutation.isPending || detail.isFetching}
                        onClick={() => {
                          const source = {
                            publicationId: entry.id,
                            sourceId: entry.sourceId,
                            entryPaths: entry.components.map((component) => component.entryPath),
                            visibility: entry.visibility
                          };
                          if (sourceReadable(source)) beginUpload(source);
                          else void detail.refetch();
                        }}
                      >
                        {copy('上传新版本')}
                      </Button>
                    )}
                    {controls.map((action) => (
                      <Button
                        key={action}
                        type={action === 'cancel' || action === 'revoke' ? 'text' : 'default'}
                        disabled={mutation.isPending}
                        onClick={() => {
                          mutation.reset();
                          setConfirmation(action);
                        }}
                      >
                        {copy(actionLabels[action])}
                      </Button>
                    ))}
                  </div>
                  {entry.components.map((component) => (
                    <div key={component.entryPath} className="app-store-capability-row">
                      <strong>{component.entryPath}</strong>
                      <p>
                        {copy(
                          component.status === 'published'
                            ? '已发布'
                            : component.status === 'blocked'
                              ? '已阻止'
                              : '待处理'
                        )}
                      </p>
                      {component.failure && <p role="alert">{failureCopy(component.failure)}</p>}
                    </div>
                  ))}
                  <section className="app-store-section" aria-label={copy('扫描结果')}>
                    {entry.scan ? (
                      <>
                        <strong>{copy(scanStatus[entry.scan.status])}</strong>
                        {entry.scan.reason &&
                          entry.scan.reason !== 'passed-current-checks' &&
                          entry.scan.reason !== entry.failure && (
                            <p>{failureCopy(entry.scan.reason)}</p>
                          )}
                        <p>
                          {copy('扫描完成时间')}：{entry.scan.completedAt}
                        </p>
                        <dl className="app-store-facts">
                          <div>
                            <dt>{copy('规则版本')}</dt>
                            <dd>{entry.scan.policy}</dd>
                          </div>
                          {entry.scan.engines.map((engine) => (
                            <div key={engine.name}>
                              <dt>{copy('扫描引擎')}</dt>
                              <dd>{`${engine.name} ${engine.version}`}</dd>
                            </div>
                          ))}
                          {Object.entries(entry.scan.checks).map(([key, check]) => (
                            <div key={key}>
                              <dt>{copy(checkNames[key as keyof typeof checkNames])}</dt>
                              <dd>{copy(checkStates[check.status])}</dd>
                            </div>
                          ))}
                        </dl>
                        {entry.scan.findings.length > 0 && (
                          <ul>
                            {entry.scan.findings.map((finding, index) => (
                              <li key={`${finding.path}:${finding.rule}:${index}`}>
                                {finding.path} · {finding.rule}
                              </li>
                            ))}
                          </ul>
                        )}
                        <p>{copy('扫描结果仅覆盖列出的检查，不代表执行授权或全部安全风险。')}</p>
                      </>
                    ) : (
                      <ContentState title={copy('尚无扫描结果')} />
                    )}
                  </section>
                </>
              )
            )}
          </>
        ) : list.isPending ? (
          <ContentState title={copy('读取中')} busy />
        ) : list.error && !list.data ? (
          <ContentState
            title={copy('发布记录读取失败')}
            description={list.error.message}
            tone="error"
            actions={<Button onClick={() => void list.refetch()}>{copy('重试')}</Button>}
          />
        ) : !records.length ? (
          <ContentState title={copy('暂无发布记录')} />
        ) : (
          records.map((record) => (
            <div className="app-store-capability-row" key={record.id}>
              <Button type="text" onClick={() => setSelected(record.id)}>
                {record.components.map((component) => component.entryPath).join('、')}
              </Button>
              <p>{copy(record.revokedAt ? '来源已撤销' : publicationStatus[record.status])}</p>
            </div>
          ))
        )}
        {!selected && list.data && list.error && (
          <div role="alert">
            <p>{list.error.message}</p>
            {!list.isFetchNextPageError && (
              <Button disabled={list.isFetching} onClick={() => void list.refetch()}>
                {copy('重试读取')}
              </Button>
            )}
          </div>
        )}
        {!selected && list.hasNextPage && (
          <div className="app-store-pagination">
            <Button
              loading={list.isFetchingNextPage}
              disabled={list.isFetching}
              onClick={() => void list.fetchNextPage({ cancelRefetch: false })}
            >
              {copy(list.isFetchNextPageError ? '重试加载' : '加载更多')}
            </Button>
          </div>
        )}
        <Modal
          open={enabled && !!confirmation}
          overlaySize="standard"
          title={confirmation ? copy(actionLabels[confirmation]) : ''}
          okText={copy(
            confirmation === 'retry'
              ? '确认重试'
              : confirmation === 'rescan'
                ? '确认扫描'
                : confirmation === 'cancel'
                  ? '确认取消'
                  : '确认撤销'
          )}
          cancelText={copy('返回')}
          confirmLoading={mutation.isPending}
          okButtonProps={{ danger: confirmation === 'cancel' || confirmation === 'revoke' }}
          closable={!mutation.isPending}
          keyboard={!mutation.isPending}
          mask={{ closable: !mutation.isPending }}
          cancelButtonProps={{ disabled: mutation.isPending }}
          onCancel={() => setConfirmation(null)}
          onOk={() => confirmation && mutation.mutate(confirmation)}
        >
          <p>
            {copy(
              confirmation === 'cancel'
                ? '取消当前处理不会撤销已经发布的组件。'
                : confirmation === 'revoke'
                  ? '撤销此来源后，后续版本校验将拒绝使用；已发布记录和历史回执保留。'
                  : confirmation === 'rescan'
                    ? '重新执行扫描，结果以本次实际检查为准。'
                    : '重新尝试扫描与发布，已发布组件不会作为未发布组件重新提交。'
            )}
          </p>
          {mutation.error && (
            <ContentState
              title={copy('操作未完成')}
              description={mutation.error.message}
              tone="error"
              actions={
                <Button
                  onClick={async () => {
                    const result = await detail.refetch();
                    if (!result.error) {
                      setConfirmation(null);
                      mutation.reset();
                    }
                  }}
                >
                  {copy('刷新状态')}
                </Button>
              }
            />
          )}
        </Modal>
      </div>
      <Modal
        open={!!uploadTarget}
        overlaySize="compact"
        title={copy('放弃当前上传草稿？')}
        okText={copy('放弃并切换')}
        cancelText={copy('保留草稿')}
        onCancel={() => setUploadTarget(undefined)}
        onOk={() => uploadTarget && changeUpload(uploadTarget.source)}
      >
        <p>
          {copy(
            '切换上传对象会清除当前文件和填写内容。已发送的请求可能继续处理，发布记录保留在原来源中。'
          )}
        </p>
      </Modal>
    </section>
  );
}
