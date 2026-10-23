import { assetLocalization, localizedText } from '@keeco/contracts';
import type { AgentSpec } from '@keeco/shared/agent-lifecycle';
import type {
  SandboxPackageEnvironmentVariable,
  SandboxPackageInjectedFile,
  SandboxPackageManifest
} from '@keeco/shared/api';
import {
  applyOciRuntimePlatformBindings,
  DEFAULT_OCI_RESOURCE_INJECTION
} from './ociStudioConfiguration';

export const OCI_VALUE_KEYS = {
  modelBaseUrl: 'values.model.baseUrl',
  modelApiKey: 'values.model.apiKey',
  modelName: 'values.model.name',
  toolsUrl: 'values.tools.url',
  plugins: 'values.plugins',
  skills: 'values.skills',
  agentPort: 'values.agent.port',
  agentDataDir: 'values.agent.dataDir',
  agentWorkDir: 'values.agent.workDir',
  agentName: 'values.agent.name'
} as const;

export type OciValueKey = (typeof OCI_VALUE_KEYS)[keyof typeof OCI_VALUE_KEYS];

export type OciValueGroup = 'system' | 'agent' | 'plugin';

export interface OciValueDescriptor {
  key: OciValueKey;
  group: OciValueGroup;
  label: string;
  sample: string;
  required: boolean;
}

export const SYSTEM_VALUE_DESCRIPTORS: OciValueDescriptor[] = [
  {
    key: OCI_VALUE_KEYS.modelBaseUrl,
    group: 'system',
    label: '模型 BaseURL',
    sample: 'https://model-gateway.tlaios.com/v1',
    required: true
  },
  {
    key: OCI_VALUE_KEYS.modelApiKey,
    group: 'system',
    label: '模型访问凭证',
    sample: '••••••••',
    required: true
  },
  {
    key: OCI_VALUE_KEYS.modelName,
    group: 'system',
    label: '默认模型名',
    sample: 'default-model',
    required: false
  }
];

export interface OciClickableScalar {
  start: number;
  end: number;
  path: string;
  value: string;
  quoted: boolean;
  assignedKey?: OciValueKey;
}

export type OciInjectedFileSource = 'paste' | 'upload' | 'image';

export interface OciInjectedFileDraft {
  path: string;
  content: string;
  source: OciInjectedFileSource;
}

const CLOSED_VALUE_PATH =
  '(?:model\\.baseUrl|model\\.apiKey|model\\.name|tools\\.url|plugins|skills|agent\\.[A-Za-z][A-Za-z0-9]*)';
const PLACEHOLDER_RE = new RegExp(`\\{\\{\\s*\\.Values\\.(${CLOSED_VALUE_PATH})\\s*\\}\\}`, 'g');
const ANY_VALUE_PLACEHOLDER_RE = /\{\{\s*\.Values\.([A-Za-z_][A-Za-z0-9._-]*)\s*\}\}/g;
const CLOSED_VALUE_KEYS = new Set<string>(Object.values(OCI_VALUE_KEYS));
const MAX_INJECTED_FILE_BYTES = 256 * 1024;
const TOOLS_URL_SAMPLE = 'https://plugin-gateway.tlaios.com/mcp';

export function valuePath(key: string) {
  return key.replace(/^values\./, '');
}

export function displayPlaceholder(tokenOrKey: string) {
  const trimmed = tokenOrKey.trim();
  const token = trimmed.match(/^\{\{\s*\.Values\.(.+?)\s*\}\}$/);
  return valuePath(token ? `values.${token[1]}` : trimmed);
}

export function placeholderFor(key: OciValueKey | string) {
  return `{{ .Values.${valuePath(key)} }}`;
}

function toValueKey(path: string) {
  return path.startsWith('values.') ? path : `values.${path}`;
}

export function listPlaceholderKeys(content: string): string[] {
  return collectPlaceholderKeys(content, PLACEHOLDER_RE);
}

