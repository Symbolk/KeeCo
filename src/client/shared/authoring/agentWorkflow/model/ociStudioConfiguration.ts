import type {
  SandboxPackageConfigProjectionTarget,
  SandboxPackageManifest,
  AgentPluginView,
  TenantSkillView
} from '@tlaic/shared/api';
import type { AgentSpec, DependencyRequirement } from '@tlaic/shared/agent-lifecycle';

export type OciDeploymentTarget = 'docker' | 'kubernetes';
export type OciSandboxProvider = 'docker' | 'opensandbox';

export interface OciDeploymentConfiguration {
  deploymentTarget: OciDeploymentTarget;
  sandboxProvider: OciSandboxProvider;
}

export interface OciModelPin {
  modelCatalogId: string;
  revisionDigest: string;
}

export interface OciModelPickerOption {
  value: string;
  label: string;
  providerName?: string;
  modelId?: string;
}

export interface OciResourceInjectionConfiguration {
  modelPlacement: 'environment' | 'config-file';
  baseUrlEnvironment: string;
  apiKeyEnvironment: string;
  defaultModelEnvironment: string;
  modelConfigPath: string;
  modelBaseUrlPointer: string;
  modelApiKeyPointer: string;
  modelDefaultPointer: string;
  pluginPlacement: 'environment' | 'config-file';
  pluginEnvironment: string;
  pluginConfigPath: string;
  pluginPointer: string;
}

const MODEL_PROJECTION_SOURCES = new Set([
  'exchange.modelsProvider',
  'exchange.gatewayBaseUrl',
  'exchange.modelGatewayToken',
  'exchange.defaultModel',
  'exchange.providerDefaultModel'
]);
const PLUGIN_PROJECTION_SOURCE = 'systemService.pluginEgressURL';
const PLUGIN_PROJECTION_SOURCES = new Set([PLUGIN_PROJECTION_SOURCE, 'exchange.plugins']);
const OCI_PLATFORM_ENVIRONMENT = [
  { name: 'TLAIC_CREDENTIAL_REF', source: 'managedProjection', binding: 'runtime-credential' },
  {
    name: 'TLAIC_RUNTIME_GENERATION',
    source: 'managedProjection',
    binding: 'runtime-generation'
  },
  {
    name: 'TLAIC_RUNTIME_SPEC_HASH',
    source: 'managedProjection',
    binding: 'runtime-spec-hash'
  },
  {
    name: 'TLAIC_CREDENTIAL_EXCHANGE_URL',
    source: 'systemService',
    binding: 'credential-exchange'
  },
  {
    name: 'TLAIC_CREDENTIAL_CONFIRM_URL',
    source: 'systemService',
    binding: 'credential-confirm'
  },
  { name: 'TLAIC_MODEL_EGRESS', source: 'systemService', binding: 'model-egress' }
] as const;
const OCI_PLATFORM_BINDINGS = new Set(OCI_PLATFORM_ENVIRONMENT.map(({ binding }) => binding));

export const DEFAULT_OCI_RESOURCE_INJECTION: OciResourceInjectionConfiguration = {
  modelPlacement: 'environment',
  baseUrlEnvironment: 'OPENAI_BASE_URL',
  apiKeyEnvironment: 'OPENAI_API_KEY',
  defaultModelEnvironment: 'OPENAI_MODEL',
  modelConfigPath: '',
  modelBaseUrlPointer: '/models/providers/tlaic/baseUrl',
  modelApiKeyPointer: '/models/providers/tlaic/apiKey',
  modelDefaultPointer: '/agents/defaults/model',
  pluginPlacement: 'environment',
  pluginEnvironment: 'TLAIC_PLUGIN_EGRESS',
  pluginConfigPath: '',
  pluginPointer: '/mcpServers'
};

