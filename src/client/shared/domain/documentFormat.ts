import { type DocumentFormat } from '@keeco/shared/api/types/office';

export function isSourceDocumentFormat(format?: DocumentFormat): boolean {
  return format === 'markdown' || format === 'text' || format === 'code';
}

const OFFICE_FORMAT_ALIASES: Record<string, DocumentFormat> = {
  pptx: 'pptx',
  ppt: 'pptx',
  pptm: 'pptx',
  ppsx: 'pptx',
  ppsm: 'pptx',
  potx: 'pptx',
  potm: 'pptx',
  pot: 'pptx',
  docx: 'docx',
  doc: 'docx',
  docm: 'docx',
  dotx: 'docx',
  dotm: 'docx',
  dot: 'docx',
  xlsx: 'xlsx',
  xls: 'xlsx',
  xlsm: 'xlsx',
  xltx: 'xlsx',
  xltm: 'xlsx',
  xlt: 'xlsx',
  pdf: 'pdf',
  md: 'markdown',
  markdown: 'markdown',
  text: 'text',
  txt: 'text',
  code: 'code',
  go: 'code',
  ts: 'code',
  tsx: 'code',
  js: 'code',
  jsx: 'code',
  mjs: 'code',
  cjs: 'code',
  py: 'code',
  java: 'code',
  sql: 'code',
  sh: 'code',
  bash: 'code',
  zsh: 'code',
  fish: 'code',
  ps1: 'code',
  bat: 'code',
  cmd: 'code',
  rs: 'code',
  c: 'code',
  h: 'code',
  cc: 'code',
  cpp: 'code',
  hpp: 'code',
  cs: 'code',
  rb: 'code',
  php: 'code',
  swift: 'code',
  kt: 'code',
  kts: 'code',
  scala: 'code',
  lua: 'code',
  r: 'code'
};

/** Map a filename or engine hint — including legacy OLE aliases — onto the
 * native editable format. Unknown hints stay undefined so callers can fall back. */
export function resolveOfficeDocumentFormat(
  ...hints: Array<string | undefined>
): DocumentFormat | undefined {
  for (const hint of hints) {
    const key = hint?.split(/[./]/).filter(Boolean).at(-1)?.toLowerCase();
    if (key && OFFICE_FORMAT_ALIASES[key]) return OFFICE_FORMAT_ALIASES[key];
  }
  return undefined;
}
