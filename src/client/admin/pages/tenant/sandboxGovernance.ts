import { apiResponse } from '@keeco/shared/api';
import { rebaseAdminHref, withRouteQuery } from '../../routing';

/** Read probes for destinations the design lists beside Sandbox governance.
 * A link is shown only after that read succeeds on the current host.
 */
const relatedCapabilities = [
  { path: 'interaction-ops', label: '浏览器与桌面', url: '/api/v1/interactions/ops/status' },
  {
    path: 'computer-use-guide',
    label: 'Computer Use 授权',
    url: '/api/v1/interactions/computer-use/status'
  },
  {
    path: 'interaction-endpoints',
    label: '企业端点',
    url: '/api/v1/interactions/enterprise-attach-endpoints'
  },
  {
    path: 'interaction-devices',
    label: '共享设备',
    url: '/api/v1/interactions/enterprise-devices'
  },
  { path: 'node-pairing', label: '节点配对', url: '/api/v1/interactions/nodes' }
] as const;

export interface RelatedDestination {
  path: string;
  label: string;
}

export interface ReportedSandbox {
  id: string;
  detail: string;
}

type GovernanceResult =
  | { kind: 'unavailable' | 'empty' | 'forbidden' | 'failed' | 'unreadable' }
  | { kind: 'scope'; rows: ReportedSandbox[] };

export type SandboxGovernanceState = GovernanceResult & { related: RelatedDestination[] };

export function sandboxGovernanceHref(pathname: string, search: string, suffix = '') {
  const tid = new URLSearchParams(search).get('tid')?.trim();
  const path = suffix ? `/tenant/${suffix}` : '/tenant';
  return withRouteQuery(rebaseAdminHref(path, pathname), tid ? { tid } : {});
}

export async function loadSandboxGovernance(signal: AbortSignal): Promise<SandboxGovernanceState> {
  const [governance, related] = await Promise.all([
    readGovernance(signal).catch((error: unknown) => {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        throw error;
      }
      return { kind: 'failed' as const };
    }),
    readRelated(signal)
  ]);
  return { ...governance, related };
}

async function readGovernance(signal: AbortSignal) {
  const response = await apiResponse('/api/v1/sandboxes', { method: 'GET', signal });
  const body = await readJson(response);
  return classifySandboxGovernance(response.status, body);
}

async function readRelated(signal: AbortSignal): Promise<RelatedDestination[]> {
  const checks = await Promise.all(
    relatedCapabilities.map(async (item) => {
      try {
        const response = await apiResponse(item.url, { method: 'GET', signal });
        await response.body?.cancel().catch(() => undefined);
        return response.ok ? { path: item.path, label: item.label } : null;
      } catch {
        return null;
      }
    })
  );
  return checks.filter((item) => item !== null);
}

export function classifySandboxGovernance(status: number, body: unknown): GovernanceResult {
  if (status === 403) return { kind: 'forbidden' };
  if (status === 404 || status === 501) return { kind: 'unavailable' };
  if (status === 503 && problemCode(body) === 'sandbox_fleet_unavailable') {
    return { kind: 'unavailable' };
  }
  if (status !== 200) return { kind: 'failed' };
  const rows = sandboxRows(body);
  if (!rows) return { kind: 'unreadable' };
  if (rows.length === 0) return { kind: 'empty' };
  const reported = rows.flatMap(reportedSandbox);
  return reported.length > 0 ? { kind: 'scope', rows: reported } : { kind: 'unreadable' };
}

function sandboxRows(body: unknown): unknown[] | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  if (Array.isArray(record.sandboxes)) return record.sandboxes;
  if (Array.isArray(record.items)) return record.items;
  return null;
}

function reportedSandbox(row: unknown): ReportedSandbox[] {
  if (!row || typeof row !== 'object') return [];
  const item = row as Record<string, unknown>;
  const nested =
    item.sandbox && typeof item.sandbox === 'object'
      ? (item.sandbox as Record<string, unknown>)
      : null;
  const id = text(item.sandboxId) || text(item.id) || text(nested?.id);
  if (!id) return [];
  const parts = [
    labelFor(text(item.kind), kindLabels),
    labelFor(text(item.provider), providerLabels)
  ];
  const status = text(item.status) || text(nested?.desiredPowerState);
  if (status === 'active') parts.push('运行中');
  if (Array.isArray(item.capabilities)) parts.push(`可调用能力 ${item.capabilities.length} 项`);
  return [{ id, detail: parts.filter(Boolean).join(' · ') }];
}

const kindLabels: Record<string, string> = { 'execution-lane': '执行通道' };
const providerLabels: Record<string, string> = {
  'os-isolated-process': '已验证系统隔离',
  process: '进程边界'
};

function labelFor(value: string, labels: Record<string, string>) {
  return value ? (labels[value] ?? '') : '';
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function problemCode(body: unknown) {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  if (typeof record.code === 'string' && record.code) return record.code;
  const error = record.error;
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  return typeof error.code === 'string' && error.code ? error.code : undefined;
}

async function readJson(response: Response): Promise<unknown> {
  const textBody = await response.text();
  if (!textBody) return undefined;
  try {
    return JSON.parse(textBody) as unknown;
  } catch {
    return textBody;
  }
}
