import type { DataInvocation } from './contracts.js';
import type { Representation } from './store.js';

export type DataScope = Pick<DataInvocation, 'subjectId' | 'sessionId'>;
export type DataCatalogEntry = Pick<Representation, 'id' | 'name' | 'kind' | 'source'>;
export interface DataGenerationHeader {
  value: Representation;
  sourceKey: string;
  bytes: number;
  rowCount: number;
  vectorCount: number;
}
export interface DataGenerationRow {
  index: number;
  values: Record<string, string>;
  locator: string | null;
  cellTypes: Record<string, string> | null;
  evidence: NonNullable<Representation['graphEvidence']>[number] | null;
}
export interface DataGenerationPage {
  header?: DataGenerationHeader;
  items: DataGenerationRow[];
}
export interface DataPublication {
  scope: DataScope;
  resourceKey: string;
  expected: string | null;
  records: { sourceKey: string; value: Representation }[];
  /** Derived graphs compare their own head AND the still-current original. */
  original?: string;
}
/** Internal persistence only. The service owns current resource authorization. */
export interface DataRepository {
  publish(input: DataPublication): Promise<void>;
  bindSession(scope: DataScope, resourceKey: string): Promise<void>;
  catalog(scope: DataScope): Promise<DataCatalogEntry[]>;
  headers(scope: DataScope, ids?: string[]): Promise<DataGenerationHeader[]>;
  ownedSources(
    subjectId: string,
    after: string | undefined,
    search: string
  ): Promise<
    {
      id: string;
      name: string;
      owner: string;
      kind: Representation['kind'];
      vectors: number;
      sessionIds: string[];
    }[]
  >;
  readGeneration(subjectId: string, id: string): Promise<Representation | undefined>;
  tablePage(
    scope: DataScope,
    id: string,
    offset: number,
    limit: number
  ): Promise<DataGenerationPage>;
  removeGraph(subjectId: string, resourceKey: string, id: string): Promise<void>;
  removeSource(scope: DataScope, resourceKey: string, id: string): Promise<string[]>;
}

export function splitDataGeneration(value: Representation) {
  if (
    (value.table &&
      (value.table.rowLocators.length !== value.rows.length ||
        value.table.cellTypes.length !== value.rows.length)) ||
    (value.graphEvidence && value.graphEvidence.length !== value.rows.length)
  )
    throw new Error('data_generation_parts_invalid');
  return {
    compact: {
      ...value,
      text: '',
      rows: [],
      vector: [],
      ...(value.table ? { table: { ...value.table, rowLocators: [], cellTypes: [] } } : {}),
      ...(value.graphEvidence ? { graphEvidence: [] } : {})
    } as Representation,
    bytes: Buffer.byteLength(JSON.stringify(value)),
    rows: value.rows.map((values, index): DataGenerationRow => ({
      index,
      values,
      locator: value.table?.rowLocators[index] ?? null,
      cellTypes: value.table?.cellTypes[index] ?? null,
      evidence: value.graphEvidence?.[index] ?? null
    }))
  };
}

export function assembleDataGeneration(
  header: DataGenerationHeader,
  text: string,
  vector: number[],
  rows: DataGenerationRow[]
): Representation {
  if (
    rows.length !== header.rowCount ||
    rows.some((r, i) => r.index !== i) ||
    vector.length !== header.vectorCount
  )
    throw new Error('data_generation_parts_missing');
  const value = header.value;
  return {
    ...value,
    text,
    vector,
    rows: rows.map((r) => r.values),
    ...(value.table
      ? {
          table: {
            ...value.table,
            rowLocators: rows.map((r) => {
              if (r.locator === null) throw new Error('data_generation_parts_missing');
              return r.locator;
            }),
            cellTypes: rows.map((r) => {
              if (r.cellTypes === null) throw new Error('data_generation_parts_missing');
              return r.cellTypes;
            })
          }
        }
      : {}),
    ...(value.graphEvidence
      ? {
          graphEvidence: rows.map((r) => {
            if (!r.evidence) throw new Error('data_generation_parts_missing');
            return r.evidence;
          })
        }
      : {})
  };
}
