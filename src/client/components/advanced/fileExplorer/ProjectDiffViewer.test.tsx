import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { FileDiffMetadata, FileDiffOptions } from '@pierre/diffs';
import { ProjectDiffViewer } from './ProjectDiffViewer';
afterEach(cleanup);
vi.mock('@pierre/diffs/react', () => ({
  Virtualizer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FileDiff: ({
    fileDiff,
    options
  }: {
    fileDiff: FileDiffMetadata;
    options: FileDiffOptions<undefined, undefined>;
  }) => (
    <pre aria-label={options.diffStyle === 'split' ? '并排差异' : '内联差异'}>
      {fileDiff.additionLines.join('').trimEnd()}
    </pre>
  )
}));

it('parses the actual patch and changes renderer layout while preserving source and truncation', async () => {
  render(
    <ProjectDiffViewer
      truncated
      patch={
        'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+<script>new</script>\n'
      }
    />
  );
  expect(await screen.findByLabelText('内联差异', {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.getByText(/当前内容不完整/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '并排查看' }));
  expect(screen.getByLabelText('并排差异')).toBeTruthy();
  expect(screen.getByText('<script>new</script>')).toBeTruthy();
  expect(document.querySelector('.project-diff script')).toBeNull();
}, 10000);

it('renders quoted file paths from actual untracked file responses', async () => {
  render(
    <ProjectDiffViewer
      patch={
        'diff --git "a/src/示例.ts" "b/src/示例.ts"\n未跟踪文件（与空内容比较）\n--- /dev/null\n+++ "b/src/示例.ts"\n@@ -0,0 +1,1 @@\n+export const value = 1;\n'
      }
    />
  );
  expect((await screen.findByLabelText('内联差异')).textContent).toBe('export const value = 1;');
});
