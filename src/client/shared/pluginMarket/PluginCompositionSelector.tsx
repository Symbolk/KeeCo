import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { SaveButton } from '@keeco/components/basic/Controls';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Empty,
  Radio,
  Skeleton,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import {
  CheckCircle2,
  CircleHelp,
  LockKeyhole,
  PlugZap,
  RotateCcw,
  Save,
  ShieldAlert,
  TriangleAlert,
  XCircle
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  pluginMarketApi,
  pluginMarketFailure,
  createClientIdempotencyKey,
  type PluginCatalogItem,
  type PluginAvailability,
  type PluginCompositionPreview,
  type PluginMarketFailure,
  type PluginPolicyRevision,
  type PluginSelectionDetail,
  type PluginSelectionPreview,
  type PluginSubjectRef,
  type PluginViolation,
  type ExactOfferRef
} from '../api';
import {
  createCompositionDraft,
  draftIntents,
  exactOfferKey,
  setSlotExplicitOffers,
  setSlotMode,
  validateCompositionDraft,
  type PluginCompositionDraft
} from './model';
import { CommunityProductCard } from './CommunityVisual';
import { catalogItemToDisplay } from './display';
import { categoryLabel, friendlyName } from './PluginCatalogSurface';
import { PluginStatus } from './PluginVisual';
import './pluginMarket.css';

export interface PluginCompositionSelectorProps {
  tenantId: string;
  subject: PluginSubjectRef;
  disabled?: boolean;
  onPublished?: (selection: PluginSelectionDetail) => void;
}

