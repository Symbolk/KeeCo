import type { SandboxPackageResourceRequirements } from '@tlaic/shared/api';

export type RuntimeResourceProfileKey = 'lightweight' | 'standard' | 'compute' | 'custom';

export interface RuntimeResourceProfile {
  key: Exclude<RuntimeResourceProfileKey, 'custom'>;
  label: string;
  description: string;
  resources: SandboxPackageResourceRequirements;
}

export const RUNTIME_RESOURCE_PROFILES: RuntimeResourceProfile[] = [
  {
    key: 'lightweight',
    label: '轻量型',
    description: '低频工具和简单 API',
    resources: {
      cpuUnits: 1,
      memoryMB: 1024,
      pidsLimit: 256,
      ephemeralStorageMB: 1024
    }
  },
  {
    key: 'standard',
    label: '标准型',
    description: '适合多数 Agent',
    resources: {
      cpuUnits: 2,
      memoryMB: 4096,
      pidsLimit: 512,
      ephemeralStorageMB: 10240,
      shmSizeMB: 512
    }
  },
  {
    key: 'compute',
    label: '计算型',
    description: '并发任务和复杂处理',
    resources: {
      cpuUnits: 4,
      memoryMB: 8192,
      pidsLimit: 1024,
      ephemeralStorageMB: 20480,
      shmSizeMB: 1024
    }
  }
];

export function findRuntimeResourceProfile(
  resources: SandboxPackageResourceRequirements
): RuntimeResourceProfileKey {
  const matched = RUNTIME_RESOURCE_PROFILES.find((profile) =>
    Object.entries(profile.resources).every(
      ([key, value]) => resources[key as keyof SandboxPackageResourceRequirements] === value
    )
  );
  return matched?.key ?? 'custom';
}

export function runtimeResourceProfile(
  key: RuntimeResourceProfileKey
): RuntimeResourceProfile | undefined {
  return RUNTIME_RESOURCE_PROFILES.find((profile) => profile.key === key);
}