export function readOciResourceInjectionConfiguration(
  manifest?: SandboxPackageManifest
): OciResourceInjectionConfiguration {
  if (!manifest) return { ...DEFAULT_OCI_RESOURCE_INJECTION };
  const environment = manifest.spec.process.environment ?? [];
  const modelProjection = manifest.spec.configProjection?.find((target) =>
    target.mappings.some(({ source }) => MODEL_PROJECTION_SOURCES.has(source))
  );
  const pluginProjection = manifest.spec.configProjection?.find((target) =>
    target.mappings.some(({ source }) => PLUGIN_PROJECTION_SOURCES.has(source))
  );
  const environmentName = (binding: string, fallback: string) =>
    environment.find((item) => item.source === 'modelEgress' && item.binding === binding)?.name ??
    fallback;
  return {
    modelPlacement: modelProjection ? 'config-file' : 'environment',
    baseUrlEnvironment: environmentName(
      'baseURL',
      DEFAULT_OCI_RESOURCE_INJECTION.baseUrlEnvironment
    ),
    apiKeyEnvironment: environmentName('apiKey', DEFAULT_OCI_RESOURCE_INJECTION.apiKeyEnvironment),
    defaultModelEnvironment: environmentName(
      'defaultModel',
      DEFAULT_OCI_RESOURCE_INJECTION.defaultModelEnvironment
    ),
    modelConfigPath: modelProjection?.targetPath ?? '',
    modelBaseUrlPointer:
      modelProjection?.mappings.find(({ source }) => source === 'exchange.gatewayBaseUrl')
        ?.pointer ?? DEFAULT_OCI_RESOURCE_INJECTION.modelBaseUrlPointer,
    modelApiKeyPointer:
      modelProjection?.mappings.find(({ source }) => source === 'exchange.modelGatewayToken')
        ?.pointer ?? DEFAULT_OCI_RESOURCE_INJECTION.modelApiKeyPointer,
    modelDefaultPointer:
      modelProjection?.mappings.find(
        ({ source }) =>
          source === 'exchange.defaultModel' || source === 'exchange.providerDefaultModel'
      )?.pointer ?? DEFAULT_OCI_RESOURCE_INJECTION.modelDefaultPointer,
    pluginPlacement: pluginProjection ? 'config-file' : 'environment',
    pluginEnvironment:
      environment.find(({ binding }) => binding === 'plugin-egress')?.name ??
      DEFAULT_OCI_RESOURCE_INJECTION.pluginEnvironment,
    pluginConfigPath: pluginProjection?.targetPath ?? '',
    pluginPointer:
      pluginProjection?.mappings.find(({ source }) => source === PLUGIN_PROJECTION_SOURCE)
        ?.pointer ?? DEFAULT_OCI_RESOURCE_INJECTION.pluginPointer
  };
}

export function applyOciResourceInjectionConfiguration(
  manifest: SandboxPackageManifest,
  configuration: OciResourceInjectionConfiguration
): SandboxPackageManifest {
  const issues = ociResourceInjectionFieldIssues(configuration);
  if (issues.length) throw new Error(issues.join('；'));
  const platformBoundManifest = applyOciRuntimePlatformBindings(manifest);
  const environment = (platformBoundManifest.spec.process.environment ?? []).filter(
    ({ source, binding }) => source !== 'modelEgress' && binding !== 'plugin-egress'
  );
  const projections = stripOciInjectionMappings(platformBoundManifest.spec.configProjection ?? []);
  if (configuration.modelPlacement === 'environment') {
    environment.push(
      modelEnvironment(configuration.baseUrlEnvironment, 'baseURL'),
      modelEnvironment(configuration.apiKeyEnvironment, 'apiKey'),
      modelEnvironment(configuration.defaultModelEnvironment, 'defaultModel')
    );
  } else {
    upsertProjection(projections, configuration.modelConfigPath, [
      {
        source: 'exchange.gatewayBaseUrl',
        pointer: configuration.modelBaseUrlPointer,
        merge: 'replace'
      },
      {
        source: 'exchange.modelGatewayToken',
        pointer: configuration.modelApiKeyPointer,
        merge: 'replace'
      },
      {
        source: 'exchange.defaultModel',
        pointer: configuration.modelDefaultPointer,
        merge: 'replace'
      }
    ]);
  }
  if (configuration.pluginPlacement === 'environment') {
    environment.push({
      name: configuration.pluginEnvironment.trim(),
      source: 'systemService',
      binding: 'plugin-egress'
    });
  } else {
    upsertProjection(projections, configuration.pluginConfigPath, [
      {
        source: PLUGIN_PROJECTION_SOURCE,
        pointer: configuration.pluginPointer,
        merge: 'replace'
      }
    ]);
  }

  return {
    ...platformBoundManifest,
    spec: {
      ...platformBoundManifest.spec,
      process: { ...platformBoundManifest.spec.process, environment },
      modelEgress: {
        ...platformBoundManifest.spec.modelEgress,
        protocols: ['openai'],
        bindingProfile: 'standard-env'
      },
      configProjection: projections
    }
  };
}

