import type { SandboxPackageManifest } from '@keeco/shared/api';
import {
  findRuntimeResourceProfile,
  runtimeResourceProfile,
  type RuntimeResourceProfileKey
} from './runtimeRequirementProfiles';

export type RuntimeIsolationProfile = 'standard' | 'strong' | 'compatible';

export interface RuntimeEnvironmentEntry {
  name: string;
  value: string;
}

export interface RuntimeOperatorConfigEntry {
  name: string;
  type: 'string' | 'number' | 'bool';
  required: boolean;
  default?: string;
  sensitive: boolean;
}

export interface RuntimeDefinitionValues {
  process: {
    useImageDefaults: boolean;
    entrypoint: string;
    arguments: string;
    workingDirectory: string;
  };
  environment: RuntimeEnvironmentEntry[];
  operatorConfig: RuntimeOperatorConfigEntry[];
  service: {
    containerPort: number;
    protocol: 'http' | 'tcp';
    webSocket: boolean;
    webSocketPath: string;
    readinessKind: 'http' | 'tcp';
    readinessPath: string;
  };
  storage: {
    persistence: 'none' | 'persistent';
    mountPath: string;
    initialDirectories: string[];
    capacityMB: number;
  };
  resources: {
    profile: RuntimeResourceProfileKey;
    cpuUnits: number;
    memoryMB: number;
    pidsLimit: number;
    ephemeralStorageMB: number;
    shmSizeMB: number;
  };
  isolation: {
    profile: RuntimeIsolationProfile;
  };
  lifecycle: {
    startupGraceSeconds: number;
    stopDeadlineSeconds: number;
    preserveData: boolean;
  };
}

