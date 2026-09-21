/** The 16 first-party Office tools (P14-5b), with faithful one-line tool
 *  contracts from runtime/mcpserver/server.go. Schemas are exact per op. */
import { OPERATIONS } from './arguments.js';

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
    'Create a native PPTX. Markdown/plain-text/code and other formats arrive with later engines.',
  export: 'Publish the exact current document as a downloadable platform attachment.',
  generatepage:
    'Generate EXACTLY ONE page into the current document using the latest saved outline.',
  inspect: 'Read an existing working document by its observed documentId.',
  listproposals: 'List immutable proposals and candidate inspect views for human review.',
  open: 'Import an owner-authorized platform attachment into the document authority (import only).',
  propose:
    'Create a preview proposal ONLY when the user explicitly requests a preview or suggestions.',
  reject: 'Reject a pending proposal.',
  render: 'Render a high-fidelity-vector preview from the same OOXML tree.',
  startgeneration: 'Start a visible, resumable page-by-page Office generation workflow.',
  transact: 'Apply an atomic format-specific command batch to the current document.',
  undo: 'Undo the latest document change without deleting history.',
  updateoutline: 'Edit the current generation outline without rewriting finished pages.'
};

export const OFFICE_TOOLS: OfficeTool[] = OPERATIONS.map((name) => ({
  name,
  description: DESCRIPTIONS[name],
  mutation: !['capabilities', 'inspect', 'render', 'listproposals'].includes(name)
}));