export function invalidPlaceholderKeys(
  content: string,
  additionalKeys: Iterable<string> = []
): string[] {
  const available = new Set([...CLOSED_VALUE_KEYS, ...additionalKeys]);
  return collectPlaceholderKeys(content, ANY_VALUE_PLACEHOLDER_RE).filter(
    (key) => !available.has(key)
  );
}

function collectPlaceholderKeys(content: string, pattern: RegExp): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const match of content.matchAll(new RegExp(pattern.source, 'g'))) {
    const key = toValueKey(match[1]);
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

const AGENT_VALUE_LABELS: Record<string, string> = {
  [OCI_VALUE_KEYS.agentPort]: '服务端口',
  [OCI_VALUE_KEYS.agentDataDir]: '数据目录',
  [OCI_VALUE_KEYS.agentWorkDir]: '工作目录',
  [OCI_VALUE_KEYS.agentName]: '智能体名称'
};

const PLUGIN_VALUE_LABELS: Record<string, string> = {
  [OCI_VALUE_KEYS.plugins]: '插件',
  [OCI_VALUE_KEYS.skills]: '技能'
};

export interface OciPluginCatalogItem {
  id: string;
  name: string;
  pluginKey?: string;
}

export function previewValueSamples(
  spec: AgentSpec | undefined,
  manifest: SandboxPackageManifest,
  catalogs?: { plugins?: OciPluginCatalogItem[]; skills?: OciPluginCatalogItem[] }
): Record<string, string> {
  const samples: Record<string, string> = {
    [OCI_VALUE_KEYS.modelBaseUrl]: SYSTEM_VALUE_DESCRIPTORS[0].sample,
    [OCI_VALUE_KEYS.modelApiKey]: '********',
    [OCI_VALUE_KEYS.modelName]: SYSTEM_VALUE_DESCRIPTORS[2].sample,
    [OCI_VALUE_KEYS.toolsUrl]: TOOLS_URL_SAMPLE,
    [OCI_VALUE_KEYS.plugins]: pluginPreviewValue(spec, 'plugin', catalogs?.plugins),
    [OCI_VALUE_KEYS.skills]: pluginPreviewValue(spec, 'skill', catalogs?.skills),
    ...agentValueBindings(spec, manifest)
  };
  for (const item of manifest.spec.process.environment ?? []) {
    if (item.source === 'literal' && item.name) {
      samples[`values.env.${item.name}`] = item.value ?? '';
    }
  }
  for (const item of manifest.spec.operatorConfig ?? []) {
    if (item.name) samples[`values.config.${item.name}`] = item.default ?? '';
  }
  return samples;
}

function pluginPreviewValue(
  spec: AgentSpec | undefined,
  kind: 'plugin' | 'skill',
  catalog: OciPluginCatalogItem[] | undefined
): string {
  const ids = selectedPluginIds(spec, kind);
  if (!catalog || catalog.length === 0) return ids.join(',');
  const nameByKey = new Map(catalog.map((item) => [item.pluginKey ?? item.id, item.name]));
  return ids.map((id) => nameByKey.get(id) ?? id).join(',');
}

export function previewInjectedContent(content: string, samples: Record<string, string>): string {
  return content.replace(
    new RegExp(ANY_VALUE_PLACEHOLDER_RE.source, 'g'),
    (match, path: string) => {
      return samples[toValueKey(path)] ?? match;
    }
  );
}

export function unknownPlaceholderIssues(
  content: string,
  additionalKeys: Iterable<string> = []
): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  const additional = [...additionalKeys];
  const availableValueKeys = [...Object.values(OCI_VALUE_KEYS), ...additional]
    .map((key) => placeholderFor(key))
    .join('、');
  content.split('\n').forEach((line, index) => {
    for (const key of invalidPlaceholderKeys(line, additional)) {
      const fingerprint = `${index}:${key}`;
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      issues.push(
        `第 ${index + 1} 行的 ${placeholderFor(key)} 不是可用变量，可用的是 ${availableValueKeys}`
      );
    }
  });
  return issues;
}

