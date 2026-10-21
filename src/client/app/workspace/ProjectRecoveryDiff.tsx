import { useMemo } from 'react';
import { parseDiffFromFile } from '@pierre/diffs';
import { FileDiff } from '@pierre/diffs/react';
import { useThemeRevision } from '@keeco/components/basic/useThemeRevision';

export default function ProjectRecoveryDiff({
  path,
  current,
  execution
}: {
  path: string;
  current: string | null;
  execution: string;
}) {
  useThemeRevision();
  const fileDiff = useMemo(
    () =>
      parseDiffFromFile(current === null ? null : { name: `项目/${path}`, contents: current }, {
        name: `执行结果/${path}`,
        contents: execution
      }),
    [path, current, execution]
  );
  return (
    <FileDiff
      fileDiff={fileDiff}
      disableWorkerPool
      options={{
        diffStyle: 'split',
        overflow: 'scroll',
        themeType: document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light',
        preferredHighlighter: 'shiki-wasm',
        hunkSeparators: 'simple'
      }}
    />
  );
}