export const runtimeDefinitionSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'process',
    'environment',
    'operatorConfig',
    'service',
    'storage',
    'resources',
    'isolation',
    'lifecycle'
  ],
  properties: {
    process: {
      type: 'object',
      additionalProperties: false,
      required: ['useImageDefaults', 'entrypoint', 'arguments', 'workingDirectory'],
      properties: {
        useImageDefaults: {
          type: 'boolean',
          title: '使用镜像默认启动方式',
          description: '优先使用镜像声明的 Entrypoint 和 Cmd'
        },
        entrypoint: {
          type: 'string',
          title: 'Entrypoint',
          description: '每行一个参数'
        },
        arguments: {
          type: 'string',
          title: '启动参数',
          description: '每行一个参数'
        },
        workingDirectory: {
          type: 'string',
          title: '工作目录',
          pattern: '^$|^/[^\\0]*$'
        }
      }
    },
    environment: {
      type: 'array',
      title: '环境变量',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'value'],
        properties: {
          name: { type: 'string', pattern: '^[A-Z_][A-Z0-9_]*$' },
          value: { type: 'string' }
        }
      }
    },
    operatorConfig: {
      type: 'array',
      title: '安装参数与 Secret',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'type', 'required', 'sensitive'],
        properties: {
          name: { type: 'string', pattern: '^[A-Z_][A-Z0-9_]*$' },
          type: { type: 'string', enum: ['string', 'number', 'bool'] },
          required: { type: 'boolean' },
          default: { type: 'string' },
          sensitive: { type: 'boolean' }
        }
      }
    },
    service: {
      type: 'object',
      additionalProperties: false,
      required: [
        'containerPort',
        'protocol',
        'webSocket',
        'webSocketPath',
        'readinessKind',
        'readinessPath'
      ],
      properties: {
        containerPort: {
          type: 'integer',
          title: '容器端口',
          minimum: 1,
          maximum: 65535
        },
        protocol: { type: 'string', title: '服务协议', enum: ['http', 'tcp'] },
        webSocket: { type: 'boolean', title: '支持 WebSocket' },
        webSocketPath: { type: 'string', title: 'WebSocket 路径', pattern: '^/.*$' },
        readinessKind: {
          type: 'string',
          title: '就绪探测',
          enum: ['http', 'tcp']
        },
        readinessPath: { type: 'string', title: '探测路径', pattern: '^/.*$' }
      }
    },
    storage: {
      type: 'object',
      additionalProperties: false,
      required: ['persistence', 'mountPath', 'initialDirectories', 'capacityMB'],
      properties: {
        persistence: {
          type: 'string',
          title: '数据策略',
          enum: ['none', 'persistent']
        },
        mountPath: { type: 'string', title: '容器目录', pattern: '^/.*$' },
        initialDirectories: {
          type: 'array',
          title: '初始化目录',
          uniqueItems: true,
          items: { type: 'string', pattern: '^/.*$' }
        },
        capacityMB: {
          type: 'integer',
          title: '容量（MB）',
          minimum: 128,
          maximum: 1048576
        }
      }
    },
    resources: {
      type: 'object',
      additionalProperties: false,
      required: ['profile', 'cpuUnits', 'memoryMB', 'pidsLimit', 'ephemeralStorageMB', 'shmSizeMB'],
      properties: {
        profile: {
          type: 'string',
          title: '资源规格',
          enum: ['lightweight', 'standard', 'compute', 'custom']
        },
        cpuUnits: { type: 'integer', title: 'CPU', minimum: 1, maximum: 64 },
        memoryMB: { type: 'integer', title: '内存（MB）', minimum: 128, maximum: 524288 },
        pidsLimit: { type: 'integer', title: '进程数上限', minimum: 16, maximum: 1048576 },
        ephemeralStorageMB: {
          type: 'integer',
          title: '临时存储（MB）',
          minimum: 128,
          maximum: 1048576
        },
        shmSizeMB: { type: 'integer', title: '共享内存（MB）', minimum: 0, maximum: 262144 }
      }
    },
    isolation: {
      type: 'object',
      additionalProperties: false,
      required: ['profile'],
      properties: {
        profile: {
          type: 'string',
          title: '安全模板',
          enum: ['standard', 'strong', 'compatible']
        }
      }
    },
    lifecycle: {
      type: 'object',
      additionalProperties: false,
      required: ['startupGraceSeconds', 'stopDeadlineSeconds', 'preserveData'],
      properties: {
        startupGraceSeconds: {
          type: 'integer',
          title: '最长启动时间（秒）',
          minimum: 1,
          maximum: 3600
        },
        stopDeadlineSeconds: {
          type: 'integer',
          title: '停止等待时间（秒）',
          minimum: 1,
          maximum: 3600
        },
        preserveData: { type: 'boolean', title: '升级、替换和回滚时保留数据' }
      }
    }
  }
};

const splitArguments = (value: string) =>
  value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);

