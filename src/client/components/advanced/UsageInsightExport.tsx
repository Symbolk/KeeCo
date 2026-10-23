import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  Alert,
  Button,
  Checkbox,
  Dropdown,
  Modal,
  Space,
  Spin,
  Typography
} from '@keeco/components/basic';
import { Download } from 'lucide-react';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom';
import type { UsageBillingPeriod, UsageBreakdown, UsageTrendPoint } from '../../shared/api';
import { useBranding } from '../../shared/branding';
import { UsageNaturalPeriodControl, type UsageCallVolumePeriod } from './UsageCallVolumeChart';
import {
  USAGE_INSIGHT_METRICS,
  type UsageInsightMetric,
  type UsageInsightSubject,
  type UsageInsightSummary
} from './UsageInsightBoard';
import {
  buildUsageInsightExportExcel,
  buildUsageInsightExportFilename,
  buildUsageInsightExportHtml,
  downloadBlob,
  formatUsageInsightExportPeriodCaption,
  sameUsageInsightExportRange,
  usageInsightExportFetchingDetail,
  usageInsightExportOnDemandHint,
  usageInsightExportPhaseLabel,
  type UsageInsightExportFormat,
  type UsageInsightExportPayload,
  type UsageInsightExportPhase
} from './usageInsightExportBuilders';
import './UsageInsightExport.css';

const { Text } = Typography;

const DEFAULT_METRICS: UsageInsightMetric[] = ['tokens', 'cost', 'requests'];

export interface UsageInsightExportButtonProps {
  subject: UsageInsightSubject;
  period: UsageCallVolumePeriod;
  billingPeriod?: UsageBillingPeriod;
  anchorDate: Date;
  summary: UsageInsightSummary;
  trend: UsageTrendPoint[];
  breakdown?: UsageBreakdown[];
  modelBreakdown?: UsageBreakdown[];
  apiKeyBreakdown?: UsageBreakdown[];
  breakdownTitle?: string;
  modelBreakdownTitle?: string;
  apiKeyBreakdownTitle?: string;
  insightLoading?: boolean;
  disabled?: boolean;
  fetchInsight?: (
    period: UsageCallVolumePeriod,
    anchorDate: Date
  ) => Promise<UsageInsightExportPayload>;
}

/** Only mount under a data router — `useBlocker` throws inside MemoryRouter. */
function ExportRouteLeaveGuard({ when }: { when: boolean }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const blocker = useBlocker(when);

  return (
    <Modal
      open={blocker.state === 'blocked'}
      title={interfaceCopy('导出尚未完成，确定离开？')}
      okText={interfaceCopy('放弃导出并离开')}
      cancelText={interfaceCopy('继续导出')}
      okButtonProps={{ danger: true }}
      onOk={() => {
        if (blocker.state === 'blocked') blocker.proceed();
      }}
      onCancel={() => {
        if (blocker.state === 'blocked') blocker.reset();
      }}
    >
      {interfaceCopy('离开后当前导出进度会丢失。')}
    </Modal>
  );
}

