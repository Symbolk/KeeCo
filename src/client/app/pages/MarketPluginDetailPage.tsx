import { PluginLifecycleActions } from '../../shared/pluginMarket/PluginLifecycleActions';
import {
  PluginServiceAccounts,
  PluginServiceCapabilities
} from '../../shared/connections/PluginServiceAccounts';
import { pluginServiceProvider } from '../../shared/pluginMarket/pluginCapabilities';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic/ContentState';
import { StandardPluginManagement } from './StandardPluginManagement';
import { copyTextToClipboard } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import type { PluginDocumentationFile } from '@keeco/contracts';
import { CopyOutlined } from '@ant-design/icons';
import { App, Button } from '@keeco/components/basic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { offerDetailToDisplay } from '@keeco/shared/pluginMarket';
import type { PluginDisplayDocument } from '@keeco/shared/pluginMarket';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { queryKeys, usePluginMarketOffer, usePluginMarketOffers } from '@keeco/shared/hooks';
import { QueryState } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { useTranslation } from 'react-i18next';
import type {
  ExactOfferRef,
  ApiError,
  PluginContribution,
  PluginInstallAcceptance,
  PluginInstallPlan,
  PluginOfferDetail
} from '@keeco/shared/api';
import { createClientIdempotencyKey, pluginMarketApi } from '@keeco/shared/api';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { marketPathForTab, marketPluginHref } from './marketRoutes';
import { CollaborationThemeProvider } from './CollaborationThemeProvider';
import './MarketPluginDetailPage.css';
import { MarketPluginDocument } from './MarketPluginDocument';

export default function MarketPluginDetailPage() {
  useInterfaceLanguage();
  const [params] = useSearchParams();
  return (
    <CollaborationThemeProvider>
      <MarketPluginDetailContent
        key={JSON.stringify([params.get('sourceId'), params.get('id'), params.get('packageId')])}
      />
    </CollaborationThemeProvider>
  );
}

