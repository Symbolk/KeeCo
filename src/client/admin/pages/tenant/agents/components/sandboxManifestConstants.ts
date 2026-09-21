/** Shared select options for sandbox package manifest editors. */

export const ARCHITECTURE_OPTIONS = [
  { value: 'amd64', label: 'amd64' },
  { value: 'arm64', label: 'arm64' }
];

export const CGROUP_MODE_OPTIONS = [
  { value: 'v1', label: 'v1' },
  { value: 'v2', label: 'v2' },
  { value: 'any', label: 'any（不限制）' }
];

export const LOCALE_OPTIONS = [
  { value: 'C.UTF-8', label: 'C.UTF-8' },
  { value: 'en_US.UTF-8', label: 'en_US.UTF-8' },
  { value: 'zh_CN.UTF-8', label: 'zh_CN.UTF-8' }
];

export const FILESYSTEM_FEATURE_OPTIONS = [
  { value: 'atomic-rename', label: 'atomic-rename' },
  { value: 'posix-owner-mode', label: 'posix-owner-mode' },
  { value: 'read-only-rootfs', label: 'read-only-rootfs' }
];

export const SERVICE_PROTOCOL_OPTIONS = [
  { value: 'http', label: 'http' },
  { value: 'tcp', label: 'tcp' }
];

export const PROBE_KIND_OPTIONS = [
  { value: 'http', label: 'http' },
  { value: 'tcp', label: 'tcp' },
  { value: 'websocket', label: 'websocket' }
];

export const STORAGE_CLASS_OPTIONS = [
  { value: 'persistent', label: 'persistent' },
  { value: 'managedProjection', label: 'managedProjection' },
  { value: 'secretProjection', label: 'secretProjection' },
  { value: 'ephemeral', label: 'ephemeral' }
];

/**
 * Backend admits workload|platform|none. Shared TS currently lists a different
 * union; Select options follow the Go validator.
 */
export const STORAGE_WRITER_OPTIONS = [
  { value: 'workload', label: 'workload' },
  { value: 'platform', label: 'platform' },
  { value: 'none', label: 'none' }
];

export const INITIALIZATION_KIND_OPTIONS = [
  { value: 'ensureDirectories', label: 'ensureDirectories' },
  { value: 'copyIfAbsent', label: 'copyIfAbsent' },
  { value: 'managedProjection', label: 'managedProjection' },
  { value: 'dataMigration', label: 'dataMigration' }
];

export const CONFIG_STRATEGY_OPTIONS = [
  { value: 'merge', label: 'merge' },
  { value: 'replace', label: 'replace' }
];

export const CONFIG_IMPACT_OPTIONS = [
  { value: 'reload', label: 'reload' },
  { value: 'restart', label: 'restart' }
];

export const STOP_SIGNAL_OPTIONS = [
  { value: 'SIGTERM', label: 'SIGTERM' },
  { value: 'SIGINT', label: 'SIGINT' }
];

export const CAPABILITY_DROP_OPTIONS = [{ value: 'ALL', label: 'ALL' }];

export const CAPABILITY_ADD_OPTIONS = [
  { value: 'CHOWN', label: 'CHOWN' },
  { value: 'DAC_OVERRIDE', label: 'DAC_OVERRIDE' },
  { value: 'FOWNER', label: 'FOWNER' },
  { value: 'SETUID', label: 'SETUID' },
  { value: 'SETGID', label: 'SETGID' }
];

export const SECCOMP_PROFILE_OPTIONS = [
  { value: 'runtime/default', label: 'runtime/default' },
  { value: 'unconfined', label: 'unconfined' }
];

export const OPERATOR_CONFIG_TYPE_OPTIONS = [
  { value: 'string', label: 'string' },
  { value: 'number', label: 'number' },
  { value: 'bool', label: 'bool' }
];

export const MODEL_EGRESS_PROTOCOL_OPTIONS = [
  { value: 'openai', label: 'openai' },
  { value: 'anthropic', label: 'anthropic' }
];

export const MODEL_EGRESS_BINDING_OPTIONS = [{ value: 'standard-env', label: 'standard-env' }];

export const VISIBILITY_SCOPE_OPTIONS = [
  { value: 'tenant', label: '租户可见' },
  { value: 'private', label: '仅本人' },
  { value: 'users', label: '指定成员' }
];

export const LOCK_REASON_IMAGE_DIGEST = '契约仅接受 repo@sha256:<64 位十六进制>，不支持标签';
export const LOCK_REASON_PRESERVE_DATA = '契约要求保留数据';
export const LOCK_REASON_ATOMIC_WRITE = '契约要求原子写入';
export const LOCK_REASON_NO_NEW_PRIVILEGES = '契约要求 noNewPrivileges';
export const LOCK_REASON_CAPABILITY_DROP = '契约要求 capabilityDrop 包含 ALL';
export const LOCK_REASON_OS_LINUX = 'v1alpha1 只支持 Linux OCI 工作负载';
export const LOCK_REASON_CONFIG_FORMAT_JSON = '契约要求 format=json';
export const LOCK_REASON_PACKAGE_KEY = 'AgentHub 条目的稳定标识，与版本和镜像无关；发布后不可修改';

/**
 * Field hints for the manifest editor. A hint is only added where the constraint
 * or the blast radius cannot be inferred from the label, so operators do not
 * have to read the Go validator to edit a package safely.
 */
export const HINT_PACKAGE_VERSION = '这份发布契约自身的版本，与镜像版本和平台版本无关';
export const HINT_CATALOG_COPY = '用于 AgentHub 展示，不参与运行；改动会生成新的发布修订';
export const HINT_IMAGE_REPOSITORY = '仓库地址，不含标签和摘要';
export const HINT_IMAGE_DIGEST =
  '按内容寻址，决定实际运行的镜像；标签可被覆盖，所以契约只接受 sha256 摘要';
export const HINT_MIN_PLATFORM_VERSION = '可运行的最低平台版本；运行时只比较主版本号';
export const HINT_MAX_PLATFORM_VERSION = '可留空表示无上限；填写时可用 1.x 覆盖整个主版本';
export const HINT_DATA_SCHEMA_VERSION =
  '持久化数据的存储格式版本。改动会触发数据迁移，Provider 不支持迁移时变更会被拒绝；仅做精确比较，无新旧关系';
export const HINT_ENVIRONMENT_KEY = '如 linux-amd64；执行时按此标识挑选运行环境';
export const HINT_ARCHITECTURE = '须与镜像实际架构一致';
export const HINT_CGROUP_MODE = 'any 表示不限制，否则须与宿主机一致';
export const HINT_LOCALE = '可留空；填写后须与运行环境实际值一致';
export const HINT_RUNTIME_API = '目前只识别 docker>=<版本> 写法，其他写法会导致环境不匹配';
export const HINT_FILESYSTEM_FEATURES =
  '声明持久化存储时须包含 atomic-rename 与 posix-owner-mode；生产运行还要求 read-only-rootfs';