export function staleAgentPlaceholderIssues(content: string, available: Set<string>): string[] {
  return listPlaceholderKeys(content)
    .filter((key) => key in AGENT_VALUE_LABELS && !available.has(key))
    .map((key) => `${AGENT_VALUE_LABELS[key]}已在运行定义中移除，这一处引用失效了`);
}

export function stalePluginPlaceholderIssues(
  content: string,
  spec: AgentSpec | undefined
): string[] {
  return listPlaceholderKeys(content)
    .filter(
      (key) =>
        key in PLUGIN_VALUE_LABELS &&
        !selectedPluginValue(spec, key === OCI_VALUE_KEYS.plugins ? 'plugin' : 'skill')
    )
    .map((key) => `配置里用到${PLUGIN_VALUE_LABELS[key]}，但还没有从列表里选择`);
}

export function findClickableScalars(content: string): OciClickableScalar[] {
  const scalars: OciClickableScalar[] = [];
  const lines = splitLines(content);
  const yamlStack: Array<{ indent: number; key: string }> = [];
  let offset = 0;
  for (const line of lines) {
    const json = matchJsonScalar(line);
    if (json) {
      scalars.push(scalarAt(offset + json.valueStart, json.value, json.quoted, json.key));
    } else {
      const yamlKey = matchYamlKey(line);
      if (yamlKey) {
        while (yamlStack.length && yamlStack[yamlStack.length - 1].indent >= yamlKey.indent) {
          yamlStack.pop();
        }
        yamlStack.push({ indent: yamlKey.indent, key: yamlKey.key });
        if (yamlKey.scalar) {
          const path = yamlStack.map((item) => item.key).join('.');
          scalars.push(
            scalarAt(
              offset + yamlKey.scalar.valueStart,
              yamlKey.scalar.value,
              yamlKey.scalar.quoted,
              path
            )
          );
        }
      } else {
        const env = matchDotenvScalar(line);
        if (env) {
          scalars.push(scalarAt(offset + env.valueStart, env.value, env.quoted, env.key));
        }
      }
    }
    offset += line.length;
  }
  return scalars.filter((item) => item.end > item.start);
}

export function assignPlaceholder(
  content: string,
  scalar: OciClickableScalar,
  key: OciValueKey
): string {
  const replacement = placeholderFor(key);
  return content.slice(0, scalar.start) + replacement + content.slice(scalar.end);
}

export function buildAgentValueDescriptors(
  spec: AgentSpec | undefined,
  manifest: SandboxPackageManifest
): OciValueDescriptor[] {
  const primary =
    manifest.spec.services.find((service) => service.primary) ?? manifest.spec.services[0];
  const dataDir = manifest.spec.storage?.find((slot) => slot.class === 'persistent')?.mountPath;
  const workDir = manifest.spec.process.workingDirectory?.trim();
  const name =
    localizedText(spec?.metadata.name).trim() ||
    localizedText(assetLocalization(manifest.metadata).name).trim();
  const descriptors: OciValueDescriptor[] = [];
  if (primary?.containerPort) {
    descriptors.push({
      key: OCI_VALUE_KEYS.agentPort,
      group: 'agent',
      label: '服务端口',
      sample: String(primary.containerPort),
      required: false
    });
  }
  if (dataDir) {
    descriptors.push({
      key: OCI_VALUE_KEYS.agentDataDir,
      group: 'agent',
      label: '数据目录',
      sample: dataDir,
      required: false
    });
  }
  if (workDir) {
    descriptors.push({
      key: OCI_VALUE_KEYS.agentWorkDir,
      group: 'agent',
      label: '工作目录',
      sample: workDir,
      required: false
    });
  }
  if (name) {
    descriptors.push({
      key: OCI_VALUE_KEYS.agentName,
      group: 'agent',
      label: '智能体名称',
      sample: name,
      required: false
    });
  }
  return descriptors;
}

