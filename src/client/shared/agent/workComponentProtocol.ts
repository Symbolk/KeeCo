export type WorkComponentAction = 'analyze' | 'capture_matter' | 'open_matter';
export type WorkComponentSource =
  | { kind: 'inline'; label: string }
  | { kind: 'matter'; id: string; rowVersion: number; factRevision: number; label: string };
type Cell = string | number | boolean | null;
interface ComponentBase {
  schemaVersion: 1;
  id: string;
  title: string;
  source: WorkComponentSource;
  actions: WorkComponentAction[];
}
export type WorkComponent = ComponentBase &
  (
    | { kind: 'chart'; points: Array<{ id: string; label: string; value: number }>; unit?: string }
    | {
        kind: 'table';
        columns: Array<{ id: string; label: string }>;
        rows: Array<{ id: string; cells: Cell[] }>;
      }
    | { kind: 'matter'; summary: string }
  );
export interface WorkComponentIntent {
  requestId: string;
  component: WorkComponent;
  componentDigest: string;
  action: WorkComponentAction;
  selectedIds: string[];
}
export interface WorkComponentReceipt {
  requestId: string;
  status: 'prepared' | 'committed';
  message: string;
  matterId?: string;
}
export interface WorkComponentBridge {
  scopeKey?: string;
  actions: WorkComponentAction[];
  dispatch(intent: WorkComponentIntent): Promise<WorkComponentReceipt>;
}

const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= max &&
  !value.includes('\0');
const id = (value: unknown): value is string => text(value, 160) && /^[\w.:-]+$/u.test(value);
const unique = (values: Array<{ id: string }>) =>
  new Set(values.map((value) => value.id)).size === values.length;
const only = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const actionNames: WorkComponentAction[] = ['analyze', 'capture_matter', 'open_matter'];

/** Closed, bounded presentation data. No HTML, scripts, URLs or authority tokens. */
export function parseWorkComponent(raw: string): WorkComponent | undefined {
  if (raw.length > 12_000) return;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return;
  }
  if (
    !object(value) ||
    value.schemaVersion !== 1 ||
    !id(value.id) ||
    !text(value.title, 160) ||
    !object(value.source) ||
    !text(value.source.label, 160) ||
    !Array.isArray(value.actions) ||
    value.actions.length > 3 ||
    !value.actions.every((action) => actionNames.includes(action)) ||
    new Set(value.actions).size !== value.actions.length
  )
    return;
  const source = value.source;
  if (source.kind !== 'inline' && source.kind !== 'matter') return;
  if (
    !only(
      source,
      source.kind === 'inline'
        ? ['kind', 'label']
        : ['kind', 'id', 'rowVersion', 'factRevision', 'label']
    )
  )
    return;
  if (
    source.kind === 'matter' &&
    (!id(source.id) ||
      !Number.isSafeInteger(source.rowVersion) ||
      Number(source.rowVersion) < 1 ||
      !Number.isSafeInteger(source.factRevision) ||
      Number(source.factRevision) < 1)
  )
    return;
  if (value.actions.includes('open_matter') && source.kind !== 'matter') return;
  const baseKeys = ['schemaVersion', 'id', 'title', 'source', 'actions', 'kind'];
  if (value.kind === 'chart') {
    if (!only(value, [...baseKeys, 'points', 'unit'])) return;
    if (
      !Array.isArray(value.points) ||
      !value.points.length ||
      value.points.length > 100 ||
      !value.points.every(
        (point) =>
          object(point) &&
          only(point, ['id', 'label', 'value']) &&
          id(point.id) &&
          text(point.label, 160) &&
          typeof point.value === 'number' &&
          Number.isFinite(point.value)
      ) ||
      !unique(value.points) ||
      (value.unit !== undefined && !text(value.unit, 30))
    )
      return;
  } else if (value.kind === 'table') {
    if (!only(value, [...baseKeys, 'columns', 'rows'])) return;
    if (
      !Array.isArray(value.columns) ||
      !value.columns.length ||
      value.columns.length > 12 ||
      !value.columns.every(
        (column) =>
          object(column) && only(column, ['id', 'label']) && id(column.id) && text(column.label, 80)
      ) ||
      !unique(value.columns) ||
      !Array.isArray(value.rows) ||
      !value.rows.length ||
      value.rows.length > 100 ||
      !value.rows.every(
        (row) =>
          object(row) &&
          only(row, ['id', 'cells']) &&
          id(row.id) &&
          Array.isArray(row.cells) &&
          row.cells.length === (value.columns as unknown[]).length &&
          row.cells.every(
            (cell) =>
              cell === null ||
              typeof cell === 'boolean' ||
              (typeof cell === 'number' && Number.isFinite(cell)) ||
              (typeof cell === 'string' && cell.length <= 1000 && !cell.includes('\0'))
          )
      ) ||
      !unique(value.rows)
    )
      return;
  } else if (value.kind === 'matter') {
    if (!only(value, [...baseKeys, 'summary'])) return;
    if (source.kind !== 'matter' || !text(value.summary, 2000)) return;
  } else return;
  return value as unknown as WorkComponent;
}

export async function workComponentDigest(component: WorkComponent): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(component));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function componentSelection(component: WorkComponent, selectedIds: string[]) {
  const ids = new Set(selectedIds);
  if (ids.size !== selectedIds.length) throw new Error('选择的数据重复，请重新选择。');
  const entries =
    component.kind === 'chart'
      ? component.points
      : component.kind === 'table'
        ? component.rows
        : [];
  if (selectedIds.some((id) => !entries.some((entry) => entry.id === id)))
    throw new Error('选择的数据已变化，请重新选择。');
  return entries.filter((entry) => ids.has(entry.id));
}
