import {
  createClientIdempotencyKey,
  type AgentAdmissionResult,
  type AgentRelease,
  type AgentRevisionSummary,
  type AgentPluginView,
  type PluginProviderSelection,
  type PluginResolution,
  type ConstructionRun,
  type CreateAgentReleaseRequest,
  type StartAgentConstructionRequest,
  type TenantSkillView,
  type ValidationEvidence
} from '@tlaic/shared/api';
import type { AgentSpec } from '@tlaic/shared/agent-lifecycle';

export type AgentPublishStage = 'saving' | 'preparing' | 'validating' | 'publishing';

export interface AgentPublishProgress {
  stage: AgentPublishStage;
  title: string;
}

export interface AgentPublishFlowClient {
  listRevisions: (agentId: string) => Promise<AgentRevisionSummary[]>;
  startConstruction: (
    agentId: string,
    body: StartAgentConstructionRequest
  ) => Promise<ConstructionRun>;
  getConstruction: (agentId: string, runId: string) => Promise<ConstructionRun>;
  resolveCandidatePlugins: (
    agentId: string,
    candidateId: string,
    selections: PluginProviderSelection[]
  ) => Promise<PluginResolution[]>;
  startValidation: (agentId: string, candidateId: string) => Promise<ValidationEvidence[]>;
  requestAdmission: (agentId: string, candidateId: string) => Promise<AgentAdmissionResult>;
  createRelease: (agentId: string, body: CreateAgentReleaseRequest) => Promise<AgentRelease>;
}

interface ExecuteAgentPublishFlowOptions {
  client: AgentPublishFlowClient;
  agentId: string;
  draftVersion: number;
  digest: string;
  releaseNotes: string;
  channel?: CreateAgentReleaseRequest['channel'];
  rolloutConstraints?: string[];
  source?: StartAgentConstructionRequest['source'];
  pluginProviderSelections?: PluginProviderSelection[];
  idempotencyKey?: () => string;
  wait?: (delayMs: number) => Promise<void>;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  onProgress?: (progress: AgentPublishProgress) => void;
  onConstructionRun?: (run: ConstructionRun) => void;
}

type AgentPublishErrorCode =
  | 'construction_timeout'
  | 'construction_needs_resolution'
  | 'construction_blocked'
  | 'construction_failed'
  | 'candidate_missing'
  | 'plugin_catalog_unavailable'
  | 'plugin_provider_missing'
  | 'admission_denied';

export class AgentPublishFlowError extends Error {
  constructor(
    public readonly code: AgentPublishErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'AgentPublishFlowError';
  }
}

export async function executeAgentPublishFlow({
  client,
  agentId,
  draftVersion,
  releaseNotes,
  channel = 'stable',
  rolloutConstraints = [],
  source = { kind: 'native', version: 'native/v1', native: {} },
  pluginProviderSelections = [],
  idempotencyKey = () => createClientIdempotencyKey('agent-publish'),
  wait = defaultWait,
  pollIntervalMs = 1_500,
  maxPollAttempts = 80,
  onProgress,
  onConstructionRun
}: ExecuteAgentPublishFlowOptions): Promise<AgentRelease> {
  // AgentSpec does not include the current Workflow release or plugin pins.
  // Let the platform snapshot and deduplicate the complete dependency identity
  // on every publish, including when the visible draft did not change.
  onProgress?.({ stage: 'preparing', title: '正在准备当前配置' });
  const started = await client.startConstruction(agentId, {
    expectedDraftVersion: draftVersion,
    idempotencyKey: idempotencyKey(),
    source
  });
  onConstructionRun?.(started);
  const completed = await waitForConstruction({
    client,
    agentId,
    run: started,
    wait,
    pollIntervalMs,
    maxPollAttempts,
    onConstructionRun
  });
  const candidateId = completed.candidateId?.trim();
  if (!candidateId) {
    throw new AgentPublishFlowError('candidate_missing', '平台没有生成可发布版本，请稍后重试。');
  }

  onProgress?.({ stage: 'validating', title: '正在检查发布条件' });
  await client.resolveCandidatePlugins(agentId, candidateId, pluginProviderSelections);
  await client.startValidation(agentId, candidateId);
  const admission = await client.requestAdmission(agentId, candidateId);
  if (admission.decision.outcome !== 'approved' || !admission.revision?.id) {
    throw new AgentPublishFlowError(
      'admission_denied',
      '当前配置未通过发布检查，请根据检查结果调整后重试。'
    );
  }

  onProgress?.({ stage: 'publishing', title: '正在发布正式版本' });
  return client.createRelease(agentId, {
    revisionId: admission.revision.id,
    channel,
    releaseNotes: releaseNotes.trim(),
    rolloutConstraints,
    idempotencyKey: idempotencyKey()
  });
}

