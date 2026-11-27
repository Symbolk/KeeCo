/** How the plugins a run assembled stand in a session, read from what the session recorded:
 * the adoption fact of each plugin row, its lifecycle checkpoints and its own tool calls. */
import {
  sessionPluginLifecycleSchema,
  type SessionItemView,
  type SessionPluginLifecycle,
  type SessionPluginProduct
} from '@keeco/contracts';
import { hasPendingApproval, presentCall, record } from './callPresentation';

/** A recorded checkpoint, or what the plugin's tool calls show it doing. */
export type PluginStanding = SessionPluginLifecycle['state'] | 'running' | 'waiting';

export interface SessionPluginRow {
  itemId: string;
  runId: string;
  /** Named as the adoption fact names it. */
  name: string;
  /** Absent for a row that records no lifecycle: an older adoption fact alone. */
  lifecycle?: SessionPluginLifecycle;
  standing?: PluginStanding;
  phase?: 'mount' | 'release';
  error?: string;
  product?: SessionPluginProduct;
  /** Mounted on a tools.load request during the run, not with the run itself. */
  onDemand: boolean;
  /** Tool calls of this run that ran for this plugin. */
  calls: number;
}

/** The adoption title names the plugin after its verb. Older records worded the verb 加载. */
const ADOPTION_TITLE = /^(?:载入插件|加载插件|加载)\s*/;

const STANDING_LABEL: Record<PluginStanding, string> = {
  pending: '等待依赖',
  mounting: '装配中',
  mounted: '已装配',
  running: '运行中',
  waiting: '等待确认',
  releasing: '释放中',
  released: '已释放',
  failed: '装配失败'
};

/** Which standing counts as which in the status row. */
export type PluginState = 'assembled' | 'running' | 'waiting' | 'failed';

const STATE_LABEL: Record<PluginState, string> = {
  assembled: '已装配',
  running: '运行中',
  waiting: '待处理',
  failed: '失败'
};

/** A plugin is settled once it is released or failed; only a new mount reopens it. */
export function pluginSettled(lifecycle: SessionPluginLifecycle): boolean {
  return lifecycle.state === 'released' || lifecycle.state === 'failed';
}

/** The plugin installation a call ran for, when its receipt names one. */
function callInstallation(item: SessionItemView): string | undefined {
  const plugin = record(record(presentCall(item.payload).technical)?.plugin);
  const installation = plugin?.installationId;
  return typeof installation === 'string' ? installation : undefined;
}

function pluginRow(item: SessionItemView): boolean {
  if (item.kind !== 'call') return false;
  const payload = record(item.payload);
  return (
    payload?.pluginLifecycle !== undefined ||
    (typeof payload?.lastEventType === 'string' && payload.lastEventType.startsWith('plugin.'))
  );
}

/** The tools of one plugin in one run: how many ran, and which are still working or waiting. */
interface PluginCalls {
  calls: number;
  running: number;
  waiting: number;
}

/** Every plugin row among `items` with its standing, in timeline order. */
export function sessionPluginRows(items: readonly SessionItemView[]): SessionPluginRow[] {
  const rows: SessionPluginRow[] = [];
  const callsOf = new Map<string, PluginCalls>();
  for (const item of items) {
    if (!pluginRow(item)) continue;
    const payload = record(item.payload);
    const view = presentCall(item.payload);
    const lifecycle = sessionPluginLifecycleSchema.safeParse(payload?.pluginLifecycle);
    const fact = lifecycle.success ? lifecycle.data : undefined;
    const title = typeof payload?.title === 'string' ? payload.title : '';
    if (fact) callsOf.set(fact.installationId, { calls: 0, running: 0, waiting: 0 });
    rows.push({
      itemId: item.itemId,
      runId: String(payload?.runId ?? ''),
      name:
        (ADOPTION_TITLE.test(title) ? title.replace(ADOPTION_TITLE, '') : '') ||
        fact?.product?.name ||
        fact?.pluginId ||
        '插件',
      ...(fact
        ? {
            lifecycle: fact,
            phase: fact.phase,
            error: fact.error,
            ...(fact.product ? { product: fact.product } : {})
          }
        : {}),
      onDemand: record(view.technical)?.adoption === 'tool_load',
      calls: 0
    });
  }
  for (const item of items) {
    if (item.kind !== 'call' || pluginRow(item)) continue;
    const installation = callInstallation(item);
    const calls = installation ? callsOf.get(installation) : undefined;
    if (!calls) continue;
    calls.calls += 1;
    // A settled plugin has no work in flight; a late receipt does not reopen it.
    if (hasPendingApproval(item.payload)) calls.waiting += 1;
    else if (presentCall(item.payload).status === 'running') calls.running += 1;
  }
  return rows.map((row) => {
    const calls = row.lifecycle ? callsOf.get(row.lifecycle.installationId) : undefined;
    if (!calls) return row;
    const idle = row.lifecycle && pluginSettled(row.lifecycle);
    return {
      ...row,
      calls: calls.calls,
      standing: standingOf(
        row.lifecycle,
        idle ? { calls: calls.calls, running: 0, waiting: 0 } : calls
      )
    };
  });
}

function standingOf(
  lifecycle: SessionPluginLifecycle | undefined,
  calls: PluginCalls
): PluginStanding | undefined {
  if (!lifecycle) return undefined;
  if (pluginSettled(lifecycle)) return lifecycle.state;
  if (calls.waiting) return 'waiting';
  if (calls.running) return 'running';
  return lifecycle.state;
}

export function pluginStateOf(standing: PluginStanding): PluginState {
  if (standing === 'running' || standing === 'waiting' || standing === 'failed') return standing;
  return 'assembled';
}

/** What a standing reads as. A failure says whether the plugin did not start or never confirmed its release. */
export function pluginStandingLabel(standing: PluginStanding, phase?: 'mount' | 'release') {
  if (standing === 'failed') return phase === 'release' ? '释放未确认' : STANDING_LABEL.failed;
  return STANDING_LABEL[standing];
}

export const pluginStateLabel = (state: PluginState) => STATE_LABEL[state];

export interface PluginStatus {
  state: PluginState;
  /** Plugins in the state the capsule names; every plugin once none needs attention. */
  count: number;
  /** Up to three plugins for the stacked marks: the ones in that state first, then the latest. */
  marks: readonly SessionPluginRow[];
}

/** How the plugin capsule reads for the recorded plugins. Once every plugin is released it goes away. */
export function pluginStatus(rows: readonly SessionPluginRow[]): PluginStatus | null {
  const open = rows.filter((row) => row.standing !== undefined && row.standing !== 'released');
  if (!open.length) return null;
  const inState = (states: readonly PluginStanding[]) =>
    open.filter((row) => row.standing !== undefined && states.includes(row.standing));
  const running = inState(['running']);
  const waiting = inState(['waiting']);
  const failed = inState(['failed']);
  const state: PluginState = running.length
    ? 'running'
    : waiting.length
      ? 'waiting'
      : failed.length
        ? 'failed'
        : 'assembled';
  const named =
    state === 'assembled' ? open.filter((row) => row.standing !== 'failed') : inState([state]);
  const latest = [...open].reverse();
  return {
    state,
    count: named.length,
    marks: [...named, ...latest].filter((row, index, all) => all.indexOf(row) === index).slice(0, 3)
  };
}
