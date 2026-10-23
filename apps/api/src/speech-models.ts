import type { AssetText } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import type { QuotaGuard } from '@keeco/quota';
import type { TraceSink, GatewayTraceRecord } from '@keeco/model-gateway';
import { AsrError, AsrEventQueue, dialAliyunDashScopeAt, type AsrStreamClient } from '@keeco/asr';
import {
  resolveAuthorizedModel,
  readModelContentPolicy,
  type ModelCatalogStore,
  type ModelAccessPolicy,
  type ModelPrincipal,
  type ProviderCredentialResolver
} from '@keeco/model-gateway';

export const REALTIME_ASR_PROTOCOL = 'dashscope.asr.realtime';
export interface SpeechModelView {
  modelId: string;
  name: AssetText;
  source: AssetText;
  upstreamModelId?: string;
  providerId?: string;
}
export interface SpeechModelResources {
  list(actor: ModelPrincipal): Promise<SpeechModelView[]>;
  open(actor: ModelPrincipal, modelId: string): Promise<AsrStreamClient>;
}
const unavailable = () =>
  new AsrError('asr_unavailable', '转写模型不可用或授权已失效，请重新选择。');

/** Continuous resource checks, independent of whether the microphone is currently silent. */
export async function guardSpeechStream(
  open: () => Promise<AsrStreamClient>,
  validate: () => Promise<void>
): Promise<AsrStreamClient> {
  await validate();
  const client = await open();
  try {
    await validate();
  } catch (error) {
    await client.close();
    throw error;
  }
  const queue = new AsrEventQueue(256);
  let closed: Promise<void> | undefined;
  let failure: unknown;
  let checking: Promise<void> | undefined;
  let checkedAt = 0;
  const close = () =>
    (closed ??= (async () => {
      clearInterval(timer);
      queue.end();
      await client.close();
    })());
  const check = () =>
    (checking ??= validate()
      .then(() => {
        checkedAt = Date.now();
      })
      .catch(async () => {
        failure = unavailable();
        queue.push({ kind: 'error', cause: failure });
        await close();
        throw failure;
      })
      .finally(() => {
        checking = undefined;
      }));
  const timer = setInterval(() => {
    if (!closed) void check().catch(() => undefined);
  }, 1000);
  timer.unref();
  void (async () => {
    try {
      for await (const event of client.events()) {
        if (closed) break;
        queue.push(event);
        if (event.kind === 'ended' || event.kind === 'error') break;
      }
    } catch {
      queue.push({ kind: 'error', cause: unavailable() });
    } finally {
      await close();
    }
  })().catch(() => undefined);
  return {
    async sendAudio(pcm) {
      if (failure || closed) throw failure ?? unavailable();
      if (Date.now() - checkedAt >= 1000) await check();
      if (failure || closed) throw failure ?? unavailable();
      await client.sendAudio(pcm);
    },
    async finish() {
      if (failure || closed) throw failure ?? unavailable();
      await check();
      await client.finish();
    },
    events: () => queue.iterator(),
    close
  };
}

