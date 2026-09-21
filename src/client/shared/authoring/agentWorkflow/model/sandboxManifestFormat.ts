const SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/;
const ABSOLUTE_PATH = /^\/(?!\/)(?!\.\.?(\/|$))(?:[^\0/]+\/)*[^\0/]+$/;
const JSON_POINTER = /^(?:\/(?:[^~/]|~0|~1)*)*$/;
const PLATFORM_VERSION = /^[0-9]+(?:\.[0-9x]+)*(?:\.[0-9x]+)?$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
const SERVICE_NAME = /^[a-z][a-z0-9-]{0,62}$/;

export function validateSemver(value: string): string | undefined {
  if (!value.trim()) return '请填写版本';
  if (!SEMVER.test(value.trim())) return '须为语义化版本，如 1.0.0';
  return undefined;
}

export function validateAbsolutePath(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed === '/') return '不能是根路径';
  if (!ABSOLUTE_PATH.test(trimmed) || trimmed.includes('/../') || trimmed.includes('/./')) {
    return '须为绝对规范化路径';
  }
  return undefined;
}

export function validateJsonPointer(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return '请填写 JSON Pointer';
  if (trimmed !== '' && !trimmed.startsWith('/')) return '须以 / 开头';
  if (!JSON_POINTER.test(trimmed)) return 'JSON Pointer 格式无效';
  return undefined;
}

export function validatePlatformVersion(value: string): string | undefined {
  if (!value.trim()) return '请填写平台版本';
  if (!PLATFORM_VERSION.test(value.trim())) return '平台版本格式无效';
  return undefined;
}

export function validateEnvironmentName(value: string): string | undefined {
  if (!value.trim()) return '请填写名称';
  if (!ENV_NAME.test(value.trim())) return '须为 UPPER_SNAKE_CASE';
  return undefined;
}

export function validateServiceName(value: string): string | undefined {
  if (!value.trim()) return '请填写服务名';
  if (!SERVICE_NAME.test(value.trim())) return '服务名格式无效';
  return undefined;
}

export function parseOctalMode(value: string | number | undefined): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^[0-7]+$/.test(trimmed)) return Number.parseInt(trimmed, 8);
  if (/^0o[0-7]+$/i.test(trimmed)) return Number.parseInt(trimmed.slice(2), 8);
  const asNumber = Number(trimmed);
  return Number.isFinite(asNumber) ? asNumber : undefined;
}

export function formatOctalMode(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '';
  return value.toString(8);
}