export function PluginCompositionSelector({
  tenantId,
  subject,
  disabled,
  onPublished
}: PluginCompositionSelectorProps) {
  useInterfaceLanguage();
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [policy, setPolicy] = useState<PluginPolicyRevision>();
  const [current, setCurrent] = useState<PluginSelectionDetail>();
  const [catalog, setCatalog] = useState<PluginCatalogItem[]>([]);
  const [draft, setDraft] = useState<PluginCompositionDraft>({});
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<PluginMarketFailure>();
  const [preview, setPreview] = useState<PluginSelectionPreview>();
  const [previewFailure, setPreviewFailure] = useState<PluginMarketFailure>();
  const [previewing, setPreviewing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [versionConflict, setVersionConflict] = useState(false);
  const [composition, setComposition] = useState<PluginCompositionPreview>();
  const previewGeneration = useRef(0);
  const publishKey = useRef<string | undefined>(undefined);
  const loadController = useRef<AbortController | undefined>(undefined);

  const load = useCallback(async () => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    setLoadFailure(undefined);
    try {
      const [nextPolicy, nextCatalog, nextSelection] = await Promise.all([
        pluginMarketApi.getPolicy(subject, undefined, controller.signal),
        loadVisibleCatalog(controller.signal),
        pluginMarketApi
          .getSelection(subject, undefined, controller.signal)
          .catch((error: unknown) => {
            if (pluginMarketFailure(error).kind === 'not_found') return undefined;
            throw error;
          })
      ]);
      setPolicy(nextPolicy);
      setCatalog(nextCatalog);
      setCurrent(nextSelection);
      setDraft(createCompositionDraft(nextPolicy, nextSelection?.selection));
      setVersionConflict(false);
      setComposition(undefined);
    } catch (error) {
      if (!controller.signal.aborted) setLoadFailure(pluginMarketFailure(error));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [subject.kind, subject.id, tenantId]);

  useEffect(() => {
    void load();
    return () => loadController.current?.abort();
  }, [load]);

  const intents = useMemo(() => (policy ? draftIntents(policy, draft) : []), [policy, draft]);
  const intentFingerprint = useMemo(() => JSON.stringify(intents), [intents]);
  const localViolations = useMemo(
    () => (policy ? validateCompositionDraft(policy, draft, catalog) : []),
    [policy, draft, catalog]
  );
  const serverViolations = previewFailure?.violations ?? [];
  const blockingLocalViolations = localViolations.filter(
    (violation) => violation.code !== 'dependency_pending'
  );
  const summaryViolations = mergeViolations(serverViolations, localViolations);

  useEffect(() => {
    if (!policy || loading) return;
    publishKey.current = undefined;
    setComposition(undefined);
    const controller = new AbortController();
    const generation = ++previewGeneration.current;
    const timer = window.setTimeout(() => {
      setPreviewing(true);
      setPreviewFailure(undefined);
      pluginMarketApi
        .previewSelection({ subject, policy: policy.ref, slots: intents }, controller.signal)
        .then((result) => {
          if (generation === previewGeneration.current) setPreview(result);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted && generation === previewGeneration.current) {
            setPreview(undefined);
            setPreviewFailure(pluginMarketFailure(error));
          }
        })
        .finally(() => {
          if (generation === previewGeneration.current) setPreviewing(false);
        });
    }, 360);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [intentFingerprint, loading, policy, subject.kind, subject.id]);

  async function publish() {
    if (!policy || publishing || disabled) return;
    setPublishing(true);
    setVersionConflict(false);
    try {
      const request = {
        subject,
        policy: policy.ref,
        slots: intents,
        expectedSubjectVersion: current?.binding?.generation ?? 0
      };
      const checked = await pluginMarketApi.previewSelection(request);
      setPreview(checked);
      setPreviewFailure(undefined);
      const key = publishKey.current ?? createClientIdempotencyKey('plugin-selection-publish');
      publishKey.current = key;
      const publication = await pluginMarketApi.publishSelection(request, key);
      const detail = await pluginMarketApi.getSelection(subject, publication.selection);
      setCurrent(detail);
      setDraft(createCompositionDraft(policy, detail.selection));
      setComposition(await pluginMarketApi.previewComposition(subject, publication.selection));
      onPublished?.(detail);
      message.success(
        t('pluginMarket.selector.publishSuccess', { defaultValue: '插件装配已保存' })
      );
    } catch (error) {
      const failure = pluginMarketFailure(error);
      setPreviewFailure(failure);
      if (failure.kind === 'version_conflict') setVersionConflict(true);
    } finally {
      setPublishing(false);
    }
  }

  if (loading) {
    return <Skeleton active paragraph={{ rows: 6 }} />;
  }
  if (loadFailure || !policy) {
    return (
      <Alert
        type="error"
        showIcon
        title={t('pluginMarket.selector.loadFailed', {
          defaultValue: '无法加载插件组合策略'
        })}
        description={loadFailure?.message}
        action={<Button onClick={() => void load()}>{t('common.retry', '重试')}</Button>}
      />
    );
  }

  return (
    <div className="plugin-composer" data-tenant-scope={tenantId}>
      <div className="plugin-composer__header">
        <div>
          <Typography.Title level={4}>
            {t('pluginMarket.selector.title', { defaultValue: '装配插件' })}
          </Typography.Title>
          <Typography.Text type="secondary">
            {t('pluginMarket.selector.description', {
              defaultValue:
                '每一类都是一个插槽。沿用推荐、换一个，或把可选插槽留空；保存前会检查冲突、依赖和可用状态。'
            })}
          </Typography.Text>
        </div>
        <Tag color="purple">{interfaceCopy('插槽规则已加载')}</Tag>
      </div>

      {versionConflict ? (
        <Alert
          type="warning"
          showIcon
          title={t('pluginMarket.selector.versionConflict', {
            defaultValue: '组合已被其他编辑者更新'
          })}
          description={t('pluginMarket.selector.versionConflictHint', {
            defaultValue: '请比较或重新载入当前组合；系统不会自动覆盖。'
          })}
          action={
            <Button icon={<RotateCcw size={14} />} onClick={() => void load()}>
              {t('pluginMarket.selector.reload', { defaultValue: '重新载入' })}
            </Button>
          }
        />
      ) : null}

      {summaryViolations.length > 0 ? (
        <Alert
          className="plugin-composer__summary"
          type={blockingLocalViolations.length || serverViolations.length ? 'error' : 'info'}
          showIcon
          icon={<ShieldAlert size={18} />}
          title={t('pluginMarket.selector.issueSummary', {
            count: summaryViolations.length,
            defaultValue: `发现 ${summaryViolations.length} 个组合问题`
          })}
          description={
            <Space orientation="vertical" size={2}>
              {summaryViolations.map((violation) => (
                <Button
                  key={violationKey(violation)}
                  type="link"
                  size="small"
                  onClick={() => focusSlot(violation.slotId)}
                >
                  {violation.message}
                </Button>
              ))}
            </Space>
          }
        />
      ) : null}

      <div className="plugin-composer__slots">
        {policy.slots.map((slot) => {
          const value = draft[slot.slotId] ?? { mode: 'inherit' as const, explicitOffers: [] };
          const issues = summaryViolations.filter((item) => item.slotId === slot.slotId);
          const candidates = candidatesForSlot(slot, catalog, value.explicitOffers);
          const describedBy = issues.length > 0 ? `plugin-slot-${slot.slotId}-errors` : undefined;
          return (
            <section
              className="plugin-slot"
              id={`plugin-slot-${slot.slotId}`}
              key={slot.slotId}
              role="group"
              aria-labelledby={`plugin-slot-${slot.slotId}-title`}
              aria-describedby={describedBy}
              tabIndex={-1}
            >
              <div className="plugin-slot__heading">
                <div>
                  <Typography.Text strong id={`plugin-slot-${slot.slotId}-title`}>
                    {categoryLabel(slot.contract)} · {slotContract(slot)}
                  </Typography.Text>
                  <Space size={6} wrap>
                    <Tag>
                      {slot.minSelections > 0 ? interfaceCopy('必选') : interfaceCopy('可选')}
                    </Tag>
                    {slot.requirements ? (
                      <>
                        <Tag color="blue">{slot.requirements.phase}</Tag>
                        <Tag>{slotAuthorityLabel(slot.requirements.authority)}</Tag>
                      </>
                    ) : null}
                    <Typography.Text type="secondary">
                      {slot.maxSelections === 1
                        ? interfaceCopy('最多选择 1 项')
                        : interfaceCopy('可选择 {{v0}}–{{v1}} 项', {
                            v0: slot.minSelections,
                            v1: slot.maxSelections
                          })}
                    </Typography.Text>
                  </Space>
                </div>
                {slot.runtimeAttachable ? (
                  <Tag color="purple">{interfaceCopy('可插拔扩展')}</Tag>
                ) : (
                  <Tag>
                    {slot.assemblyClass === 'structural'
                      ? interfaceCopy('基础运行组件')
                      : interfaceCopy('制作时配置')}
                  </Tag>
                )}
              </div>

              <div
                className={`plugin-slot__behavior ${slot.runtimeAttachable ? 'is-runtime' : 'is-structural'}`}
              >
                <span aria-hidden>
                  {slot.runtimeAttachable ? <PlugZap size={17} /> : <LockKeyhole size={17} />}
                </span>
                <div>
                  <Typography.Text strong>
                    {slot.runtimeAttachable
                      ? interfaceCopy('运行时可调整')
                      : interfaceCopy('开始前装好')}
                  </Typography.Text>
                  <Typography.Text type="secondary">
                    {slot.runtimeAttachable
                      ? interfaceCopy('排队或等待时，可以插入、拔下或替换')
                      : interfaceCopy('任务启动后固定使用已绑定的版本；替换后对新任务生效')}
                  </Typography.Text>
                </div>
              </div>

              <Radio.Group
                className="plugin-slot__modes tm-option-switch"
                optionType="button"
                buttonStyle="solid"
                value={value.mode}
                disabled={disabled}
                aria-label={`${slot.slotId} selection mode`}
                options={[
                  {
                    value: 'inherit',
                    label: t('pluginMarket.intent.inherit', { defaultValue: '沿用推荐' })
                  },
                  {
                    value: 'explicit',
                    label: t('pluginMarket.intent.explicit', { defaultValue: '换一个插件' })
                  },
                  ...(slot.minSelections === 0
                    ? [
                        {
                          value: 'disabled',
                          label: t('pluginMarket.intent.disabled', { defaultValue: '不装这个' })
                        }
                      ]
                    : [])
                ]}
                onChange={(event) =>
                  setDraft((currentDraft) =>
                    setSlotMode(currentDraft, slot.slotId, event.target.value)
                  )
                }
              />

              {value.mode === 'inherit' ? (
                <DefaultOfferList offers={slot.defaults} catalog={catalog} />
              ) : null}
              {value.mode === 'disabled' ? (
                <Typography.Text type="secondary">
                  {t('pluginMarket.selector.disabledHint', {
                    defaultValue: '新任务不会预装这类插件；已启动任务的插件配置保持不变。'
                  })}
                </Typography.Text>
              ) : null}
              {value.mode === 'explicit' ? (
                <ExplicitOfferControl
                  slotId={slot.slotId}
                  maximum={slot.maxSelections}
                  minimum={slot.minSelections}
                  candidates={candidates}
                  selected={value.explicitOffers}
                  disabled={disabled}
                  onChange={(offers) =>
                    setDraft((currentDraft) =>
                      setSlotExplicitOffers(currentDraft, slot.slotId, offers)
                    )
                  }
                />
              ) : null}

              {issues.length > 0 ? (
                <ul className="plugin-slot__errors" id={describedBy}>
                  {issues.map((issue) => (
                    <li key={violationKey(issue)}>
                      <TriangleAlert size={14} aria-hidden /> {issue.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>

      <div className="plugin-composer__footer">
        <Space size={8} wrap>
          <PreviewState pending={previewing} preview={preview} failure={previewFailure} />
          {composition ? (
            composition.runtime.state === 'ready' ? (
              <Tag color="success">{interfaceCopy('运行方案已就绪')}</Tag>
            ) : (
              <Tag color="warning">{interfaceCopy('装配已保存，运行方案待生成')}</Tag>
            )
          ) : null}
        </Space>
        <SaveButton
          icon={<Save size={15} />}
          loading={publishing}
          disabled={disabled || previewing || blockingLocalViolations.length > 0}
          onClick={() => void publish()}
        >
          {t('pluginMarket.selector.publish', { defaultValue: '检查并保存装配' })}
        </SaveButton>
      </div>
    </div>
  );
}

function slotAuthorityLabel(
  authority: NonNullable<PluginPolicyRevision['slots'][number]['requirements']>['authority']
) {
  switch (authority) {
    case 'observe':
      return interfaceCopy('观察插槽');
    case 'control':
      return interfaceCopy('控制插槽');
    case 'render':
      return interfaceCopy('展示插槽');
    default:
      return interfaceCopy('能力插槽');
  }
}

async function loadVisibleCatalog(signal: AbortSignal): Promise<PluginCatalogItem[]> {
  const result: PluginCatalogItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 2; page += 1) {
    const response = await pluginMarketApi.listOffers({ pageSize: 200, cursor }, signal);
    result.push(...response.items);
    cursor = response.nextCursor || undefined;
    if (!cursor) break;
  }
  return result;
}

function candidatesForSlot(
  slot: PluginPolicyRevision['slots'][number],
  catalog: PluginCatalogItem[],
  selected: ExactOfferRef[]
): PluginCatalogItem[] {
  const contract = slotContract(slot);
  const matches = catalog.filter(
    (item) => item.contract === contract && item.assemblyClass === slot.assemblyClass
  );
  const exact = new Map(matches.map((item) => [exactOfferKey(item.latestKnown), item]));
  for (const reference of [...slot.defaults, ...selected]) {
    if (!exact.has(exactOfferKey(reference)))
      exact.set(exactOfferKey(reference), syntheticItem(reference, slot));
  }
  return [...exact.values()];
}

function syntheticItem(
  reference: ExactOfferRef,
  slot: PluginPolicyRevision['slots'][number]
): PluginCatalogItem {
  return {
    display: {
      name: reference.offerId,
      summary: interfaceCopy('当前装配中保留的插件。'),
      providerName: '',
      icon: '',
      abilities: [],
      labels: { contract: slotContract(slot), category: categoryLabel(slot.contract) }
    },
    latestKnown: reference,
    source: 'system',
    contract: slot.contract,
    assemblyClass: slot.assemblyClass,
    createdAt: ''
  };
}

function slotContract(slot: PluginPolicyRevision['slots'][number]) {
  return slot.contract;
}

function DefaultOfferList({
  offers,
  catalog
}: {
  offers: ExactOfferRef[];
  catalog: PluginCatalogItem[];
}) {
  useInterfaceLanguage();
  if (offers.length === 0)
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={interfaceCopy('无默认项')} />;
  return (
    <div className="plugin-slot__defaults">
      {offers.map((offer) => {
        const item = catalog.find(
          (candidate) => exactOfferKey(candidate.latestKnown) === exactOfferKey(offer)
        );
        return (
          <div className="plugin-offer-row lk-plugin" key={exactOfferKey(offer)}>
            {item ? (
              <CommunityProductCard
                document={catalogItemToDisplay(item)}
                ariaLabel={interfaceCopy('查看插件 {{v0}}', { v0: friendlyName(item) })}
              />
            ) : (
              <strong>{offer.offerId}</strong>
            )}
            <AvailabilityIcon status={item?.availability?.status} />
            <small>{interfaceCopy('平台推荐')}</small>
          </div>
        );
      })}
    </div>
  );
}

function ExplicitOfferControl({
  slotId,
  maximum,
  minimum,
  candidates,
  selected,
  disabled,
  onChange
}: {
  slotId: string;
  maximum: number;
  minimum: number;
  candidates: PluginCatalogItem[];
  selected: ExactOfferRef[];
  disabled?: boolean;
  onChange: (offers: ExactOfferRef[]) => void;
}) {
  useInterfaceLanguage();
  const selectedKeys = selected.map(exactOfferKey);
  const byKey = new Map(candidates.map((item) => [exactOfferKey(item.latestKnown), item]));
  const option = (item: PluginCatalogItem) => {
    const status = item.availability?.status;
    return {
      value: exactOfferKey(item.latestKnown),
      disabled: disabled || status !== 'available',
      label: (
        <span className="plugin-offer-option lk-plugin">
          <CommunityProductCard
            document={catalogItemToDisplay(item)}
            ariaLabel={interfaceCopy('查看插件 {{v0}}', { v0: friendlyName(item) })}
          />
          <PluginStatus
            tone={
              status === 'available'
                ? 'success'
                : status === 'unknown' || !status
                  ? 'neutral'
                  : 'warning'
            }
          >
            {status === 'available'
              ? interfaceCopy('可用')
              : item.availability?.reasonCode.includes('unconfigured')
                ? interfaceCopy('未配置')
                : interfaceCopy('暂不可用')}
          </PluginStatus>
        </span>
      )
    };
  };
  if (maximum === 1) {
    return (
      <Radio.Group
        className="plugin-offer-options"
        aria-label={`${slotId} exact plugin`}
        value={selectedKeys[0] ?? ''}
        options={[
          ...(minimum === 0 ? [{ value: '', label: interfaceCopy('不选择显式项'), disabled }] : []),
          ...candidates.map(option)
        ]}
        onChange={(event) => {
          const item = byKey.get(event.target.value);
          onChange(item ? [item.latestKnown] : []);
        }}
      />
    );
  }
  return (
    <Checkbox.Group
      className="plugin-offer-options"
      aria-label={`${slotId} exact plugins`}
      value={selectedKeys}
      options={candidates.map(option)}
      onChange={(keys) =>
        onChange(
          keys
            .map((key) => byKey.get(String(key))?.latestKnown)
            .filter((item): item is ExactOfferRef => Boolean(item))
        )
      }
    />
  );
}

function AvailabilityIcon({ status }: { status?: PluginAvailability }) {
  useInterfaceLanguage();
  switch (status) {
    case 'available':
      return <CheckCircle2 className="is-available" size={17} aria-label={interfaceCopy('可用')} />;
    case 'degraded':
      return (
        <TriangleAlert className="is-degraded" size={17} aria-label={interfaceCopy('状态异常')} />
      );
    case 'unavailable':
      return <XCircle className="is-unavailable" size={17} aria-label={interfaceCopy('不可用')} />;
    default:
      return <CircleHelp className="is-unknown" size={17} aria-label={interfaceCopy('待确认')} />;
  }
}

function PreviewState({
  pending,
  preview,
  failure
}: {
  pending: boolean;
  preview?: PluginSelectionPreview;
  failure?: PluginMarketFailure;
}) {
  useInterfaceLanguage();
  if (pending)
    return <Typography.Text type="secondary">{interfaceCopy('正在检查组合…')}</Typography.Text>;
  if (failure)
    return <Typography.Text type="danger">{interfaceCopy('组合没有通过检查')}</Typography.Text>;
  if (preview)
    return (
      <Typography.Text type="success">
        <CheckCircle2 size={14} aria-hidden /> {interfaceCopy(' 组合检查通过')}
      </Typography.Text>
    );
  return (
    <Typography.Text type="secondary">{interfaceCopy('修改选择后会自动检查')}</Typography.Text>
  );
}

function mergeViolations(server: PluginViolation[], local: PluginViolation[]): PluginViolation[] {
  return [...new Map([...server, ...local].map((item) => [violationKey(item), item])).values()];
}

function violationKey(violation: PluginViolation) {
  return `${violation.code}:${violation.slotId ?? ''}:${violation.ruleId ?? ''}:${violation.offerRef ? exactOfferKey(violation.offerRef) : ''}`;
}

function focusSlot(slotId?: string) {
  if (!slotId) return;
  document.getElementById(`plugin-slot-${slotId}`)?.focus({ preventScroll: true });
  document
    .getElementById(`plugin-slot-${slotId}`)
    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