export function agentValueBindings(
  spec: AgentSpec | undefined,
  manifest: SandboxPackageManifest
): Record<string, string> {
  const bindings: Record<string, string> = {};
  for (const descriptor of buildAgentValueDescriptors(spec, manifest)) {
    bindings[descriptor.key] = descriptor.sample;
  }
  return bindings;
}

export function selectedPluginIds(spec: AgentSpec | undefined, kind: 'plugin' | 'skill'): string[] {
  return (spec?.pluginBindings ?? [])
    .filter((binding) => binding.id.startsWith(`${kind}-`))
    .map((binding) => binding.pluginDependencyId.trim())
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right, 'en'));
}

export function selectedPluginValue(spec: AgentSpec | undefined, kind: 'plugin' | 'skill'): string {
  return selectedPluginIds(spec, kind).join(',');
}

export function buildPluginValueDescriptors(spec: AgentSpec | undefined): OciValueDescriptor[] {
  return [
    {
      key: OCI_VALUE_KEYS.plugins,
      group: 'plugin',
      label: '插件',
      sample: selectedPluginValue(spec, 'plugin') || '未选择',
      required: false
    },
    {
      key: OCI_VALUE_KEYS.skills,
      group: 'plugin',
      label: '技能',
      sample: selectedPluginValue(spec, 'skill') || '未选择',
      required: false
    }
  ];
}

export function readInjectedFiles(manifest: SandboxPackageManifest): OciInjectedFileDraft[] {
  return (manifest.spec.injectedFiles ?? []).map((file) => ({
    path: file.path,
    content: file.content,
    source: file.source ?? 'paste'
  }));
}

export function readModelEnvironmentNames(manifest: SandboxPackageManifest) {
  const environment = manifest.spec.process.environment ?? [];
  const nameOf = (binding: string, fallback: string) =>
    environment.find((item) => item.source === 'modelEgress' && item.binding === binding)?.name ??
    fallback;
  return {
    baseUrl: nameOf('baseURL', DEFAULT_OCI_RESOURCE_INJECTION.baseUrlEnvironment),
    apiKey: nameOf('apiKey', DEFAULT_OCI_RESOURCE_INJECTION.apiKeyEnvironment),
    defaultModel: nameOf('defaultModel', DEFAULT_OCI_RESOURCE_INJECTION.defaultModelEnvironment)
  };
}

export function defaultInjectedFilePath(
  manifest: SandboxPackageManifest,
  fileName = 'config.yaml'
): string {
  const mount = writableMountPath(manifest) ?? '/workspace';
  const base = mount.replace(/\/$/, '');
  const name = fileName.replace(/^\/+/, '') || 'config.yaml';
  return `${base}/${name}`;
}

export function applyOciConfigInjection(
  manifest: SandboxPackageManifest,
  input: {
    environmentNames: { baseUrl: string; apiKey: string; defaultModel: string };
    files: OciInjectedFileDraft[];
    includeTools: boolean;
  }
): SandboxPackageManifest {
  const platformBound = applyOciRuntimePlatformBindings(manifest);
  const environment = (platformBound.spec.process.environment ?? []).filter(
    (item) => item.source !== 'modelEgress' && item.binding !== 'plugin-egress'
  );
  environment.push(
    modelEnvironment(input.environmentNames.baseUrl, 'baseURL'),
    modelEnvironment(input.environmentNames.apiKey, 'apiKey'),
    modelEnvironment(input.environmentNames.defaultModel, 'defaultModel')
  );
  if (input.includeTools) {
    environment.push({
      name: DEFAULT_OCI_RESOURCE_INJECTION.pluginEnvironment,
      source: 'systemService',
      binding: 'plugin-egress'
    });
  }
  const injectedFiles: SandboxPackageInjectedFile[] = input.files.map((file) => ({
    path: file.path.trim(),
    content: file.content,
    source: file.source
  }));
  const withFiles = {
    ...platformBound,
    spec: {
      ...platformBound.spec,
      process: { ...platformBound.spec.process, environment },
      modelEgress: {
        ...platformBound.spec.modelEgress,
        protocols: ['openai'],
        bindingProfile: 'standard-env'
      },
      injectedFiles
    }
  };
  return ensureWritableStorageForInjectedFiles(withFiles, injectedFiles);
}

