import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { SessionTab } from './useWorkspaceTabs';

/** Display decorations must not hide a resource's authoritative filename. */
export function workspaceTabFileName(tab: SessionTab) {
  const suffix =
    tab.kind === 'artifact' ? interfaceCopy(' · 快照 {{v0}}', { v0: tab.versionRef }) : '';
  return tab.kind === 'document'
    ? tab.file.name
    : tab.kind === 'file'
      ? tab.entry.name
      : tab.kind === 'project-file'
        ? tab.path
        : suffix && tab.title.endsWith(suffix)
          ? tab.title.slice(0, -suffix.length)
          : tab.title;
}

export function workspaceTabFileType(tab: SessionTab) {
  const name = workspaceTabFileName(tab);
  if (/\.(xlsx?|csv)$/i.test(name)) return 'sheet';
  if (/\.pptx?$/i.test(name)) return 'slides';
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.docx?$/i.test(name)) return 'word';
}
