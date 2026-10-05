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
  annotations: z.array(sessionDocumentAnnotationSchema).max(100)
});
export type SessionDocumentReference = z.infer<typeof sessionDocumentReferenceSchema>;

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
