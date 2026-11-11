import type { OfficeDocument } from '@keeco/shared/api/types/office';
export type OfficeSnapshotTarget = {
  slideId?: string;
  target?:
    | {
        sheetId: string;
        rowStart: number;
        columnStart: number;
        rowCount: number;
        columnCount: number;
      }
    | { blockId: string; imageId: string };
};
export type ReadOfficeSnapshot = (
  operation: 'inspect' | 'render',
  target?: OfficeSnapshotTarget,
  signal?: AbortSignal
) => Promise<OfficeDocument>;