/** Adds platform-owned runtime bindings without rewriting image-declared data slots. */
export function applyOciRuntimePlatformBindings(
  manifest: SandboxPackageManifest
): SandboxPackageManifest {
  const environment = (manifest.spec.process.environment ?? []).filter(
    ({ binding }) =>
      !OCI_PLATFORM_BINDINGS.has(binding as (typeof OCI_PLATFORM_ENVIRONMENT)[number]['binding'])
  );
  environment.push(...OCI_PLATFORM_ENVIRONMENT);
  return {
    ...manifest,
    spec: {
      ...manifest.spec,
      process: { ...manifest.spec.process, environment },
      modelEgress: {
        ...manifest.spec.modelEgress,
        protocols: ['openai'],
        bindingProfile: 'standard-env'
      }
    }
  };
}

export function ociRuntimeInjectionIssues(
  manifest: SandboxPackageManifest | undefined,
  requiresPlugins: boolean
): string[] {
  if (!manifest) return ['运行包配置尚未加载'];
  const configuration = readOciResourceInjectionConfiguration(manifest);
  const issues = ociResourceInjectionFieldIssues(configuration);
  const environment = manifest.spec.process.environment ?? [];
  const projections = manifest.spec.configProjection ?? [];
  const hasPluginEnvironment = environment.some(({ binding }) => binding === 'plugin-egress');
  const hasPluginProjection = projections.some(({ mappings }) =>
    mappings.some(({ source }) => PLUGIN_PROJECTION_SOURCES.has(source))
  );
  const modelSlots = new Set(
    environment.filter(({ source }) => source === 'modelEgress').map(({ binding }) => binding)
  );
  const hasModelProjection = projections.some(
    ({ mappings }) =>
      (mappings.some(({ source }) => source === 'exchange.modelsProvider') ||
        (mappings.some(({ source }) => source === 'exchange.gatewayBaseUrl') &&
          mappings.some(({ source }) => source === 'exchange.modelGatewayToken'))) &&
      mappings.some(({ source }) => source === 'exchange.defaultModel')
  );
  if (
    !manifest.spec.modelEgress?.protocols?.includes('openai') ||
    manifest.spec.modelEgress.bindingProfile !== 'standard-env'
  ) {
    issues.push('模型出口尚未声明 OpenAI standard-env 运行时契约');
  }
  if (
    !hasModelProjection &&
    !['baseURL', 'apiKey', 'defaultModel'].every((slot) => modelSlots.has(slot))
  ) {
    issues.push('模型运行数据槽位配置不完整');
  }
  for (const targetPath of [
    configuration.modelPlacement === 'config-file' ? configuration.modelConfigPath : '',
    requiresPlugins && configuration.pluginPlacement === 'config-file'
      ? configuration.pluginConfigPath
      : ''
  ].filter(Boolean)) {
    if (!writableProjectionPath(manifest, targetPath)) {
      issues.push(`${targetPath} 不在可写存储挂载点内`);
    }
  }
  if (requiresPlugins && !hasPluginEnvironment && !hasPluginProjection) {
    issues.push('插件、技能与工具没有进入镜像的 MCP 环境变量或配置文件入口');
  }
  return [...new Set(issues)];
}

function ociResourceInjectionFieldIssues(
  configuration: OciResourceInjectionConfiguration
): string[] {
  const issues: string[] = [];
  const targetNames: string[] = [];
  if (configuration.modelPlacement === 'environment') {
    const names = [
      configuration.baseUrlEnvironment,
      configuration.apiKeyEnvironment,
      configuration.defaultModelEnvironment
    ];
    if (names.some((name) => !environmentName(name))) issues.push('模型环境变量名不合法');
    if (new Set(names.map((name) => name.trim())).size !== names.length) {
      issues.push('模型环境变量名不能重复');
    }
    targetNames.push(...names);
  } else {
    if (!absolutePath(configuration.modelConfigPath)) issues.push('模型配置文件必须使用绝对路径');
    if (!jsonPointer(configuration.modelBaseUrlPointer)) issues.push('BaseURL 位置不合法');
    if (!jsonPointer(configuration.modelApiKeyPointer)) issues.push('API Key 位置不合法');
    if (!jsonPointer(configuration.modelDefaultPointer)) issues.push('默认模型位置不合法');
  }
  if (configuration.pluginPlacement === 'environment') {
    if (!environmentName(configuration.pluginEnvironment)) issues.push('MCP 环境变量名不合法');
    targetNames.push(configuration.pluginEnvironment);
  } else {
    if (!absolutePath(configuration.pluginConfigPath)) issues.push('MCP 配置文件必须使用绝对路径');
    if (!jsonPointer(configuration.pluginPointer)) issues.push('MCP 服务位置不合法');
  }
  const reservedNames = new Set<string>(OCI_PLATFORM_ENVIRONMENT.map(({ name }) => name));
  if (targetNames.some((name) => reservedNames.has(name.trim()))) {
    issues.push('镜像数据槽位不能占用平台内部环境变量');
  }
  if (new Set(targetNames.map((name) => name.trim())).size !== targetNames.length) {
    issues.push('镜像数据槽位名称不能重复');
  }
  return issues;
}