function MarketPluginDetailContent() {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const offerId = searchParams.get('id')?.trim() ?? '';
  const sourceNamespace = searchParams.get('sourceId')?.trim() ?? '';
  const standardPackageId =
    sourceNamespace === 'agent-plugins' ? (searchParams.get('packageId')?.trim() ?? '') : '';
  const catalogQuery = usePluginMarketOffers(
    { pageSize: 100 },
    { enabled: signedIn && Boolean(offerId) && !sourceNamespace }
  );
  const resolvedRef = useMemo(
    () =>
      sourceNamespace
        ? undefined
        : catalogQuery.data?.items.find(
            (item) =>
              item.latestKnown.offerId === offerId ||
              item.display.labels?.['plugin.key'] === offerId
          )?.latestKnown,
    [catalogQuery.data?.items, offerId, sourceNamespace]
  );
  const offerQuery = usePluginMarketOffer(user?.tenantId ?? '', resolvedRef, {
    enabled: signedIn
  });
  const enterpriseCatalog = useQuery({
    queryKey: queryKeys.pluginMarket.catalog(user?.tenantId ?? ''),
    queryFn: ({ signal }) => pluginMarketApi.listEnterpriseCatalog({}, signal),
    enabled: signedIn && Boolean(user?.tenantId) && Boolean(offerId) && !sourceNamespace
  });
  const exactCatalog = useQuery({
    queryKey: [
      ...queryKeys.pluginMarket.catalogEntry(user?.tenantId ?? '', sourceNamespace, offerId),
      standardPackageId
    ],
    queryFn: ({ signal }) =>
      standardPackageId
        ? pluginMarketApi.findStandardPackageRevision(offerId, standardPackageId, signal)
        : pluginMarketApi.findEnterpriseCatalogEntry(sourceNamespace, offerId, signal),
    enabled: signedIn && Boolean(user?.tenantId) && Boolean(offerId) && Boolean(sourceNamespace)
  });
  const catalogDocument = sourceNamespace
    ? exactCatalog.data?.document
    : enterpriseCatalog.data?.items.find((item) => item.product.packageKey === offerId);
  const [acceptance, setAcceptance] = useState<PluginInstallAcceptance | null>(null);
  const installer = usePluginInstaller(setAcceptance);
  const loading =
    signedIn &&
    ((Boolean(offerId) && (sourceNamespace ? exactCatalog.isLoading : catalogQuery.isLoading)) ||
      (Boolean(resolvedRef) && offerQuery.isLoading));
  const error = signedIn
    ? ((exactCatalog.error as ApiError | null) ?? catalogQuery.error ?? offerQuery.error)
    : null;

  return (
    <ProPageContainer
      className="market-plugin-detail-page market-skill-detail-page collaboration-theme"
      scrollable
    >
      <div className="market-skill-detail-shell">
        {offerId ? (
          <QueryState
            layout="fill"
            emptyActions={<a href="/market/plugins">{interfaceCopy('返回插件目录')}</a>}
            isLoading={loading}
            error={error}
            data={offerQuery.data}
            isEmpty={(item) => !item}
            empty={
              !signedIn ? (
                <GuestAccessEmpty description={t('auth.pluginsAfterLogin')} />
              ) : catalogDocument ? (
                <CatalogInstallDetail
                  document={catalogDocument}
                  documentationFiles={exactCatalog.data?.documentationFiles}
                  onBack={() => navigate(marketPathForTab('plugins'), { replace: true })}
                  acceptance={acceptance}
                  onAcceptance={setAcceptance}
                />
              ) : undefined
            }
            onRetry={() => {
              if (sourceNamespace) void exactCatalog.refetch();
              else {
                void catalogQuery.refetch();
                if (resolvedRef) void offerQuery.refetch();
              }
            }}
            emptyDescription={interfaceCopy('没有找到该插件')}
          >
            {(detail) => (
              <div className="market-plugin-detail lk-plugin">
                <MarketPluginDocument
                  document={
                    acceptance
                      ? { ...offerDetailToDisplay(detail), actions: [] }
                      : offerDetailToDisplay(detail)
                  }
                  pendingAction={installer.pending}
                  statusContent={
                    installer.error ? <p role="alert">{installer.error}</p> : undefined
                  }
                  onBack={() => navigate(marketPathForTab('plugins'), { replace: true })}
                  backLabel={interfaceCopy('返回插件集市')}
                  onAction={
                    catalogDocument
                      ? (code) => {
                          if (code === 'install') {
                            void installer.install(catalogDocument);
                          }
                        }
                      : undefined
                  }
                  sections={[
                    {
                      key: 'overview',
                      label: interfaceCopy('介绍'),
                      children: <OverviewPane detail={detail} />
                    },
                    {
                      key: 'dependencies',
                      label: (
                        <span className="market-plugin-section-label">
                          {interfaceCopy('依赖')}
                          <span aria-hidden>{detail.offer.dependencies.length}</span>
                        </span>
                      ),
                      children: (
                        <DependenciesPane
                          dependencies={detail.offer.dependencies}
                          names={Object.fromEntries(
                            (catalogQuery.data?.items ?? []).map((item) => [
                              item.latestKnown.offerId,
                              item.display.name
                            ])
                          )}
                          onOpen={(reference) => navigate(marketPluginHref(reference.offerId))}
                        />
                      )
                    }
                  ]}
                >
                  {acceptance ? (
                    <RemoteBindForm
                      acceptance={acceptance}
                      onBound={(next) => setAcceptance({ ...acceptance, ...next })}
                    />
                  ) : null}
                  <PluginActions detail={detail} />
                </MarketPluginDocument>
              </div>
            )}
          </QueryState>
        ) : (
          <ContentState
            layout="fill"
            title={interfaceCopy('缺少插件编号')}
            actions={<a href="/market/plugins">{interfaceCopy('返回插件目录')}</a>}
          />
        )}
      </div>
    </ProPageContainer>
  );
}

