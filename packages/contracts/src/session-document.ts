import { z } from 'zod';

const id = z.string().min(1).max(128);
export const sessionDocumentSelectionSchema = z.strictObject({
  documentId: id,
  version: z.number().int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  format: z.enum(['pptx', 'docx', 'xlsx', 'pdf', 'markdown', 'text', 'code']),
  name: z.string().min(1).max(300),
  label: z.string().max(1000),
  attachmentId: id.optional(),
  slideId: id.optional(),
  elementId: id.optional(),
  blockId: id.optional(),
  sheetId: id.optional(),
  cell: z.string().max(20).optional(),
  range: z.string().max(45).optional(),
  startCharacter: z.number().int().nonnegative().optional(),
  endCharacter: z.number().int().positive().optional(),
  page: z.number().int().positive().max(1000).optional(),
  region: z
    .strictObject({
      coordinateSpace: z.literal('displayedCropPageTopLeftPt'),
      xMinPt: z.number().nonnegative(),
      yMinPt: z.number().nonnegative(),
      xMaxPt: z.number().positive(),
      yMaxPt: z.number().positive()
    })
    .optional(),
  annotationId: id.optional()
});

export const sessionDocumentAnnotationSchema = z.strictObject({
  id,
  selection: sessionDocumentSelectionSchema,
  text: z.string().trim().min(1).max(1000),
  status: z.enum(['open', 'resolved']),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().optional()
});

export const sessionDocumentReferenceSchema = z.strictObject({
  selection: sessionDocumentSelectionSchema,
  annotations: z.array(sessionDocumentAnnotationSchema).max(100),
  /** Omitted only for persisted references created before intent controls. */
  intent: z.enum(['analysis', 'direct', 'preview']).optional(),
  draftSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  snapshotId: z
    .string()
    .regex(/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    .optional(),
  savedDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
});
export type SessionDocumentReference = z.infer<typeof sessionDocumentReferenceSchema>;

/** Pure scope predicate shared by browser preparation and backend admission.
 * Structural ownership and validity still belong to the document authority. */
export function documentScopeIntentsCompatible(
  scopes: readonly {
    documentId: string;
    format: string;
    intent?: 'analysis' | 'direct' | 'preview';
    slideId?: string;
    elementId?: string;
    blockId?: string;
    sheetId?: string;
    page?: number;
    startCharacter?: number;
    endCharacter?: number;
    cell?: string;
    range?: string;
    region?: { xMinPt: number; yMinPt: number; xMaxPt: number; yMaxPt: number };
  }[]
): boolean {
  const position = (cell: string) => {
    const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(cell);
    if (!match) return undefined;
    const column = [...match[1]!].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
    const row = Number(match[2]);
    return column <= 16_384 && row <= 1_048_576 ? { column, row } : undefined;
  };
  const bounds = (range: string) => {
    const [first, last, extra] = range.split(':');
    const a = position(first ?? ''),
      b = position(last ?? first ?? '');
    return a && b && extra === undefined && a.row <= b.row && a.column <= b.column
      ? { top: a.row, left: a.column, bottom: b.row, right: b.column }
      : undefined;
  };
  const overlap = (left: (typeof scopes)[number], right: (typeof scopes)[number]): boolean => {
    if (left.documentId !== right.documentId) return false;
    for (const key of ['slideId', 'elementId', 'blockId', 'sheetId', 'page'] as const)
      if (left[key] && right[key] && left[key] !== right[key]) return false;
    if (
      left.endCharacter !== undefined &&
      right.endCharacter !== undefined &&
      ((left.startCharacter ?? 0) >= right.endCharacter ||
        (right.startCharacter ?? 0) >= left.endCharacter)
    )
      return false;
    if (left.format === 'xlsx' && right.format === 'xlsx') {
      const a = bounds(left.cell ?? left.range ?? ''),
        b = bounds(right.cell ?? right.range ?? '');
      if (a && b && (a.bottom < b.top || b.bottom < a.top || a.right < b.left || b.right < a.left))
        return false;
    }
    if (
      left.region &&
      right.region &&
      (left.region.xMinPt >= right.region.xMaxPt ||
        right.region.xMinPt >= left.region.xMaxPt ||
        left.region.yMinPt >= right.region.yMaxPt ||
        right.region.yMinPt >= left.region.yMaxPt)
    )
      return false;
    return true;
  };
  return scopes.every((left, index) =>
    scopes
      .slice(index + 1)
      .every(
        (right) =>
          (left.intent ?? 'preview') === (right.intent ?? 'preview') || !overlap(left, right)
      )
  );
}

/** Revision protects another tab's review notes from silent replacement. */
export const documentCollaborationStateSchema = z.strictObject({
  annotations: z.array(sessionDocumentAnnotationSchema).max(100),
  submitted: z
    .array(
      z.strictObject({
        id,
        selection: sessionDocumentSelectionSchema,
        updatedAt: z.iso.datetime()
      })
    )
    .max(100)
});
export type DocumentCollaborationState = z.infer<typeof documentCollaborationStateSchema>;