export function buildPublishPluginProviderSelections(
  spec: Pick<AgentSpec, 'pluginBindings'>,
  catalogs: {
    plugins: readonly AgentPluginView[];
    skills: readonly TenantSkillView[];
  }
): PluginProviderSelection[] {
  return spec.pluginBindings.map((binding) => {
    if (binding.id.startsWith('plugin-')) {
      const plugin = catalogs.plugins.find(
        (item) =>
          normalizePluginIdentity(item.pluginKey) ===
          normalizePluginIdentity(binding.pluginDependencyId)
      );
      if (!plugin) {
        throw new AgentPublishFlowError(
          'plugin_provider_missing',
          `${binding.pluginDependencyId}还没有可用于发布的插件组件，请重新选择后重试。`
        );
      }
      return {
        bindingId: binding.id,
        package: {
          installationHandle: plugin.installationHandle,
          projectionDigest: plugin.projectionDigest,
          componentKey: plugin.componentKey,
          definitionRevisionDigest: plugin.definitionRevisionDigest
        }
      };
    }
    const project = catalogs.skills.find((item) =>
      [item.key, item.id].some(
        (identity) =>
          normalizePluginIdentity(identity) === normalizePluginIdentity(binding.pluginDependencyId)
      )
    );
    const providerRevisionId = project?.providerRevisionId?.trim();
    if (!providerRevisionId || project?.latestRevisionRevoked) {
      throw new AgentPublishFlowError(
        'plugin_provider_missing',
        `${project?.name || binding.pluginDependencyId}还没有可用于发布的插件版本，请在插件配置中重新选择后重试。`
      );
    }
    return {
      bindingId: binding.id,
      providerRevisionId
    };
  });
}

function normalizePluginIdentity(value?: string) {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function waitForConstruction({
  client,
  agentId,
  run: initialRun,
  wait,
  pollIntervalMs,
  maxPollAttempts,
  onConstructionRun
}: {
  client: AgentPublishFlowClient;
  agentId: string;
  run: ConstructionRun;
  wait: (delayMs: number) => Promise<void>;
  pollIntervalMs: number;
  maxPollAttempts: number;
  onConstructionRun?: (run: ConstructionRun) => void;
}) {
  let run = initialRun;
  for (let attempt = 0; !isConstructionTerminal(run); attempt += 1) {
    if (attempt >= maxPollAttempts) {
      throw new AgentPublishFlowError('construction_timeout', '发布准备时间较长，请稍后重新查看。');
    }
    await wait(pollIntervalMs);
    run = await client.getConstruction(agentId, run.id);
    onConstructionRun?.(run);
  }

  switch (run.status) {
    case 'succeeded':
      return run;
    case 'needs_resolution':
      throw new AgentPublishFlowError(
        'construction_needs_resolution',
        '当前配置还有待确认内容，请处理后重试。'
      );
    case 'blocked':
      throw new AgentPublishFlowError(
        'construction_blocked',
        '当前配置未通过平台安全检查，请根据检查结果调整后重试。'
      );
    case 'cancelled':
    case 'failed_permanent':
      throw new AgentPublishFlowError(
        'construction_failed',
        '发布准备失败，请检查当前配置后重试。'
      );
    default:
      throw new AgentPublishFlowError('construction_failed', '发布准备没有正常完成，请稍后重试。');
  }
}

function isConstructionTerminal(run: ConstructionRun) {
  return ['succeeded', 'needs_resolution', 'blocked', 'cancelled', 'failed_permanent'].includes(
    run.status
  );
}

function defaultWait(delayMs: number) {
  return new Promise<void>((resolve) => globalThis.setTimeout(resolve, delayMs));
}
