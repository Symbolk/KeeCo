import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeCodeEditor } from './OfficeCodeEditor';
const editor = vi.hoisted(() => ({
  getModel: () => ({
    getPositionAt: (offset: number) => ({
      lineNumber: Math.floor(offset / 10) + 1,
      column: (offset % 10) + 1
    })
  }),
  revealRangeInCenter: vi.fn(),
  focus: vi.fn(),
  setSelection: vi.fn(),
  getSelection: () => ({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 }),
  onDidChangeCursorSelection: () => ({ dispose: vi.fn() })
}));
vi.mock('@keeco/components/advanced/CodeEditor', async () => {
  const { useEffect } = await import('react');
  return {
    default: ({ onMount }: { onMount: (instance: typeof editor) => void }) => {
      useEffect(() => {
        onMount(editor);
      }, []);
      return null;
    }
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('reveals a hovered source range without changing selection or focus, then focuses an explicit click', async () => {
  const props = {
    documentId: 'source',
    version: 1,
    windowStart: 0,
    name: 'source.txt',
    value: 'source',
    readOnly: false,
    onChange: vi.fn(),
    onSelection: vi.fn()
  };
  const mounted = render(
    <OfficeCodeEditor {...props} previewRange={{ start: 22, end: 35, sequence: 1 }} />
  );
  await waitFor(() =>
    expect(editor.revealRangeInCenter).toHaveBeenCalledWith({
      startLineNumber: 3,
      startColumn: 3,
      endLineNumber: 4,
      endColumn: 6
    })
  );
  expect(editor.focus).not.toHaveBeenCalled();
  expect(editor.setSelection).not.toHaveBeenCalled();
  mounted.rerender(
    <OfficeCodeEditor {...props} focusRange={{ start: 22, end: 35, sequence: 2 }} />
  );
  await waitFor(() => expect(editor.focus).toHaveBeenCalledOnce());
  expect(editor.setSelection).toHaveBeenCalledWith({
    startLineNumber: 3,
    startColumn: 3,
    endLineNumber: 4,
    endColumn: 6
  });
});
