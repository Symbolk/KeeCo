import { AsrError } from '@keeco/asr';
import { MonthlyBudgetError, type RecoveryReceipt, type UsageMeter } from '@keeco/usage';

type SpeechUsageEvent = Omit<RecoveryReceipt, 'status' | 'errorCode' | 'usage' | 'measurements'>;
const measurements = (seconds: number) => [
  { unit: 'audio-second' as const, quantity: String(seconds) }
];

/** A stream owns one receipt and grows its hold before each additional audio window. */
export class SpeechUsage {
  private reserved = false;
  private prepared = false;
  private reservedSeconds = 30;
  private settled?: Promise<Awaited<ReturnType<UsageMeter['record']>> | undefined>;

  constructor(
    private readonly options: {
      meter?: UsageMeter | null;
      event: SpeechUsageEvent;
      pricing: Record<string, unknown> | null;
      providerTenantId: string;
      upstreamModel: string;
      providerDirect: boolean;
    }
  ) {}

  private async admit(work: () => Promise<void>) {
    try {
      await work();
    } catch (cause) {
      if (!(cause instanceof MonthlyBudgetError)) throw cause;
      const message =
        cause.code === 'monthly_quota_exceeded'
          ? '本月可用额度不足，已停止发送录音。请联系管理员调整额度后重试。'
          : cause.code === 'billing_media_price_unavailable'
            ? '此语音模型尚未配置每秒价格，请在模型服务中完成计费配置。'
            : '语音计费暂不可用，已停止发送录音，请稍后重试。';
      throw new AsrError('asr_unavailable', message, { cause });
    }
  }

  async prepare() {
    const { meter, event, providerDirect, pricing, providerTenantId, upstreamModel } = this.options;
    if (!meter || providerDirect) return;
    await this.admit(async () => {
      this.reserved = await meter.reserve({
        tenantId: event.tenantId,
        subjectUserId: event.subjectUserId ?? null,
        requestId: event.requestId,
        modelCatalogId: event.modelCatalogId ?? null,
        pricing,
        protocol: event.protocol,
        estimatedTokens: null,
        estimatedMeasurements: measurements(this.reservedSeconds),
        reconciliation: { event, providerTenantId, upstreamModel }
      });
      if (this.reserved) {
        if (!meter.reconciliation)
          throw new MonthlyBudgetError('billing_reconciliation_unavailable', 503);
        await meter.reconciliation.markDispatched(event.tenantId, event.requestId);
      }
      this.prepared = true;
    });
  }

  async validate() {
    if (
      this.prepared &&
      !this.reserved &&
      !this.options.providerDirect &&
      (await this.options.meter?.isMonthlyManaged(this.options.event.tenantId))
    )
      throw new AsrError('asr_unavailable', '模型的计费配置已更新，请重新开始录音。');
  }

  async observeResponse(upstreamRequestId?: string) {
    if (this.reserved && upstreamRequestId)
      await this.options.meter?.reconciliation?.observeResponse(
        this.options.event.tenantId,
        this.options.event.requestId,
        upstreamRequestId
      );
  }

  async beforeSend(totalBytes: number) {
    if (!this.reserved || totalBytes <= this.reservedSeconds * 32000) return;
    const seconds = Math.ceil(totalBytes / (32000 * 30)) * 30;
    const { event, meter } = this.options;
    await this.admit(async () => {
      await meter!.extendUnitReservation({
        tenantId: event.tenantId,
        requestId: event.requestId,
        modelCatalogId: event.modelCatalogId!,
        protocol: event.protocol,
        measurements: measurements(seconds)
      });
      this.reservedSeconds = seconds;
    });
  }

  settle(input: {
    complete: boolean;
    failed: boolean;
    attemptedBytes: number;
    providerSeconds?: number;
  }) {
    return (this.settled ??= this.record(input));
  }

  private async record(input: {
    complete: boolean;
    failed: boolean;
    attemptedBytes: number;
    providerSeconds?: number;
  }) {
    const { meter, event, providerDirect, pricing } = this.options;
    if (!meter) return;
    // Sent PCM bounds admission; only the provider's completed receipt proves the bill.
    // Interrupted or missing receipts retain their hold for durable reconciliation.
    const seconds =
      input.attemptedBytes === 0 ? 0 : input.complete ? input.providerSeconds : undefined;
    const receipt: RecoveryReceipt = {
      ...event,
      status: input.failed ? 'failed' : input.complete ? 'succeeded' : 'cancelled',
      errorCode: seconds === undefined ? 'usage_unavailable' : null,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      ...(seconds !== undefined ? { measurements: measurements(seconds) } : {})
    };
    if (this.reserved) await meter.saveRecoveryReceipt(receipt);
    return providerDirect
      ? meter.recordUnbilled(receipt)
      : meter.recordWithPricing(receipt, { pricing });
  }
}
