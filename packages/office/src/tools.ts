/** The 16 first-party Office tools (P14-5b), with faithful one-line tool
 *  contracts from runtime/mcpserver/server.go. Schemas are exact per op. */
import { OPERATIONS } from './arguments.js';
import { SLIDE_LAYOUTS } from '@keeco/office-kernel';

/** Shared model guidance for the plugin and native Session tool surfaces. */
export const OFFICE_REPLY_GUIDANCE =
  'In user-facing progress and final replies refer to documents by filename and readable version. Document/resource/slide/element IDs, digests, plugin keys and package part names are tool addressing data: copy them unchanged in tool arguments, but do not repeat them in prose or report tables unless the user explicitly requests technical diagnostics. Describe verified page counts, titles and actual text instead. The application provides the file card and download controls; never invent a download URL.';

export const PPTX_INSERT_SLIDE_GUIDANCE =
  'For PPTX insertSlide, layout is optional. When provided it must be one of ' +
  JSON.stringify(SLIDE_LAYOUTS) +
  '. Use layout "bullets" with a title and bullets array for a page of text items; omit layout to use the default. Do not guess another layout name. ' +
  'Each layout holds a fixed number of bullets: cover 3, hero 4, agenda 6, bullets 6, columns 6, comparison 6, steps 4, timeline 5, metrics 4, matrix 4, dashboard 6, section 1, quote 1, table 5, end 1. ' +
  'A longer bullets array is stored as consecutive slides of that same layout, in the original order. Do not drop items to fit one page. ' +
  'setTextBody accepts elementId, paragraphs:[{runs:[{text:"..."}]}] and optional stylePolicy. Use it to fill an empty text box, and do not include expectedText. ' +
  'replaceText.expectedText must be the exact current non-empty text. ' +
  'Use capabilities to read the current command and template guides.';

/** Keep both Agent entry points aligned with the native spreadsheet command contract. */
export const XLSX_EDIT_GUIDANCE =
  'XLSX edits use the same commands as the human editor. Read capabilities and inspect before writing. ' +
  'Use setTableCell with sheetId, cell and value (string) or number, or setCellFormula with sheetId, cell and formula. ' +
  'Style with {type:"setRangeStyle",sheetId,range:"A1:B3",style:{bold:true}} or setCellStyle with cell. ' +
  'Sort with {type:"sortRange",sheetId,range:"A1:B4",sortColumn:2,header:true,descending:false}; sortColumn is the one-based column within the selected range. ' +
  'Inspect calculation and command-specific safety diagnostics: unsupported formulas and unsafe structural edits must not be claimed as calculated or completed. ' +
  'Use the returned version and digest for subsequent writes; inspect saved results to verify values and formatting.';

export const SOURCE_EDIT_GUIDANCE =
  'For code, Markdown and text, a transact command batch may contain one to one hundred replaceSourceText commands, or one to one hundred patchSourceRange commands. All commands refer to the same inspected source revision and must not overlap. Prefer batched exact replacements for multiple edits; find must match the inspected text exactly, including whitespace. Do not guess source offsets: inspect with sourceSearch to obtain Unicode scalar indexes. Do not mix replacement and range commands. Use the version and digest from the latest successful receipt.';

export interface OfficeTool {
  name: (typeof OPERATIONS)[number];
  description: string;
  mutation: boolean;
}

const DESCRIPTIONS: Record<(typeof OPERATIONS)[number], string> = {
  capabilities:
    'Discover Document formats, commands, built-in usage/template/style guides and fidelity coverage.',
  compose:
    'Apply an explicit atomic bulk composition plan. For user-facing generation prefer startgeneration.',
  confirm: 'Apply a stored proposal after the human reviewer has accepted that exact proposal.',
  create:
    'Create a document with an explicit format (docx, xlsx, pptx, markdown, text or code). title sets the filename stem. For DOCX, optional plan {kind:"docx",title,blocks:[{type:"paragraph",text}]} saves the complete initial body atomically. Otherwise write the body with compose or transact after creation.',
  export: 'Publish the exact current document as a downloadable platform attachment.',
  exportbatch:
    'Export 1–20 documents into one zip attachment. items: [{documentId, targetVersion?, targetFormat?}]. Every per-file outcome is listed in the returned batch manifest; a failed file never fails the whole batch.',
  generatepage:
    'Generate EXACTLY ONE page into the current document using the latest saved outline.',
  inspect: 'Read an existing working document by its observed documentId.',
  readreference:
    'Host-only: read an exact immutable citation source and authorized range without changing the editing session.',
  snapshot:
    'Host-only: validate a human editor draft as immutable input without saving the document. Models cannot call this operation.',
  listproposals: 'List immutable proposals and candidate inspect views for human review.',
  open: 'Import an owner-authorized platform attachment into the document authority (import only).',
  propose:
    'Create a preview proposal ONLY when the user explicitly requests a preview or suggestions.',
  reject: 'Reject a pending proposal.',
  render: 'Render a high-fidelity-vector preview from the same OOXML tree.',
  startgeneration: 'Start a visible, resumable page-by-page Office generation workflow.',
  transact: 'Apply an atomic format-specific command batch to the current document.',
  undo: 'Revert the specified persisted operationId as one group; conflicting later changes are rejected. targetVersion is a legacy human-only restoration compatibility field.',
  restoreversion:
    'Human-only explicit whole-document restoration of targetVersion, distinct from operation undo.',
  listoperations:
    'Human-only read of persisted document operation summaries, without performing any write.',
  getoperation: 'Human-only read of a specified immutable operation and its reversal status.',
  updateoutline: 'Edit the current generation outline without rewriting finished pages.'
};

export const OFFICE_TOOLS: OfficeTool[] = OPERATIONS.map((name) => ({
  name,
  description: DESCRIPTIONS[name],
  mutation: ![
    'capabilities',
    'inspect',
    'render',
    'listproposals',
    'readreference',
    'listoperations',
    'getoperation'
  ].includes(name)
}));
