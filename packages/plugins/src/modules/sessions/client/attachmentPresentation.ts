import { resolveOfficeDocumentFormat } from '@keeco/shared/domain/documentFormat';
import { type DocumentFormat } from '@keeco/shared/api/types/office';
import type { AgentAttachmentView } from '@keeco/shared/api/types';

const OFFICE_MEDIA_TYPES: Record<string, DocumentFormat> = {
  'application/pdf': 'pdf',
  'application/msword': 'docx',
  'application/vnd.ms-word': 'docx',
  'application/vnd.ms-word.document.macroenabled.12': 'docx',
  'application/vnd.ms-word.template.macroenabled.12': 'docx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template': 'docx',
  'application/vnd.ms-excel': 'xlsx',
  'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsx',
  'application/vnd.ms-excel.template.macroenabled.12': 'xlsx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template': 'xlsx',
  'application/vnd.ms-powerpoint': 'pptx',
  'application/vnd.ms-powerpoint.presentation.macroenabled.12': 'pptx',
  'application/vnd.ms-powerpoint.slideshow.macroenabled.12': 'pptx',
  'application/vnd.ms-powerpoint.template.macroenabled.12': 'pptx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow': 'pptx',
  'application/vnd.openxmlformats-officedocument.presentationml.template': 'pptx'
};

export function attachmentDisplayName(
  file: Partial<Pick<AgentAttachmentView, 'name' | 'preview' | 'content'>> | undefined,
  fallback: string
): string {
  const name = file?.name || fallback.replace(/^下载\s*/u, '').trim() || '生成文件';
  if (/^office-[a-f0-9]+\.pptx$/i.test(name)) {
    const title = (file?.preview || file?.content || '')
      .split('\n')
      .map((line) => line.replace(/^#+\s*/, '').trim())
      .find(Boolean);
    if (title && title.length <= 100 && !/^\[|^slide\s*\d|^幻灯片\s*\d/i.test(title))
      return `${[...title].map((char) => (char.charCodeAt(0) < 32 || /[\\/:*?"<>|]/.test(char) ? ' ' : char)).join('')}.pptx`;
    return '演示文稿.pptx';
  }
  return name;
}

/** Client-side format detection: extension first, media type as backup.
 * Legacy OLE aliases (.doc/.xls/.ppt and macro-enabled OOXML) open as the
 * native editable format after the runtime upgrades them. */
export function documentFormatOf(name: string, mediaType?: string): DocumentFormat | 'other' {
  const fromName = resolveOfficeDocumentFormat(name);
  if (fromName) return fromName;
  const type = mediaType?.trim().toLowerCase();
  if (type && OFFICE_MEDIA_TYPES[type]) return OFFICE_MEDIA_TYPES[type];
  return resolveOfficeDocumentFormat(type) ?? 'other';
}

export function isPreviewableFormat(format: DocumentFormat | 'other'): format is DocumentFormat {
  return format !== 'other';
}