/** Catalog and enterprise policy own selection; only this trusted boundary sees credentials. */
export class CatalogSpeechModels implements SpeechModelResources {
  constructor(
    private readonly deps: {
      store: ModelCatalogStore;
      policy: ModelAccessPolicy;
      credentials: ProviderCredentialResolver;
      dial?: typeof dialAliyunDashScopeAt;
      quotaGuard?: Pick<QuotaGuard, 'enforceRequest'>;
      traceSink?: TraceSink;
      assertUsageAllowed?: (tenantId: string) => Promise<void>;
    }
  ) {}
  async list(actor: ModelPrincipal): Promise<SpeechModelView[]> {
    const subjects = (await this.deps.policy.subjects?.(actor)) ?? [actor];
    const result: SpeechModelView[] = [];
    for (const tenantId of new Set(subjects.map((subject) => subject.tenantId))) {
      for (const model of await this.deps.store.listModels(tenantId, {})) {
        try {
          const binding = await resolveAuthorizedModel(
            this.deps.store,
            this.deps.policy,
            actor,
            model.id,
            REALTIME_ASR_PROTOCOL
          );
          if (/8k/i.test(binding.route.upstreamModelId)) continue;
          result.push({
            modelId: model.id,
            name: model.name ?? {},
            source: (await this.deps.policy.isEnterpriseResource?.(model))
              ? { zh: '企业授权', en: 'Enterprise access' }
              : binding.provider.name
          });
        } catch {
          /* An unavailable resource cannot remove the person's other choices. */
        }
      }
    }
    return result;
  }
  async open(actor: ModelPrincipal, modelId: string): Promise<AsrStreamClient> {
    const { store, policy, credentials } = this.deps;
    const binding = await resolveAuthorizedModel(
      store,
      policy,
      actor,
      modelId,
      REALTIME_ASR_PROTOCOL
    );
    // Audio time is not token usage. Refuse incompatible capped routes rather than bypassing their bounds.
    const enforceBounds = (provider: typeof binding.provider) => {
      if (provider.tpmLimit || provider.spendLimitMicros)
        throw new AsrError(
          'asr_invalid',
          '此供应商配置了 Token 或金额硬限额，实时语音尚不支持该计费限制，请使用独立语音资源。'
        );
    };
    enforceBounds(binding.provider);
    if (binding.provider.rpmLimit) {
      if (!this.deps.quotaGuard) throw unavailable();
      await this.deps.quotaGuard.enforceRequest({
        tenantId: binding.provider.tenantId,
        subject: `provider:${binding.provider.id}:rpm`,
        limit: binding.provider.rpmLimit,
        windowMs: 60000
      });
    }
    const endpoint = new URL(binding.provider.baseUrl);
    if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'wss:') throw unavailable();
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
      throw unavailable();
    endpoint.protocol = 'wss:';
    endpoint.pathname = '/api-ws/v1/inference';
    // The capture contract is 16 kHz; an 8 kHz-only model must not be advertised as compatible.
    if (/8k/i.test(binding.route.upstreamModelId))
      throw new AsrError('asr_invalid', '当前转写输入为 16kHz，请选择兼容的实时模型。');
    const validate = async () => {
      if ((await readModelContentPolicy(store, binding.model.tenantId)).dlpEnabled)
        throw new AsrError(
          'asr_invalid',
          '此转写资源启用了内容检查，实时音频暂不支持该检查，已停止向模型发送。'
        );
      await this.deps.assertUsageAllowed?.(binding.model.tenantId);
      const [model, route, provider] = await Promise.all([
        store.getModel(binding.model.tenantId, binding.model.id),
        store.getRoute(binding.model.tenantId, binding.route.id),
        store.getProvider(binding.provider.tenantId, binding.provider.id)
      ]);
      if (
        !model ||
        model.status !== 'enabled' ||
        !(await policy.canUse(actor, model)) ||
        model.ownerUserId !== binding.model.ownerUserId ||
        !route ||
        route.status !== 'enabled' ||
        route.modelCatalogId !== model.id ||
        route.providerId !== binding.provider.id ||
        route.protocol !== REALTIME_ASR_PROTOCOL ||
        !provider ||
        provider.status !== 'active' ||
        provider.ownerUserId !== binding.provider.ownerUserId ||
        provider.credentialRef !== binding.provider.credentialRef ||
        provider.baseUrl !== binding.provider.baseUrl
      )
        throw unavailable();
      enforceBounds(provider);
      if (provider.rpmLimit !== binding.provider.rpmLimit) throw unavailable();
    };
    const requestId = newEntityId();
    const startedAt = new Date();
    let bytes = 0;
    let complete = false;
    let failed = false;
    const trace: GatewayTraceRecord = {
      requestId,
      traceId: requestId,
      tenantId: binding.model.tenantId,
      userId: binding.resourcePrincipal?.userId ?? actor.userId,
      status: 'started',
      stage: 'provider',
      statusCode: 0,
      errorReason: null,
      errorMessage: null,
      modelCatalogId: binding.model.id,
      providerId: binding.provider.id,
      platformModel: binding.model.modelId,
      upstreamModel: binding.route.upstreamModelId,
      providerName: binding.provider.name,
      protocol: REALTIME_ASR_PROTOCOL,
      streaming: true,
      callerType: 'gateway',
      agentId: null,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencyMs: 0,
      firstChunkLatencyMs: 0,
      requestSummary: { operation: 'realtime-transcription', sampleRate: 16000, channels: 1 },
      responseSummary: {},
      stageEvents: [],
      spans: [],
      startedAt,
      completedAt: null
    };
    await this.deps.traceSink?.write(trace);
    let settled: Promise<void> | undefined;
    const settle = () =>
      (settled ??=
        this.deps.traceSink?.write({
          ...trace,
          status: failed ? 'failed' : complete ? 'succeeded' : 'cancelled',
          errorReason: 'audio_cost_unavailable',
          responseSummary: { audioBytes: bytes, audioSeconds: bytes / 32000, costAvailable: false },
          latencyMs: Date.now() - startedAt.getTime(),
          completedAt: new Date()
        }) ?? Promise.resolve());
    try {
      return await guardSpeechStream(
        async () => {
          const client = await (this.deps.dial ?? dialAliyunDashScopeAt)(
            { apiKey: credentials.resolve(binding.provider), model: binding.route.upstreamModelId },
            endpoint.href
          );
          return {
            async sendAudio(pcm) {
              await client.sendAudio(pcm);
              bytes += pcm.byteLength;
            },
            finish: () => client.finish(),
            async *events() {
              for await (const event of client.events()) {
                if (event.kind === 'ended') complete = true;
                if (event.kind === 'error') failed = true;
                yield event;
              }
            },
            async close() {
              try {
                await client.close();
              } finally {
                await settle();
              }
            }
          };
        },
        async () => {
          try {
            await validate();
          } catch (error) {
            failed = true;
            throw error;
          }
        }
      );
    } catch (error) {
      failed = true;
      await settle();
      throw error;
    }
  }
}