export function ensureWritableStorageForInjectedFiles(
  manifest: SandboxPackageManifest,
  files: Array<{ path: string }>
): SandboxPackageManifest {
  if (!files.length || files.every((file) => writablePath(manifest, file.path))) {
    return manifest;
  }
  if ((manifest.spec.storage ?? []).some((slot) => slot.class === 'persistent')) {
    return manifest;
  }
  const mountPath = writableRootFor(files[0]?.path ?? '/workspace');
  const owner = manifest.spec.security.runAs;
  return {
    ...manifest,
    spec: {
      ...manifest.spec,
      storage: [
        {
          slot: 'workspace',
          class: 'persistent',
          mountPath,
          owner: { uid: owner.uid, gid: owner.gid },
          mode: 448,
          writer: 'workload',
          capacityMB: 1024,
          atomicWriteRequired: true
        }
      ],
      initialization: [
        {
          id: 'workspace-v1',
          kind: 'ensureDirectories',
          targetPaths: [mountPath],
          revision: '1'
        }
      ]
    }
  };
}

export function ociConfigInjectionIssues(
  manifest: SandboxPackageManifest | undefined,
  spec: AgentSpec | undefined
): string[] {
  if (!manifest) return ['运行包配置尚未加载'];
  const issues: string[] = [];
  const names = readModelEnvironmentNames(manifest);
  if (
    !environmentName(names.baseUrl) ||
    !environmentName(names.apiKey) ||
    !environmentName(names.defaultModel)
  ) {
    issues.push('环境变量名不合法');
  }
  if (
    new Set([names.baseUrl, names.apiKey, names.defaultModel].map((name) => name.trim())).size !== 3
  ) {
    issues.push('环境变量名不能重复');
  }
  const referenced = new Set(
    (manifest.spec.injectedFiles ?? []).flatMap((file) => listPlaceholderKeys(file.content))
  );
  const customValueKeys = [
    ...(manifest.spec.process.environment ?? [])
      .filter((item) => item.source === 'literal' && item.name)
      .map((item) => `values.env.${item.name}`),
    ...(manifest.spec.operatorConfig ?? [])
      .filter((item) => item.name)
      .map((item) => `values.config.${item.name}`)
  ];
  const pluginsEnabled = Boolean(spec?.pluginBindings.length);
  if (!pluginsEnabled && referenced.has(OCI_VALUE_KEYS.toolsUrl)) {
    issues.push('配置里用到公司工具入口，但这个插件没有开启');
  }
  const seenPaths = new Set<string>();
  for (const file of manifest.spec.injectedFiles ?? []) {
    if (!file.path.startsWith('/') || file.path === '/') {
      issues.push('配置文件必须使用容器内绝对路径');
    }
    if (seenPaths.has(file.path)) issues.push(`${file.path} 重复了`);
    seenPaths.add(file.path);
    if (new TextEncoder().encode(file.content).length > MAX_INJECTED_FILE_BYTES) {
      issues.push(`${file.path} 超过 256KB`);
    }
    issues.push(...unknownPlaceholderIssues(file.content, customValueKeys));
    const availableAgentKeys = new Set(
      buildAgentValueDescriptors(spec, manifest).map((item) => item.key)
    );
    issues.push(...staleAgentPlaceholderIssues(file.content, availableAgentKeys));
    issues.push(...stalePluginPlaceholderIssues(file.content, spec));
    if (!writablePath(manifest, file.path)) {
      issues.push(`${file.path} 不在可写存储挂载点内，请先在运行定义里设置数据目录`);
    }
  }
  return [...new Set(issues)];
}