function stripOciInjectionMappings(
  targets: readonly SandboxPackageConfigProjectionTarget[]
): SandboxPackageConfigProjectionTarget[] {
  return targets.flatMap((target) => {
    const mappings = target.mappings.filter(
      ({ source }) => !MODEL_PROJECTION_SOURCES.has(source) && source !== PLUGIN_PROJECTION_SOURCE
    );
    return mappings.length ? [{ ...target, mappings }] : [];
  });
}

function upsertProjection(
  targets: SandboxPackageConfigProjectionTarget[],
  targetPath: string,
  mappings: SandboxPackageConfigProjectionTarget['mappings']
) {
  const target = targets.find((item) => item.targetPath === targetPath);
  if (!target) {
    targets.push({ targetPath, format: 'json', strategy: 'merge', mappings });
    return;
  }
  const occupied = new Set(target.mappings.map(({ pointer }) => pointer));
  if (mappings.some(({ pointer }) => occupied.has(pointer))) {
    throw new Error(`${targetPath} 中存在重复写入位置`);
  }
  target.mappings = [...target.mappings, ...mappings];
}

function modelEnvironment(name: string, binding: string) {
  return { name: name.trim(), source: 'modelEgress' as const, binding };
}

function environmentName(value: string) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value.trim());
}

function absolutePath(value: string) {
  return value.trim().startsWith('/');
}

function jsonPointer(value: string) {
  return value.trim().startsWith('/');
}

function writableProjectionPath(manifest: SandboxPackageManifest, targetPath: string) {
  return (manifest.spec.storage ?? []).some(
    (slot) =>
      slot.class === 'persistent' &&
      slot.writer === 'workload' &&
      !slot.readOnly &&
      (targetPath === slot.mountPath ||
        targetPath.startsWith(`${slot.mountPath.replace(/\/$/, '')}/`))
  );
}

export function readOciDeploymentConfiguration(
  spec?: AgentSpec
): Partial<OciDeploymentConfiguration> {
  return {
    deploymentTarget: spec?.executionRequirements.deploymentTarget,
    sandboxProvider: spec?.executionRequirements.sandboxProvider
  };
}

export function applyOciDeploymentConfiguration(
  spec: AgentSpec,
  configuration: OciDeploymentConfiguration
): AgentSpec {
  return {
    ...spec,
    executionRequirements: {
      ...spec.executionRequirements,
      sandbox: true,
      deploymentTarget: configuration.deploymentTarget,
      sandboxProvider: configuration.sandboxProvider
    }
  };
}

export function readOciModelDependency(spec?: AgentSpec) {
  return spec?.dependencyRequirements.find(({ kind }) => kind === 'model');
}

export function buildOciModelPickerOptions(
  models: ReadonlyArray<{
    modelCatalogId?: string;
    displayName?: string;
    modelId?: string;
    providerName?: string;
  }>,
  selectedId?: string
): OciModelPickerOption[] {
  const options: OciModelPickerOption[] = [];
  const seen = new Set<string>();
  for (const model of models) {
    const value = model.modelCatalogId?.trim().toLowerCase();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({
      value,
      label: model.displayName?.trim() || model.modelId?.trim() || '未命名模型',
      providerName: model.providerName?.trim() || undefined,
      modelId: model.modelId?.trim() || undefined
    });
  }
  const selected = selectedId?.trim().toLowerCase();
  if (selected && !seen.has(selected)) {
    options.unshift({ value: selected, label: '已固定模型' });
  }
  return options;
}

