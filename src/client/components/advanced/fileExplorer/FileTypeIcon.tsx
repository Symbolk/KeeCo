import {
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Music,
  Presentation,
  Video
} from 'lucide-react';

/** File names describe their presentation, never their storage identity. */
export function FileTypeIcon({
  name,
  folder = false,
  expanded = false
}: {
  name: string;
  folder?: boolean;
  expanded?: boolean;
}) {
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  const [Icon, type] = folder
    ? ([expanded ? FolderOpen : Folder, 'folder'] as const)
    : /^(xlsx?|csv|ods)$/.test(extension)
      ? ([FileSpreadsheet, 'sheet'] as const)
      : /^(pptx?|odp)$/.test(extension)
        ? ([Presentation, 'slides'] as const)
        : /^(docx?|odt|rtf|pdf|md|txt)$/.test(extension)
          ? ([FileText, 'document'] as const)
          : /^(png|jpe?g|gif|webp|svg|ico|avif)$/.test(extension)
            ? ([FileImage, 'image'] as const)
            : /^(jsonc?|ya?ml|toml|xml)$/.test(extension)
              ? ([FileJson, 'config'] as const)
              : /^(tsx?|jsx?|py|rs|go|java|kt|swift|c|cpp|h|cs|sh|css|html|vue|svelte|sql)$/.test(
                    extension
                  )
                ? ([FileCode2, 'code'] as const)
                : /^(zip|tar|gz|7z|rar)$/.test(extension)
                  ? ([FileArchive, 'archive'] as const)
                  : /^(mp3|wav|ogg|m4a|flac)$/.test(extension)
                    ? ([Music, 'audio'] as const)
                    : /^(mp4|mov|webm|mkv)$/.test(extension)
                      ? ([Video, 'video'] as const)
                      : ([File, 'file'] as const);
  return (
    <Icon
      className="file-type-icon"
      data-file-type={type}
      size={16}
      strokeWidth={1.6}
      aria-hidden
    />
  );
}
