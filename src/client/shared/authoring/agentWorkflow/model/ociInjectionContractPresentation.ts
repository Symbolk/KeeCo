import type {
  SandboxPackageConfigProjectionMapping,
  SandboxPackageManifest
} from '@keeco/shared/api';

export interface OciInjectionMappingPresentation {
  source: string;
  label: string;
  target: string;
  assembly: string;
}

export interface OciInjectionReceiverPresentation {
  id: string;
  kind: 'config-file' | 'environment';
  label: string;
  location: string;
  contentTypes: string[];
  mappings: OciInjectionMappingPresentation[];
  preview: Record<string, unknown>;
}

const SOURCE_PRESENTATION: Record<
  string,
  { label: string; target: string; assembly: string; sample: unknown }
> = {
  'exchange.modelsProvider': {
    label: '模型供应商',
    target: 'Provider 对象',
    assembly: '运行时组装',
    sample: {
      baseUrl: 'https://model-gateway.tlaios.com/v1',
      apiKey: '********',
      api: 'openai-completions',
      models: [{ id: 'default-model', name: '默认模型' }]
    }
  },
  'exchange.gatewayBaseUrl': {
    label: '模型服务地址',
    target: 'BaseURL',
    assembly: '运行时填充',
    sample: 'https://model-gateway.tlaios.com/v1'
  },
  'exchange.modelGatewayToken': {
    label: '模型访问凭证',
    target: 'API Key',
    assembly: '运行时填充',
    sample: '********'
  },
  'exchange.defaultModel': {
    label: '默认模型',
    target: '模型标识',
    assembly: '运行时填充',
    sample: 'default-model'
  },
  'exchange.providerDefaultModel': {
    label: '供应商限定默认模型',
    target: 'Provider/模型标识',
    assembly: '运行时填充',
    sample: 'tlaic/default-model'
  },
  'exchange.plugins': {
    label: '插件、技能与工具',
    target: 'MCP 服务表',
    assembly: '按名称合并',
    sample: {
      tlaic_plugins: {
        type: 'http',
        url: 'https://plugin-gateway.tlaios.com/mcp'
      }
    }
  },
  'systemService.pluginEgressURL': {
    label: '插件网关地址',
    target: 'MCP 地址',
    assembly: '运行时填充',
    sample: 'https://plugin-gateway.tlaios.com/mcp'
  },
  'exchange.runtimeControlToken': {
    label: '运行控制凭证',
    target: 'Token',
    assembly: '运行时填充',
    sample: '********'
  },
  'literal.managedMode': {
    label: '平台托管模式',
    target: '布尔值',
    assembly: '固定值',
    sample: true
  },
  'literal.emptyObject': {
    label: '清空对象',
    target: '空对象',
    assembly: '固定值',
    sample: {}
  }
};

const ENVIRONMENT_BINDING_PRESENTATION: Record<
  string,
  { label: string; target: string; sample: unknown }
> = {
  baseURL: {
    label: '模型服务地址',
    target: 'BaseURL',
    sample: 'https://model-gateway.tlaios.com/v1'
  },
  apiKey: { label: '模型访问凭证', target: 'API Key', sample: '********' },
  defaultModel: { label: '默认模型', target: '模型标识', sample: 'default-model' },
  'plugin-egress': {
    label: '插件、技能与工具',
    target: 'MCP 地址',
    sample: 'https://plugin-gateway.tlaios.com/mcp'
  }
};

function fileLabel(targetPath: string) {
  const filename = targetPath.split('/').filter(Boolean).at(-1) ?? '配置文件';
  if (/mcp/i.test(filename)) return 'MCP 服务配置';
  if (/tool/i.test(filename)) return '工具配置';
  if (/setting|config/i.test(filename)) return '智能体主配置';
  return filename;
}

function sourcePresentation(source: string) {
  return (
    SOURCE_PRESENTATION[source] ?? {
      label: source,
      target: '声明位置',
      assembly: '按契约写入',
      sample: '<runtime-value>'
    }
  );
}

function pointerSegments(pointer: string) {
  return pointer
    .split('/')
    .slice(1)
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function writePointer(target: Record<string, unknown>, pointer: string, value: unknown) {
  const segments = pointerSegments(pointer);
  if (!segments.length) return;
  let cursor = target;
  for (const segment of segments.slice(0, -1)) {
    const current = cursor[segment];
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      cursor[segment] = {};
    }
    cursor = cursor[segment] as Record<string, unknown>;
  }
  const leaf = segments.at(-1);
  if (leaf) cursor[leaf] = value;
}

function configFileReceiver(
  targetPath: string,
  mappings: SandboxPackageConfigProjectionMapping[]
): OciInjectionReceiverPresentation {
  const preview: Record<string, unknown> = {};
  const presentedMappings = mappings.map((mapping) => {
    const presentation = sourcePresentation(mapping.source);
    writePointer(preview, mapping.pointer, presentation.sample);
    return {
      source: mapping.source,
      label: presentation.label,
      target: mapping.pointer,
      assembly: mapping.merge === 'append-by-key' ? '按名称合并' : presentation.assembly
    };
  });
  return {
    id: `file:${targetPath}`,
    kind: 'config-file',
    label: fileLabel(targetPath),
    location: targetPath,
    contentTypes: [],
    mappings: presentedMappings,
    preview
  };
}

export function buildOciInjectionReceivers(
  manifest: SandboxPackageManifest
): OciInjectionReceiverPresentation[] {
  const receivers = (manifest.spec.configProjection ?? []).map((target) => ({
    ...configFileReceiver(target.targetPath, target.mappings),
    label: target.name?.trim() || fileLabel(target.targetPath),
    contentTypes: target.contentTypes ?? []
  }));
  const environment = (manifest.spec.process.environment ?? []).filter(
    ({ source, binding }) =>
      source === 'modelEgress' || (source === 'systemService' && binding === 'plugin-egress')
  );
  if (environment.length) {
    const preview: Record<string, unknown> = {};
    const mappings = environment.map((variable) => {
      const presentation = ENVIRONMENT_BINDING_PRESENTATION[variable.binding ?? ''] ?? {
        label: variable.binding || variable.name,
        target: '环境变量',
        sample: '<runtime-value>'
      };
      preview[variable.name] = presentation.sample;
      return {
        source: `${variable.source}.${variable.binding ?? variable.name}`,
        label: presentation.label,
        target: variable.name,
        assembly: '运行时填充'
      };
    });
    receivers.push({
      id: 'environment',
      kind: 'environment',
      label: '环境变量',
      location: '容器进程环境',
      contentTypes: ['environment'],
      mappings,
      preview
    });
  }
  return receivers;
}