export function UsageInsightExportButton({
  subject,
  period,
  billingPeriod,
  anchorDate,
  summary,
  trend,
  breakdown,
  modelBreakdown,
  apiKeyBreakdown,
  breakdownTitle = '智能体分布',
  modelBreakdownTitle = '模型用量',
  apiKeyBreakdownTitle = 'API Key 用量',
  insightLoading = false,
  disabled = false,
  fetchInsight
}: UsageInsightExportButtonProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { profile: branding } = useBranding();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<UsageInsightExportFormat>('png');
  const [exportPeriod, setExportPeriod] = useState<UsageCallVolumePeriod>(period);
  const [exportAnchorDate, setExportAnchorDate] = useState<Date>(anchorDate);
  const [selectedMetrics, setSelectedMetrics] = useState<UsageInsightMetric[]>(DEFAULT_METRICS);
  const [phase, setPhase] = useState<UsageInsightExportPhase>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fetchElapsedSec, setFetchElapsedSec] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFilename, setPreviewFilename] = useState<string | null>(null);
  const dataRouter = useContext(UNSAFE_DataRouterContext);

  const isBusy =
    phase === 'fetching' ||
    phase === 'building' ||
    phase === 'rendering' ||
    phase === 'downloading';
  const isProgress = isBusy || phase === 'preview' || phase === 'done' || phase === 'error';

  const rangeChanged = !sameUsageInsightExportRange(
    { period, anchorDate },
    { period: exportPeriod, anchorDate: exportAnchorDate }
  );
  const needsOnDemandFetch = rangeChanged || insightLoading;

  useEffect(() => {
    if (!isBusy) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isBusy]);

  useEffect(() => {
    if (phase !== 'fetching') {
      setFetchElapsedSec(0);
      return undefined;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setFetchElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const clearPreview = useCallback(() => {
    setPreviewUrl(null);
    setPreviewFilename(null);
  }, []);

  const openModal = useCallback(
    (nextFormat: UsageInsightExportFormat) => {
      setFormat(nextFormat);
      setExportPeriod(period);
      setExportAnchorDate(anchorDate);
      setSelectedMetrics(DEFAULT_METRICS);
      setPhase('config');
      setErrorMessage(null);
      setFetchElapsedSec(0);
      clearPreview();
      setOpen(true);
    },
    [anchorDate, clearPreview, period]
  );

  const closeModal = useCallback(() => {
    if (isBusy) return;
    setOpen(false);
    setPhase('idle');
    setErrorMessage(null);
    setFetchElapsedSec(0);
    clearPreview();
  }, [clearPreview, isBusy]);

  const backToConfig = useCallback(() => {
    if (isBusy) return;
    setPhase('config');
    setErrorMessage(null);
    clearPreview();
  }, [clearPreview, isBusy]);

  const currentPayload = useMemo<UsageInsightExportPayload>(
    () => ({
      summary,
      trend,
      billingPeriod,
      breakdown,
      modelBreakdown,
      apiKeyBreakdown
    }),
    [apiKeyBreakdown, billingPeriod, breakdown, modelBreakdown, summary, trend]
  );

  const runExport = useCallback(async () => {
    if (selectedMetrics.length === 0) return;
    setErrorMessage(null);
    clearPreview();

    try {
      let payload = currentPayload;
      const willFetch = !sameUsageInsightExportRange(
        { period, anchorDate },
        { period: exportPeriod, anchorDate: exportAnchorDate }
      )
        ? true
        : insightLoading;

      if (willFetch) {
        if (!fetchInsight) {
          throw new Error(
            insightLoading
              ? '用量数据仍在按需加载中，请稍候再导出，或等待当前洞察加载完成。'
              : '当前页面暂不支持按新时间范围导出，请先切换洞察时间后再试。'
          );
        }
        setPhase('fetching');
        payload = await fetchInsight(exportPeriod, exportAnchorDate);
      }

      setPhase('building');
      const buildInput = {
        brandName: branding.productName,
        subject,
        period: exportPeriod,
        anchorDate: exportAnchorDate,
        metrics: selectedMetrics,
        payload,
        breakdownTitle,
        modelBreakdownTitle,
        apiKeyBreakdownTitle
      };
      const filename = buildUsageInsightExportFilename(
        subject.name,
        exportPeriod,
        exportAnchorDate,
        selectedMetrics,
        format,
        payload.billingPeriod ?? billingPeriod
      );

      if (format === 'excel') {
        const blob = await buildUsageInsightExportExcel(buildInput);
        setPhase('downloading');
        downloadBlob(blob, filename);
        setPhase('done');
        return;
      }

      const html = buildUsageInsightExportHtml(buildInput);
      setPhase('rendering');
      const host = document.createElement('div');
      host.className = 'usage-insight-export-offscreen';
      host.setAttribute('aria-hidden', 'true');
      host.innerHTML = html;
      document.body.appendChild(host);
      const root = host.querySelector('.uie-export-root');
      if (!(root instanceof HTMLElement)) {
        host.remove();
        throw new Error('长图内容生成失败，请重试。');
      }
      await waitForPaint();
      const { toPng } = await import('html-to-image');
      const dataUrl = await toPng(root, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#ffffff'
      });
      host.remove();
      setPreviewUrl(dataUrl);
      setPreviewFilename(filename);
      setPhase('preview');
    } catch (error) {
      setPhase('error');
      setErrorMessage(error instanceof Error ? error.message : '导出失败，请稍后重试。');
    }
  }, [
    anchorDate,
    apiKeyBreakdownTitle,
    billingPeriod,
    branding.productName,
    breakdownTitle,
    clearPreview,
    currentPayload,
    exportAnchorDate,
    exportPeriod,
    fetchInsight,
    format,
    insightLoading,
    modelBreakdownTitle,
    period,
    selectedMetrics,
    subject
  ]);

  const confirmDownloadPreview = useCallback(() => {
    if (!previewUrl || !previewFilename) return;
    setPhase('downloading');
    downloadDataUrl(previewUrl, previewFilename);
    setPhase('done');
  }, [previewFilename, previewUrl]);

  const menuItems = [
    {
      key: 'excel',
      label: interfaceCopy('导出 Excel'),
      onClick: () => openModal('excel')
    },
    {
      key: 'png',
      label: interfaceCopy('导出 PNG'),
      onClick: () => openModal('png')
    }
  ];

  const phaseLabel = usageInsightExportPhaseLabel(phase, format);
  const canSubmit = selectedMetrics.length > 0 && !isBusy;
  const submitLabel =
    format === 'png'
      ? needsOnDemandFetch
        ? '查询并生成预览'
        : '生成预览'
      : needsOnDemandFetch
        ? '查询并导出'
        : '开始导出';
  return (
    <>
      {dataRouter ? <ExportRouteLeaveGuard when={isBusy} /> : null}
      <Dropdown
        disabled={disabled || isBusy}
        menu={{ items: menuItems }}
        placement="bottomRight"
        trigger={['click']}
      >
        <Button
          aria-label={interfaceCopy('导出用量洞察')}
          className="usage-insight-export-trigger"
          disabled={disabled || isBusy}
          icon={<Download size={14} aria-hidden />}
          loading={isBusy}
          type="text"
        >
          {interfaceCopy('导出')}
        </Button>
      </Dropdown>

      <Modal
        centered
        className="usage-insight-export-modal"
        closable={!isBusy}
        destroyOnHidden
        footer={null}
        keyboard={!isBusy}
        mask={{ closable: !isBusy }}
        open={open}
        title={format === 'excel' ? interfaceCopy('导出 Excel') : interfaceCopy('导出 PNG 长图')}
        overlaySize={phase === 'preview' ? 'wide' : 'standard'}
        onCancel={closeModal}
      >
        {isProgress ? (
          <div className="usage-insight-export-progress" aria-live="polite">
            {isBusy ? (
              <Alert
                showIcon
                type="warning"
                title={interfaceCopy(
                  '导出进行中，请勿刷新或离开本页面，否则导出数据会丢失，需要重新开始。'
                )}
              />
            ) : null}

            {phase === 'fetching' ? (
              <Alert
                showIcon
                type="info"
                style={{ marginTop: 12 }}
                title={usageInsightExportFetchingDetail()}
                description={
                  fetchElapsedSec > 0
                    ? `已等待 ${fetchElapsedSec} 秒。按需查询可能需要几秒到十几秒，请继续等待。`
                    : '按需查询可能需要几秒到十几秒，请耐心等待。'
                }
              />
            ) : null}

            {phase === 'preview' && previewUrl ? (
              <div className="usage-insight-export-preview">
                <Alert
                  showIcon
                  type="info"
                  title={interfaceCopy(
                    '请先预览长图。确认无误后再下载；不满意可返回重新选择范围或指标。'
                  )}
                />
                <div className="usage-insight-export-preview-frame">
                  <img alt="用量洞察导出预览" src={previewUrl} />
                </div>
                <div className="usage-insight-export-progress-actions">
                  <Space wrap>
                    <Button onClick={backToConfig}>{interfaceCopy('重新选择')}</Button>
                    <Button onClick={() => void runExport()}>{interfaceCopy('重新生成')}</Button>
                    <Button type="primary" onClick={confirmDownloadPreview}>
                      {interfaceCopy('确认下载')}
                    </Button>
                  </Space>
                </div>
              </div>
            ) : (
              <>
                <div className="usage-insight-export-progress-body">
                  {isBusy ? (
                    <Spin
                      size="large"
                      description={phase === 'fetching' ? '按需查询中' : undefined}
                    />
                  ) : null}
                  <div>
                    <strong>{phaseLabel}</strong>
                    {phase === 'fetching' ? (
                      <Text type="secondary" className="usage-insight-export-elapsed">
                        {fetchElapsedSec > 0
                          ? interfaceCopy('已用时 {{v0}} 秒', { v0: fetchElapsedSec })
                          : interfaceCopy('正在发起查询…')}
                      </Text>
                    ) : null}
                    {phase === 'done' ? (
                      <Text type="secondary">
                        {interfaceCopy('文件已开始下载。若浏览器拦截，请允许下载后重试。')}
                      </Text>
                    ) : null}
                    {phase === 'error' ? (
                      <Alert
                        showIcon
                        type="error"
                        style={{ marginTop: 12 }}
                        title={interfaceCopy('导出失败')}
                        description={errorMessage || '请稍后重试。'}
                      />
                    ) : null}
                  </div>
                </div>

                <div className="usage-insight-export-progress-actions">
                  {phase === 'error' ? (
                    <Space>
                      <Button onClick={closeModal}>{interfaceCopy('关闭')}</Button>
                      <Button onClick={backToConfig}>{interfaceCopy('重新选择')}</Button>
                      <Button type="primary" onClick={() => void runExport()}>
                        {interfaceCopy('重试')}
                      </Button>
                    </Space>
                  ) : null}
                  {phase === 'done' ? (
                    <Space>
                      {format === 'png' ? (
                        <Button onClick={backToConfig}>{interfaceCopy('继续导出')}</Button>
                      ) : null}
                      <Button type="primary" onClick={closeModal}>
                        {interfaceCopy('完成')}
                      </Button>
                    </Space>
                  ) : null}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="usage-insight-export-form">
            <Alert
              showIcon
              type={needsOnDemandFetch ? 'warning' : 'info'}
              title={
                needsOnDemandFetch
                  ? interfaceCopy('将按所选时间范围按需查询后生成')
                  : interfaceCopy('将使用当前洞察数据生成')
              }
              description={
                <>
                  <div>{usageInsightExportOnDemandHint(needsOnDemandFetch)}</div>
                  <div style={{ marginTop: 6 }}>
                    {format === 'png'
                      ? interfaceCopy(
                          'PNG 会先生成预览，确认后再下载；请勿在生成过程中刷新或离开本页面。'
                        )
                      : interfaceCopy('请勿在导出过程中刷新或离开本页面，否则导出数据会丢失。')}
                  </div>
                </>
              }
            />

            <section className="usage-insight-export-field" aria-label={interfaceCopy('导出范围')}>
              <h4>{interfaceCopy('导出范围')}</h4>
              <UsageNaturalPeriodControl
                anchorDate={exportAnchorDate}
                billingPeriod={billingPeriod}
                className="usage-insight-export-period"
                period={exportPeriod}
                variant="toolbar"
                onAnchorDateChange={setExportAnchorDate}
                onPeriodChange={setExportPeriod}
              />
              <Text type="secondary">
                {interfaceCopy('当前选择：')}
                {formatUsageInsightExportPeriodCaption(
                  exportPeriod,
                  exportAnchorDate,
                  billingPeriod
                )}
                {needsOnDemandFetch
                  ? interfaceCopy(' · 确认后将按需查询')
                  : interfaceCopy(' · 与当前洞察一致')}
              </Text>
            </section>

            <section className="usage-insight-export-field" aria-label={interfaceCopy('导出指标')}>
              <h4>{interfaceCopy('导出指标')}</h4>
              <Checkbox.Group
                className="usage-insight-export-metrics"
                options={USAGE_INSIGHT_METRICS.map((item) => ({
                  label: item.label,
                  value: item.value
                }))}
                value={selectedMetrics}
                onChange={(values) => setSelectedMetrics(values as UsageInsightMetric[])}
              />
              {selectedMetrics.length === 0 ? (
                <Text type="danger">{interfaceCopy('请至少选择一个指标')}</Text>
              ) : null}
            </section>

            <div className="usage-insight-export-form-actions">
              <Button onClick={closeModal}>{interfaceCopy('取消')}</Button>
              <Button disabled={!canSubmit} type="primary" onClick={() => void runExport()}>
                {submitLabel}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function downloadDataUrl(dataUrl: string, filename: string) {
  const anchor = document.createElement('a');
  anchor.href = dataUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function waitForPaint() {
  return new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

export type { UsageInsightExportFormat, UsageInsightExportPayload };
