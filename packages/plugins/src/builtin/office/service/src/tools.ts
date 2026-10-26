/** The 16 first-party Office tools (P14-5b), with faithful one-line tool
 *  contracts from runtime/mcpserver/server.go. Schemas are exact per op. */
import { OPERATIONS } from './arguments.js';
import { SLIDE_LAYOUTS } from '@keeco/office-kernel';

export const OFFICE_CREATE_GUIDANCE =
  'Office creates managed documents in the document store, not files in the current project directory. A title such as notes.md is a document name, not a filesystem destination; Office create/transact/export receipts do not prove that a project file exists. When the user requests a text, Markdown or source file in the current project, discover and use project.files.write (or project.files.edit for an existing file), then verify it with project.files.read. ' +
  'Choose create.arguments.format explicitly: text for plain text (.txt), markdown for Markdown (.md), code for source files with their actual code extension, docx for Word, xlsx for spreadsheets, pptx for presentations. For example, create {title:"Requirements.txt",format:"text"}; code is not the format for .txt or .md. A failed create returns no document: correct its arguments and retry create; never invent a documentId or use a format name as an ID. Use the exact documentId, version and digest from a successful receipt. Verify the saved body before reporting completion.';

/** Shared model guidance for the plugin and native Session tool surfaces. */
export const OFFICE_REPLY_GUIDANCE =
  'In user-facing progress and final replies refer to documents by filename and readable version. Document/resource/slide/element IDs, digests, plugin keys and package part names are tool addressing data: copy them unchanged in tool arguments, but do not repeat them in prose or report tables unless the user explicitly requests technical diagnostics. Describe verified page counts, titles and actual text instead. The application provides the file card and download controls; never invent a download URL.';

/** Keep compose and transact shapes distinct; long Word documents commit one section at a time. */
export const DOCX_AUTHORING_GUIDANCE =
  'DOCX create accepts {title,format:"docx",plan?}. DOCX compose accepts ONLY {documentId,baseVersion,baseDigest,plan}; never pass replaceExisting, append, title or format at the arguments level. To replace the body set plan.replaceExisting:true; otherwise compose appends. ' +
  'A DOCX plan is {kind:"docx",title:"Document title",replaceExisting:true,blocks:[{type:"paragraph",text,style?},{type:"table",rows:[["Header A","Header B"],["Value A","Value B"]]}]}. Compose table rows are a rectangular array of string cells (1-100 rows, 1-20 columns); there is NO columns field. This differs from transact insertTable, which takes integer rows and columns and creates empty cells. ' +
  'For a long Word report, create the title/initial section, then save subsequent complete sections with transact commands [{type:"insertParagraph",style:"Heading1",text:"Section title"},{type:"insertParagraph",text:"Section body"}]. Omit afterBlockId to append in order. Use the version and digest from each successful receipt. Do not reconstruct already saved sections or put the entire report into one model response. After an uncertain write, inspect before retrying to avoid duplicate sections. ' +
  'startgeneration, updateoutline and generatepage are PPTX-only. For DOCX use create/compose/transact. Inspect the saved body and verify every planned section before export; an empty document is not a completed report.';

export const PPTX_INSERT_SLIDE_GUIDANCE =
  'For PPTX insertSlide, layout is optional. When provided it must be one of ' +
  JSON.stringify(SLIDE_LAYOUTS) +
  '. Use layout "bullets" with a title and bullets array for a page of text items; omit layout to use the default. Do not guess another layout name. ' +
  'Each layout holds a fixed number of bullets: cover 3, hero 4, agenda 6, bullets 6, columns 6, comparison 6, steps 4, timeline 5, metrics 4, matrix 4, dashboard 6, section 1, quote 1, table 5, end 1. ' +
  'A longer bullets array is stored as consecutive slides of that same layout, in the original order. Do not drop items to fit one page. ' +
  'setTextBody accepts elementId, paragraphs:[{runs:[{text:"..."}]}] and optional stylePolicy. Use it to fill an empty text box, and do not include expectedText. ' +
  'replaceText.expectedText must be the exact current non-empty text. ' +
  'Use capabilities to read the current command and template guides.';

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
  compose: 'Apply an explicit atomic bulk composition plan. ' + DOCX_AUTHORING_GUIDANCE,
  confirm: 'Apply a stored proposal after the human reviewer has accepted that exact proposal.',
  create:
    OFFICE_CREATE_GUIDANCE +
    ' ' +
    'Create a document with an explicit format (docx, xlsx, pptx, markdown, text or code). title sets the filename stem. For DOCX, optional plan {kind:"docx",title,blocks:[{type:"paragraph",text}]} saves the complete initial body atomically. Otherwise write the body with compose or transact after creation. ' +
    DOCX_AUTHORING_GUIDANCE,
  export: 'Publish the exact current document as a downloadable platform attachment.',
  generatepage:
    'Generate EXACTLY ONE PPTX slide into the current presentation using the latest saved outline.',
  inspect:
    'Read an existing working document by its observed documentId. Optional targetVersion reads that exact saved revision; omitting it reads the current head.',
  listproposals: 'List immutable proposals and candidate inspect views for human review.',
  open: 'Import an owner-authorized platform attachment into the document authority (import only).',
  propose:
    'Create a preview proposal ONLY when the user explicitly requests a preview or suggestions.',
  reject: 'Reject a pending proposal.',
  render:
    'Read a native preview. PPT returns vector slides and PDF returns original bytes. For a DOCX embedded PNG/JPEG, first inspect its blocks[].images, then pass target:{blockId,imageId}; this requires whole-document read authority and cannot expand a selected-text grant. The returned protected attachment preserves the original image bytes. Optional targetVersion pins a saved revision and cannot be combined with theme/commands preview.',
  startgeneration:
    'Start a visible, resumable page-by-page PPTX generation workflow. DOCX uses create and transact.',
  transact: 'Apply an atomic format-specific command batch to the current document.',
  undo: 'Undo the latest document change without deleting history.',
  updateoutline: 'Edit the current generation outline without rewriting finished pages.'
};

export const OFFICE_TOOLS: OfficeTool[] = OPERATIONS.map((name) => ({
  name,
  description: DESCRIPTIONS[name],
  mutation: !['capabilities', 'inspect', 'render', 'listproposals'].includes(name)
}));
