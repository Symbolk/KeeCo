import type { SessionTab } from './useWorkspaceTabs';

/** Display decorations must not hide a resource's file type. */
export function workspaceTabFileType(tab: SessionTab) {
  const suffix = tab.kind === 'artifact' ? ` · 快照 ${tab.versionRef}` : '';
  const name =
    tab.kind === 'document'
      ? tab.file.name
      : tab.kind === 'file'
        ? tab.entry.name
        : tab.kind === 'project-file'
          ? tab.path
          : suffix && tab.title.endsWith(suffix)
            ? tab.title.slice(0, -suffix.length)
            : tab.title;
  if (/\.(xlsx?|csv)$/i.test(name)) return 'sheet';
  if (/\.pptx?$/i.test(name)) return 'slides';
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.docx?$/i.test(name)) return 'word';
}