function CatalogInstallDetail({
  document,
  documentationFiles,
  onBack,
  acceptance,
  onAcceptance
}: {
  document: PluginDisplayDocument;
  documentationFiles?: PluginDocumentationFile[];
  onBack: () => void;
  acceptance?: PluginInstallAcceptance | null;
  onAcceptance?: (value: PluginInstallAcceptance) => void;
}) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [localAcceptance, setLocalAcceptance] = useState<PluginInstallAcceptance | null>(
    acceptance ?? null
  );
  const current = acceptance ?? localAcceptance;
  const installer = usePluginInstaller(remember);
  const navigate = useNavigate();
  const provider = pluginServiceProvider(document);
  function remember(value: PluginInstallAcceptance) {
    setLocalAcceptance(value);
    onAcceptance?.(value);
    void queryClient.invalidateQueries({
      queryKey: ['standard-plugin-management', user?.accountId, document.product.packageKey]
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.pluginMarket.catalog(user?.tenantId ?? '')
    });
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessionPluginCatalog.current });
  }
  return (
    <div className="market-plugin-detail lk-plugin">
      <MarketPluginDocument
        document={
          current
            ? {
                ...document,
                actions: document.actions.filter((action) => action.code !== 'install')
              }
            : document
        }
        documentationFiles={documentationFiles}
        lifecycleActions={<PluginLifecycleActions document={document} />}
        onTry={
          document.context.health === 'available' && document.product.sourceNamespace === 'bundled'
            ? (prompt) => navigate('/session', { state: { launchPrompt: prompt } })
            : undefined
        }
        onBack={onBack}
        backLabel={interfaceCopy('返回插件集市')}
        pendingAction={installer.pending}
        onAction={(code) => {
          if (code === 'install') void installer.install(document);
        }}
        statusContent={
          <>
            {installer.error && <p role="alert">{installer.error}</p>}
            {current && (
              <RemoteBindForm
                acceptance={current}
                onBound={(next) => remember({ ...current, ...next })}
              />
            )}
          </>
        }
        capabilityContent={provider ? <PluginServiceCapabilities provider={provider} /> : undefined}
        installationContent={
          provider ? (
            <PluginServiceAccounts provider={provider} />
          ) : document.product.sourceNamespace === 'agent-plugins' ? (
            <StandardPluginManagement
              packageKey={document.product.packageKey}
              packageId={
                document.release?.releaseId?.startsWith('standard:')
                  ? document.release.releaseId.slice(9)
                  : undefined
              }
            />
          ) : undefined
        }
      />
    </div>
  );
}