function modelEnvironment(name: string, binding: string): SandboxPackageEnvironmentVariable {
  return { name: name.trim(), source: 'modelEgress', binding };
}

function environmentName(value: string) {
  return /^[A-Z_][A-Z0-9_]*$/.test(value.trim());
}

function writableMountPath(manifest: SandboxPackageManifest) {
  return (manifest.spec.storage ?? []).find(
    (slot) => slot.class === 'persistent' && slot.writer === 'workload' && !slot.readOnly
  )?.mountPath;
}

function writablePath(manifest: SandboxPackageManifest, targetPath: string) {
  const mount = writableMountPath(manifest);
  if (!mount) return false;
  const root = mount.replace(/\/$/, '');
  return targetPath === root || targetPath.startsWith(`${root}/`);
}

function writableRootFor(targetPath: string) {
  const path = targetPath.trim();
  if (path === '/workspace' || path.startsWith('/workspace/')) return '/workspace';
  const parent = path.slice(0, path.lastIndexOf('/')) || '/workspace';
  return parent === '/' ? '/workspace' : parent;
}

function splitLines(content: string) {
  const lines: string[] = [];
  let start = 0;
  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === '\n') {
      lines.push(content.slice(start, index + 1));
      start = index + 1;
    }
  }
  if (start <= content.length) lines.push(content.slice(start));
  return lines;
}

function scalarAt(start: number, raw: string, quoted: boolean, path: string): OciClickableScalar {
  const assigned = assignedKeyFrom(raw);
  return { start, end: start + raw.length, path, value: raw, quoted, assignedKey: assigned };
}

function assignedKeyFrom(value: string): OciValueKey | undefined {
  const match = value.match(new RegExp(`^\\{\\{\\s*\\.Values\\.(${CLOSED_VALUE_PATH})\\s*\\}\\}$`));
  const key = match?.[1] ? toValueKey(match[1]) : '';
  return key && CLOSED_VALUE_KEYS.has(key) ? (key as OciValueKey) : undefined;
}

function matchYamlKey(line: string) {
  const match = line.match(/^([ \t]*)([^:#\s][^:]*?):\s*(.*?)(\s*)$/);
  if (!match) return undefined;
  const indent = match[1].length;
  const key = match[2].trim();
  const rest = match[3];
  if (
    !rest ||
    rest.startsWith('#') ||
    rest === '|' ||
    rest === '>' ||
    (rest.startsWith('{') && !rest.startsWith('{{')) ||
    rest.startsWith('[')
  ) {
    return { indent, key, scalar: undefined };
  }
  const quoted = isQuoted(rest);
  const inner = quoted ? rest.slice(1, -1) : rest;
  const valueStart = line.indexOf(rest) + (quoted ? 1 : 0);
  return { indent, key, scalar: { value: inner, quoted, valueStart } };
}

function matchJsonScalar(line: string) {
  const match = line.match(
    /^(\s*)"([^"\\]+)"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false|null)/
  );
  if (!match) return undefined;
  const quoted = match[3].startsWith('"');
  const inner = quoted ? match[3].slice(1, -1) : match[3];
  const valueStart = line.indexOf(match[3]) + (quoted ? 1 : 0);
  return { key: match[2], value: inner, quoted, valueStart };
}

function matchDotenvScalar(line: string) {
  const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*?)(\s*)$/);
  if (!match) return undefined;
  let raw = match[2];
  const quoted = isQuoted(raw);
  if (quoted) raw = raw.slice(1, -1);
  return {
    key: match[1],
    value: raw,
    quoted,
    valueStart: match[1].length + 1 + (quoted ? 1 : 0)
  };
}

function isQuoted(value: string) {
  return (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  );
}