export function applyOciModelPin(spec: AgentSpec, pin: OciModelPin): AgentSpec {
  const id = pin.modelCatalogId.trim().toLowerCase();
  const revisionDigest = pin.revisionDigest.trim();
  if (!id || !revisionDigest) throw new Error('模型版本信息不完整');
  return {
    ...spec,
    dependencyRequirements: [
      ...spec.dependencyRequirements.filter(({ kind }) => kind !== 'model'),
      { id, kind: 'model', revisionDigest }
    ]
  };
}

export function materializeOciResourceDependencies(
  spec: AgentSpec,
  catalogs: {
    plugins: readonly AgentPluginView[];
    skills: readonly TenantSkillView[];
  }
): AgentSpec {
  const directDependencies = new Map<string, DependencyRequirement>();
  for (const dependency of spec.dependencyRequirements) {
    if (dependency.kind === 'skill') {
      directDependencies.set(`skill\u0000${dependency.id}`, dependency);
    }
  }
  const resolvedProjectIDs = new Map<string, string>();
  for (const binding of spec.pluginBindings) {
    const kind = binding.id.startsWith('skill-')
      ? 'skill'
      : binding.id.startsWith('plugin-')
        ? 'plugin'
        : undefined;
    if (!kind) continue;
    const plugin =
      kind === 'plugin'
        ? catalogs.plugins.find(
            (item) =>
              normalizeIdentity(item.pluginKey) === normalizeIdentity(binding.pluginDependencyId)
          )
        : undefined;
    const skill =
      kind === 'skill'
        ? catalogs.skills.find((item) =>
            [item.key, item.id].some(
              (identity) =>
                normalizeIdentity(identity) === normalizeIdentity(binding.pluginDependencyId)
            )
          )
        : undefined;
    const projectId = plugin?.installationHandle ?? skill?.id;
    const projectName = plugin?.displayName ?? skill?.name;
    const revisionDigest =
      plugin?.projectionDigest.trim() ?? skill?.latestPublicationDigest?.trim();
    if (!projectId || !revisionDigest || skill?.latestRevisionRevoked) continue;
    if (
      spec.dependencyRequirements.some(
        (dependency) => dependency.kind === 'plugin' && dependency.id === projectId
      )
    ) {
      throw new Error(`${projectName} 的项目标识与插件标识冲突`);
    }
    const identity = `${kind}\u0000${projectId}`;
    const existing = directDependencies.get(identity);
    if (existing && existing.revisionDigest !== revisionDigest) {
      throw new Error(`${projectName} 的精确版本存在冲突`);
    }
    directDependencies.set(identity, {
      id: projectId,
      kind,
      revisionDigest
    });
    resolvedProjectIDs.set(binding.id, projectId);
  }
  return {
    ...spec,
    pluginBindings: spec.pluginBindings.map((binding) => ({
      ...binding,
      pluginDependencyId: resolvedProjectIDs.get(binding.id) ?? binding.pluginDependencyId
    })),
    dependencyRequirements: [
      ...spec.dependencyRequirements.filter(({ kind }) => kind !== 'plugin' && kind !== 'skill'),
      ...directDependencies.values()
    ]
  };
}

export function ociConfigurationIssues(spec?: AgentSpec): string[] {
  if (!spec) return ['智能体配置尚未加载'];
  const issues: string[] = [];
  const { deploymentTarget, sandboxProvider } = readOciDeploymentConfiguration(spec);
  if (!deploymentTarget) issues.push('请选择部署环境');
  if (!sandboxProvider) issues.push('请选择沙箱环境');
  if (!readOciModelDependency(spec)) issues.push('请选择并固定模型版本');
  for (const binding of spec.pluginBindings) {
    const directKind = binding.id.startsWith('plugin-')
      ? 'plugin'
      : binding.id.startsWith('skill-')
        ? 'skill'
        : undefined;
    const plugin = spec.dependencyRequirements.find(
      ({ id, kind }) => id === binding.pluginDependencyId && (!directKind || kind === directKind)
    );
    if (!plugin) {
      issues.push(`工具绑定 ${binding.id} 缺少精确${directKind === 'skill' ? '技能' : '插件'}版本`);
    }
    if (!binding.operations.length) issues.push(`工具绑定 ${binding.id} 尚未选择操作`);
    if (directKind && !spec.dependencyRequirements.some(({ kind }) => kind === directKind)) {
      issues.push(`${binding.id} 缺少${directKind === 'plugin' ? '插件' : '技能'}精确版本`);
    }
  }
  return [...new Set(issues)];
}

function normalizeIdentity(value?: string) {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
