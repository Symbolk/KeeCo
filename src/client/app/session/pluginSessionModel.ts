/** How the plugins a run assembled stand in a session, read from what the session recorded:
 * the adoption fact of each plugin row, its lifecycle checkpoints and its own tool calls. */
import {
  sessionPluginHistorySchema,
  sessionPluginCheckpoint,
  sessionPluginCheckpointsSchema,
  sessionPluginLifecycleSchema,
  sessionPluginProductSchema,
  storedBuiltinPackageName,
  type SessionPluginCheckpoint,
  type SessionPluginHistory,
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
  /** Public product name when recorded, with the adoption title for older items. */
  name: string;
  /** Absent for a row that records no lifecycle: an older adoption fact alone. */
  lifecycle?: SessionPluginLifecycle;
  checkpoints: readonly SessionPluginCheckpoint[];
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
export type PluginState = Exclude<PluginStanding, 'mounted' | 'released'> | 'assembled';

const STATE_LABEL: Record<PluginState, string> = {
  pending: '等待依赖',
  mounting: '装配中',
  assembled: '已装配',
  running: '运行中',
  waiting: '待处理',
  releasing: '释放中',
  failed: '失败'
};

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

function matchesPackage(product: SessionPluginProduct, packageName: string): boolean {
  const key = product.packageKey;
  return (
    storedBuiltinPackageName(key) === packageName ||
    (product.sourceNamespace === 'bundled' &&
      storedBuiltinPackageName(`@keeco/${key}`) === packageName)
  );
}

/** Every plugin row among `items` with its standing, in timeline order. */
export function sessionPluginRows(items: readonly SessionItemView[]): SessionPluginRow[] {
  const pluginsByInput = new Map<number, SessionPluginHistory>();
  for (const item of items) {
    if (item.kind !== 'user_message') continue;
    const payload = record(item.payload);
    if (typeof payload?.inputSeq !== 'number' || payload.plugins === undefined) continue;
    const history = sessionPluginHistorySchema.safeParse(payload.plugins);
    if (history.success) pluginsByInput.set(payload.inputSeq, history.data);
  }
  const rows: SessionPluginRow[] = [];
  const callsOf = new Map<string, PluginCalls>();
  for (const item of items) {
    if (!pluginRow(item)) continue;
    const payload = record(item.payload);
    const adoption = record(presentCall(item.payload).technical);
    const lifecycle = sessionPluginLifecycleSchema.safeParse(payload?.pluginLifecycle);
    const fact = lifecycle.success ? lifecycle.data : undefined;
    const history = sessionPluginCheckpointsSchema.safeParse(payload?.pluginLifecycleHistory);
    const runId = String(payload?.runId ?? '');
    const savedProduct = sessionPluginProductSchema.safeParse(payload?.pluginProduct);
    const recordedProduct = fact?.product ?? (savedProduct.success ? savedProduct.data : undefined);
    // Older adoption events omitted the product. Recover it from the input that bound
    // this plugin, when that input identifies a single product with this package key.
    const sourceInputSeq = payload?.sourceInputSeq;
    const pluginId = adoption?.pluginId;
    const matches =
      !recordedProduct &&
      adoption?.adoption === 'execution_binding' &&
      typeof sourceInputSeq === 'number' &&
      typeof pluginId === 'string'
        ? pluginsByInput
            .get(sourceInputSeq)
            ?.filter(
              ({ product }) =>
                product && matchesPackage(product, storedBuiltinPackageName(pluginId))
            )
        : undefined;
    const product = recordedProduct ?? (matches?.length === 1 ? matches[0]?.product : undefined);
    const title = typeof payload?.title === 'string' ? payload.title : '';
    if (fact)
      callsOf.set(JSON.stringify([runId, fact.installationId]), {
        calls: 0,
        running: 0,
        waiting: 0
      });
    rows.push({
      itemId: item.itemId,
      runId,
      checkpoints: history.success ? history.data : fact ? [sessionPluginCheckpoint(fact)] : [],
      name:
        product?.name ||
        (ADOPTION_TITLE.test(title) ? title.replace(ADOPTION_TITLE, '') : '') ||
        fact?.pluginId ||
        '插件',
      ...(fact
        ? {
            lifecycle: fact,
            phase: fact.phase,
            error: fact.error
          }
        : {}),
      ...(product ? { product } : {}),
      onDemand: adoption?.adoption === 'tool_load',
      calls: 0
    });
  }
  for (const item of items) {
    if (item.kind !== 'call' || pluginRow(item)) continue;
    const installation = callInstallation(item);
    const runId = String(record(item.payload)?.runId ?? '');
    const calls = installation ? callsOf.get(JSON.stringify([runId, installation])) : undefined;
    if (!calls) continue;
    calls.calls += 1;
    // A settled plugin has no work in flight; a late receipt does not reopen it.
    if (hasPendingApproval(item.payload)) calls.waiting += 1;
    else if (presentCall(item.payload).status === 'running') calls.running += 1;
  }
  return rows.map((row) => {
    const calls = row.lifecycle
      ? callsOf.get(JSON.stringify([row.runId, row.lifecycle.installationId]))
      : undefined;
    if (!calls) return row;
    return {
      ...row,
      calls: calls.calls,
      standing: standingOf(row.lifecycle, calls)
    };
  });
}

function standingOf(
  lifecycle: SessionPluginLifecycle | undefined,
  calls: PluginCalls
): PluginStanding | undefined {
  if (lifecycle?.state !== 'mounted') return lifecycle?.state;
  if (calls.waiting) return 'waiting';
  if (calls.running) return 'running';
  return lifecycle.state;
}

function pluginStateOf(standing: PluginStanding | undefined): PluginState | undefined {
  if (!standing || standing === 'released') return undefined;
  return standing === 'mounted' ? 'assembled' : standing;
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
  /** Keep released checkpoints visible while this run still has an open plugin. */
  rows: readonly SessionPluginRow[];
}

const PLUGIN_STATE_PRIORITY: readonly PluginState[] = [
  'running',
  'waiting',
  'failed',
  'releasing',
  'mounting',
  'pending',
  'assembled'
];

/** The capsule follows live assembly; the timeline retains the settled record. */
export function pluginStatus(
  rows: readonly SessionPluginRow[],
  liveRunId?: string
): PluginStatus | null {
  const open = rows.filter(
    (row) =>
      pluginStateOf(row.standing) !== undefined &&
      (row.standing !== 'failed' || row.phase === 'release' || row.runId === liveRunId)
  );
  if (!open.length) return null;
  const state = PLUGIN_STATE_PRIORITY.find((value) =>
    open.some((row) => pluginStateOf(row.standing) === value)
  )!;
  const named = open.filter((row) => pluginStateOf(row.standing) === state);
  const openRuns = new Set(open.map((row) => row.runId));
  return {
    state,
    count: named.length,
    marks: [...named, ...open].filter((row, index, all) => all.indexOf(row) === index).slice(0, 3),
    rows: rows.filter((row) => row.standing !== undefined && openRuns.has(row.runId))
  };
}