function usePluginInstaller(onAccepted: (value: PluginInstallAcceptance) => void) {
  const { modal } = App.useApp();
  const { user } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const requestKeys = useRef(new Map<string, string>());
  async function install(document: PluginDisplayDocument) {
    if (inFlight.current || !document.release || document.release.catalogOnly) return;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      const plan = await pluginMarketApi.previewInstall({
        sourceNamespace: document.product.sourceNamespace,
        packageKey: document.product.packageKey,
        releaseDigest: document.release.releaseDigest,
        scopeKind: 'tenant',
        scopeId: user?.tenantId
      });
      if (plan.blockers.length) throw new Error(plan.blockers.join('；'));
      const dependencies = plan.dependencyLocks.filter(
        (lock) =>
          lock.kind !== 'plugin' ||
          lock.sourceNamespace !== document.product.sourceNamespace ||
          lock.key !== document.product.packageKey
      );
      if (dependencies.length) {
        const approved = await new Promise<boolean>((resolve) => {
          modal.confirm({
            title: interfaceCopy('确认依赖修订'),
            content: dependencyReviewContent({ ...plan, dependencyLocks: dependencies }),
            okText: interfaceCopy('确认安装'),
            cancelText: interfaceCopy('取消'),
            onOk: () => {
              resolve(true);
            },
            onCancel: () => {
              resolve(false);
            }
          });
        });
        if (!approved) return;
      }
      let requestKey = requestKeys.current.get(plan.planDigest);
      if (!requestKey) {
        requestKey = createClientIdempotencyKey('plugin-install-plan');
        requestKeys.current.set(plan.planDigest, requestKey);
      }
      onAccepted(
        await pluginMarketApi.installFromPlan(
          {
            planRef: plan.planRef,
            planDigest: plan.planDigest,
            scope: { kind: 'tenant' }
          },
          requestKey
        )
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('安装失败，请重试'));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  return { install, pending, error };
}

function dependencyReviewContent(plan: PluginInstallPlan) {
  const kinds = {
    plugin: interfaceCopy('插件'),
    skill: interfaceCopy('技能'),
    agent: interfaceCopy('智能体'),
    workflow: interfaceCopy('工作流')
  };
  return (
    <div className="market-plugin-dependency-review">
      <p>{interfaceCopy('此安装计划引用以下已固定的依赖修订，请核对来源和内容摘要。')}</p>
      <ul>
        {[...plan.dependencyLocks]
          .sort((left, right) => (left.installOrder ?? 0) - (right.installOrder ?? 0))
          .map((lock) => (
            <li key={`${lock.kind}:${lock.sourceNamespace}:${lock.key}`}>
              {lock.installOrder
                ? interfaceCopy('第 {{v0}} 步 · ', { v0: lock.installOrder })
                : null}
              {kinds[lock.kind]} · {lock.sourceNamespace}/{lock.key}
              {lock.version ? ` · ${lock.version}` : null}
              <br />
              <code>{lock.revision}</code>
            </li>
          ))}
      </ul>
    </div>
  );
}

function RemoteBindForm({
  acceptance,
  onBound
}: {
  acceptance: PluginInstallAcceptance;
  onBound: (value: Pick<PluginInstallAcceptance, 'state' | 'currentStep'>) => void;
}) {
  useInterfaceLanguage();
  const { message } = App.useApp();
  const [endpoint, setEndpoint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  if (acceptance.installationHandle) {
    return (
      <QueuedInstallationStatus
        key={acceptance.operationHandle}
        operationHandle={acceptance.operationHandle}
      />
    );
  }
  if (acceptance.state !== 'waiting_input') {
    return (
      <p className="market-plugin-file-empty" role="status">
        {acceptance.state === 'succeeded'
          ? interfaceCopy('远程服务已绑定。')
          : interfaceCopy('安装状态：{{v0}}', { v0: acceptance.currentStep })}
      </p>
    );
  }
  return (
    <form
      className="market-plugin-overview"
      aria-label={interfaceCopy('绑定远程服务')}
      onSubmit={(event) => {
        event.preventDefault();
        if (submitting.current) return;
        submitting.current = true;
        setBusy(true);
        setError('');
        void (async () => {
          try {
            const bound = await pluginMarketApi.bindRemote({
              operationHandle: acceptance.operationHandle,
              endpoint: endpoint.trim()
            });
            onBound({ state: bound.state, currentStep: bound.currentStep });
            if (bound.health !== 'healthy') {
              void message.warning(interfaceCopy('已记录地址，但远程握手尚未确认健康。'));
              return;
            }
            void message.success(interfaceCopy('远程服务已绑定。'));
          } catch (error) {
            setError(error instanceof Error ? error.message : interfaceCopy('绑定失败'));
          } finally {
            submitting.current = false;
            setBusy(false);
          }
        })();
      }}
    >
      <label>
        {interfaceCopy('远程服务地址')}
        <TextInput
          value={endpoint}
          onChange={(event) => setEndpoint(event.target.value)}
          placeholder="https://plugin.example/mcp"
          required
          disabled={busy}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <Button htmlType="submit" type="primary" size="small" loading={busy} disabled={busy}>
        {interfaceCopy('绑定并握手')}
      </Button>
    </form>
  );
}

function QueuedInstallationStatus({ operationHandle }: { operationHandle: string }) {
  useInterfaceLanguage();
  const status = useQuery({
    queryKey: ['plugin-installation-operation', operationHandle],
    queryFn: ({ signal }) => pluginMarketApi.getInstallationOperation(operationHandle, signal),
    refetchInterval: (query) => {
      if (query.state.status === 'error') return false;
      const operation = query.state.data;
      return operation &&
        ['succeeded', 'failed', 'cancelled'].includes(operation.executionState ?? operation.state)
        ? false
        : 1500;
    }
  });
  const client = useQueryClient();
  const { user } = useAuth();
  const settled = status.data?.executionState ?? status.data?.state;
  useEffect(() => {
    if (!settled || !['succeeded', 'failed', 'cancelled'].includes(settled)) return;
    void client.invalidateQueries({ queryKey: ['standard-plugin-management'] });
    void client.invalidateQueries({
      queryKey: queryKeys.pluginMarket.catalog(user?.tenantId ?? '')
    });
    void client.invalidateQueries({ queryKey: queryKeys.sessionPluginCatalog.current });
  }, [client, settled, user?.tenantId]);
  if (status.isError) {
    return (
      <p role="alert">
        {interfaceCopy('暂时无法读取安装状态。')}
        <Button onClick={() => void status.refetch()}>{interfaceCopy('重试')}</Button>
      </p>
    );
  }
  const operation = status.data;
  const state = operation?.executionState ?? operation?.state;
  const label =
    state === 'succeeded'
      ? interfaceCopy('插件已安装，尚未激活。')
      : state === 'failed'
        ? interfaceCopy('安装未完成，请在安装管理中查看详情或重试。')
        : state === 'cancelled'
          ? interfaceCopy('安装已取消。')
          : state === 'cancelling'
            ? interfaceCopy('正在取消安装。')
            : interfaceCopy('正在安装插件…');
  return (
    <p className="market-plugin-file-empty" role="status">
      {label}
    </p>
  );
}

function PluginActions({ detail }: { detail: PluginOfferDetail }) {
  useInterfaceLanguage();
  const { message } = App.useApp();
  const identity = detail.offer.ref.offerId;

  async function copyText(text: string, ok: string) {
    try {
      if (!(await copyTextToClipboard(text))) throw new Error(interfaceCopy('复制失败'));
      void message.success(ok);
    } catch {
      void message.error(interfaceCopy('复制失败，请手动复制'));
    }
  }

  return (
    <div className="market-plugin-hero-actions">
      <Button
        type="text"
        size="small"
        aria-label={interfaceCopy('复制标识')}
        icon={<CopyOutlined aria-hidden />}
        onClick={() => void copyText(identity, interfaceCopy('标识已复制'))}
      >
        {interfaceCopy('复制标识')}
      </Button>
    </div>
  );
}

function OverviewPane({ detail }: { detail: PluginOfferDetail }) {
  useInterfaceLanguage();
  const operations = detail.offer.interface.allowedOperations;
  const abilities = detail.offer.display.abilities;
  const contributions = contributionRows(detail.offer.contributions);
  const declaredAbilities = sameStringSet(abilities, operations) ? [] : abilities;
  const rows = [
    operations.length ? { label: interfaceCopy('允许的操作'), value: operations } : undefined,
    declaredAbilities.length
      ? { label: interfaceCopy('声明能力'), value: declaredAbilities }
      : undefined
  ].filter((row): row is { label: string; value: string[] } => Boolean(row));

  if (rows.length === 0 && contributions.length === 0) {
    return <p className="market-plugin-file-empty">{interfaceCopy('未声明允许的操作和贡献')}</p>;
  }

  return (
    <article className="market-plugin-overview">
      <div className="market-plugin-contract-surface">
        {rows.length ? (
          <dl className="market-plugin-spec" aria-label={interfaceCopy('插件契约')}>
            {rows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>
                  {row.value.map((item) => (
                    <code key={item}>{item}</code>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        {contributions.length ? (
          <dl className="market-plugin-spec" aria-label={interfaceCopy('插件贡献')}>
            {contributions.map((contribution) => (
              <div key={contribution.id}>
                <dt>{contribution.kind}</dt>
                <dd>
                  <code>{contribution.name}</code>
                  {contribution.note ? <p>{contribution.note}</p> : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </article>
  );
}

function DependenciesPane({
  dependencies,
  names,
  onOpen
}: {
  dependencies: ExactOfferRef[];
  names: Record<string, string>;
  onOpen: (reference: ExactOfferRef) => void;
}) {
  useInterfaceLanguage();
  if (dependencies.length === 0) {
    return <p className="market-plugin-file-empty">{interfaceCopy('不依赖其他插件')}</p>;
  }

  return (
    <section className="market-plugin-overview" aria-label={interfaceCopy('依赖的其他插件')}>
      <dl className="market-plugin-spec">
        {dependencies.map((dependency) => (
          <div key={`${dependency.offerId}@${dependency.revisionId}`}>
            <dt>{interfaceCopy('插件')}</dt>
            <dd>
              <Button
                type="link"
                onClick={() => onOpen(dependency)}
                aria-label={interfaceCopy('查看插件 {{v0}}', {
                  v0: names[dependency.offerId] || interfaceCopy('依赖插件')
                })}
              >
                {names[dependency.offerId] || interfaceCopy('查看依赖插件')}
              </Button>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function contributionRows(contributions: PluginContribution[]) {
  return contributions.flatMap((contribution) => {
    if (contribution.tool) {
      const note =
        contribution.tool.presentation.pendingTitle.trim() ||
        contribution.tool.presentation.succeededTitle.trim();
      return [
        {
          id: contribution.id,
          kind: '工具',
          name: contribution.tool.operation,
          note: note || undefined
        }
      ];
    }
    if (contribution.context) {
      return [
        { id: contribution.id, kind: '上下文', name: contribution.context.key, note: undefined }
      ];
    }
    if (contribution.event) {
      return [
        { id: contribution.id, kind: '事件', name: contribution.event.name, note: undefined }
      ];
    }
    if (contribution.surface) {
      return [
        { id: contribution.id, kind: '界面', name: contribution.surface.kind, note: undefined }
      ];
    }
    return [];
  });
}

function sameStringSet(left: string[], right: string[]) {
  return left.length === right.length && left.every((item) => right.includes(item));
}