export function runtimeDefinitionFromManifest(
  manifest: SandboxPackageManifest
): RuntimeDefinitionValues {
  const spec = manifest.spec;
  const service = spec.services?.find((item) => item.primary) ?? spec.services?.[0];
  const storage = spec.storage?.find((item) => item.class === 'persistent');
  const initialDirectories = storage
    ? (spec.initialization ?? [])
        .flatMap((action) => action.targetPaths ?? [])
        .filter(
          (target, index, values) =>
            target !== storage.mountPath &&
            target.startsWith(`${storage.mountPath}/`) &&
            values.indexOf(target) === index
        )
    : [];
  const security = spec.security;
  const isolation: RuntimeIsolationProfile =
    security?.bootstrap || (security?.capabilityAdd?.length ?? 0) > 0
      ? 'compatible'
      : security?.userNamespace && security.readOnlyRootFS
        ? 'strong'
        : !security?.noNewPrivileges || security?.runAs?.uid === 0
          ? 'compatible'
          : 'standard';
  return {
    process: {
      useImageDefaults: spec.process?.useImageDefaults ?? true,
      entrypoint: (spec.process?.entrypoint ?? []).join('\n'),
      arguments: (spec.process?.arguments ?? []).join('\n'),
      workingDirectory: spec.process?.workingDirectory ?? ''
    },
    environment: (spec.process?.environment ?? [])
      .filter((item) => item.source === 'literal')
      .map((item) => ({ name: item.name, value: item.value ?? '' })),
    operatorConfig: (spec.operatorConfig ?? []).map((item) => ({
      name: item.name,
      type: item.type,
      required: item.required,
      default: item.default,
      sensitive: item.sensitive
    })),
    service: {
      containerPort: service?.containerPort ?? 8080,
      protocol: service?.protocol ?? 'http',
      webSocket: service?.webSocket ?? false,
      webSocketPath: service?.transport?.path ?? '/ws',
      readinessKind: service?.readiness?.kind === 'http' ? 'http' : 'tcp',
      readinessPath: service?.readiness?.path ?? '/health'
    },
    storage: {
      persistence: storage ? 'persistent' : 'none',
      mountPath: storage?.mountPath ?? '/data',
      initialDirectories,
      capacityMB: storage?.capacityMB ?? 4096
    },
    resources: {
      profile: findRuntimeResourceProfile(
        spec.resources ?? {
          cpuUnits: 1,
          memoryMB: 1024,
          pidsLimit: 256,
          ephemeralStorageMB: 1024
        }
      ),
      cpuUnits: spec.resources?.cpuUnits ?? 1,
      memoryMB: spec.resources?.memoryMB ?? 1024,
      pidsLimit: spec.resources?.pidsLimit ?? 256,
      ephemeralStorageMB: spec.resources?.ephemeralStorageMB ?? 1024,
      shmSizeMB: spec.resources?.shmSizeMB ?? 0
    },
    isolation: { profile: isolation },
    lifecycle: {
      startupGraceSeconds: spec.lifecycle?.startupGraceSeconds ?? 30,
      stopDeadlineSeconds: spec.lifecycle?.stopDeadlineSeconds ?? 30,
      preserveData:
        Boolean(spec.lifecycle?.preserveDataOnRestart) &&
        Boolean(spec.lifecycle?.preserveDataOnReplace) &&
        Boolean(spec.lifecycle?.preserveDataOnRollback)
    }
  };
}

