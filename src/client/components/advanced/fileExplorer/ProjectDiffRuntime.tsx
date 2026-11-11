import { useMemo } from 'react';
import { parsePatchFiles, type FileDiffOptions } from '@pierre/diffs';
import { FileDiff, Virtualizer } from '@pierre/diffs/react';
import { useThemeRevision } from '@keeco/components/basic/useThemeRevision';

export default function ProjectDiffRuntime({
  patch,
  split,
  wrap
}: {
  patch: string;
  split: boolean;
  wrap: boolean;
}) {
  useThemeRevision();
  const dark = globalThis.document.documentElement.classList.contains('theme-dark');
  const options = useMemo<FileDiffOptions<undefined, undefined>>(
    () => ({
      diffStyle: split ? 'split' : 'unified',
      overflow: wrap ? 'wrap' : 'scroll',
      themeType: dark ? 'dark' : 'light',
      preferredHighlighter: 'shiki-wasm',
      hunkSeparators: 'simple',
      lineDiffType: 'word-alt',
      maxLineDiffLength: 1000,
      tokenizeMaxLineLength: 1000,
      diffIndicators: 'classic'
    }),
    [split, wrap, dark]
  );
  const sections = useMemo(
    () =>
      patch
        .split(/(?=^diff --(?:git|cc|combined) )/m)
        .filter(Boolean)
        .map((source) => {
          try {
            const files = parsePatchFiles(source, undefined, true).flatMap((part) => part.files);
            // Binary, metadata-only and incomplete patches retain their actual source.
            return {
              source,
              files: files.length && files.every((file) => file.hunks.length) ? files : []
            };
          } catch {
            return { source, files: [] };
          }
        }),
    [patch]
  );
  return (
    <Virtualizer className="project-diff-viewport" contentClassName="project-diff-content">
      {sections.map(({ source, files }, index) =>
        files.length ? (
          files.map((file, fileIndex) => (
            <FileDiff
              key={`${index}:${fileIndex}`}
              fileDiff={file}
              options={options}
              disableWorkerPool
              className="project-diff-renderer"
            />
          ))
        ) : (
          <pre key={index} className="project-diff-raw">
            {source}
          </pre>
        )
      )}
    </Virtualizer>
  );
}