export function applyRuntimeDefinition(
  manifest: SandboxPackageManifest,
  values: RuntimeDefinitionValues
): SandboxPackageManifest {
  const next = structuredClone(manifest);
  const profile = values.isolation.profile;
  const runtimeIdentity =
    profile !== 'compatible' && next.spec.security.runAs.uid === 0
      ? { uid: 10001, gid: 10001 }
      : next.spec.security.runAs;
  const storageOwner =
    runtimeIdentity.uid === 0 ? { uid: 10001, gid: 10001 } : structuredClone(runtimeIdentity);
  next.spec.process = {
    useImageDefaults: values.process.useImageDefaults,
    ...(values.process.useImageDefaults
      ? {}
      : {
          entrypoint: splitArguments(values.process.entrypoint),
          arguments: splitArguments(values.process.arguments)
        }),
    ...(values.process.workingDirectory.trim()
      ? { workingDirectory: values.process.workingDirectory.trim() }
      : {}),
    environment: values.environment.map((item) => ({
      name: item.name.trim().toUpperCase(),
      source: 'literal' as const,
      value: item.value
    }))
  };

  const primaryIndex = Math.max(
    0,
    next.spec.services.findIndex((item) => item.primary)
  );
  const currentService = next.spec.services[primaryIndex] ?? {
    name: 'workspace',
    protocol: 'http' as const,
    containerPort: 8080,
    primary: true,
    required: true,
    webSocket: false
  };
  next.spec.services = [
    {
      ...currentService,
      protocol: values.service.protocol,
      containerPort: values.service.containerPort,
      webSocket: values.service.webSocket,
      readiness:
        values.service.readinessKind === 'http'
          ? { kind: 'http', path: values.service.readinessPath.trim(), timeoutSeconds: 5 }
          : { kind: 'tcp', timeoutSeconds: 2 },
      liveness:
        values.service.readinessKind === 'http'
          ? { kind: 'http', path: values.service.readinessPath.trim(), timeoutSeconds: 5 }
          : { kind: 'tcp', timeoutSeconds: 5 },
      transport: values.service.webSocket
        ? { kind: 'websocket', path: values.service.webSocketPath.trim(), timeoutSeconds: 5 }
        : undefined
    },
    ...next.spec.services.filter((_, index) => index !== primaryIndex)
  ];

  next.spec.operatorConfig = values.operatorConfig.map((item) => ({
    name: item.name.trim().toUpperCase(),
    type: item.type,
    required: item.required,
    ...(item.default?.trim() ? { default: item.default.trim() } : {}),
    sensitive: item.sensitive,
    changeImpact: 'restart'
  }));

  next.spec.storage =
    values.storage.persistence === 'persistent'
      ? [
          {
            slot: 'data',
            class: 'persistent',
            mountPath: values.storage.mountPath.trim(),
            owner: storageOwner,
            mode: 448,
            writer: 'workload',
            capacityMB: values.storage.capacityMB,
            atomicWriteRequired: true
          }
        ]
      : [];

  next.spec.initialization =
    values.storage.persistence === 'persistent'
      ? [
          {
            id: 'data-v1',
            kind: 'ensureDirectories',
            targetPaths: Array.from(
              new Set([
                values.storage.mountPath.trim(),
                ...values.storage.initialDirectories
                  .map((item) => item.trim())
                  .filter((item) => item.startsWith(`${values.storage.mountPath.trim()}/`))
              ])
            ).sort(),
            revision: '1'
          }
        ]
      : [];

  if (values.storage.persistence === 'persistent') {
    next.spec.environments = next.spec.environments.map((environment) => ({
      ...environment,
      filesystemFeatures: Array.from(
        new Set([...(environment.filesystemFeatures ?? []), 'atomic-rename', 'posix-owner-mode'])
      )
    }));
  }

  next.spec.resources = {
    cpuUnits: values.resources.cpuUnits,
    memoryMB: values.resources.memoryMB,
    pidsLimit: values.resources.pidsLimit,
    ephemeralStorageMB: values.resources.ephemeralStorageMB,
    ...(values.resources.shmSizeMB > 0 ? { shmSizeMB: values.resources.shmSizeMB } : {})
  };

  next.spec.security = {
    ...next.spec.security,
    runAs: runtimeIdentity,
    bootstrap: profile === 'compatible' ? { uid: 0, gid: 0 } : undefined,
    dropBeforeWorkload: profile === 'compatible',
    noNewPrivileges: true,
    readOnlyRootFS: profile === 'strong',
    capabilityDrop: ['ALL'],
    capabilityAdd:
      profile === 'compatible' ? ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETUID', 'SETGID'] : [],
    seccompProfile: 'runtime/default',
    userNamespace: profile === 'strong'
  };

  next.spec.lifecycle = {
    ...next.spec.lifecycle,
    startupGraceSeconds: values.lifecycle.startupGraceSeconds,
    stopDeadlineSeconds: values.lifecycle.stopDeadlineSeconds,
    preserveDataOnRestart: values.lifecycle.preserveData,
    preserveDataOnReplace: values.lifecycle.preserveData,
    preserveDataOnRollback: values.lifecycle.preserveData
  };
  return next;
}

export function normalizeResourceProfileChange(
  previous: RuntimeDefinitionValues,
  current: RuntimeDefinitionValues
): RuntimeDefinitionValues {
  if (previous.resources.profile === current.resources.profile) return current;
  if (current.resources.profile === 'custom') return current;
  const profile = runtimeResourceProfile(current.resources.profile);
  if (!profile) return current;
  return {
    ...current,
    resources: {
      profile: current.resources.profile,
      cpuUnits: profile.resources.cpuUnits,
      memoryMB: profile.resources.memoryMB,
      pidsLimit: profile.resources.pidsLimit,
      ephemeralStorageMB: profile.resources.ephemeralStorageMB,
      shmSizeMB: profile.resources.shmSizeMB ?? 0
    }
  };
}
