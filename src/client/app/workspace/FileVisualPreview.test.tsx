import { Blob as NodeBlob } from 'node:buffer';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FileVisualPreview, parseDelimitedText } from './FileVisualPreview';
import { FilePreviewDialog } from './FilePreviewDialog';
vi.mock('../../shared/agent/OfficePreview', () => ({
  OfficePreviewSurface: () => <div>Office</div>
}));
const readBlob = vi.hoisted(() => vi.fn());
vi.mock('../../shared/api/agentAttachments', () => ({ readAgentAttachmentBlob: readBlob }));
beforeEach(() => {
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('renders SVG as an image and releases the object URL', async () => {
  const failure = vi.fn();
  const view = render(
    <FileVisualPreview
      name="preview.svg"
      mediaType="image/svg+xml"
      sizeBytes={80}
      loadBlob={vi.fn().mockResolvedValue(new Blob(['<svg><script>alert(1)</script></svg>']))}
      onFailure={failure}
    />
  );
  const image = await screen.findByRole('img', { name: 'preview.svg' });
  expect(image.getAttribute('src')).toBe('blob:preview');
  expect(document.querySelector('.file-visual-canvas script')).toBeNull();
  fireEvent.error(image);
  expect(failure).toHaveBeenCalledWith(expect.stringContaining('无法渲染'));
  view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});
it('renders HTML in an isolated frame and Markdown without raw HTML execution', async () => {
  const blob = { size: 80, text: async () => '<h1>Chart</h1><script>window.run=1</script>' };
  const view = render(
    <FileVisualPreview
      name="chart.html"
      mediaType="text/html"
      sizeBytes={80}
      loadBlob={vi.fn().mockResolvedValue(blob)}
      onFailure={vi.fn()}
    />
  );
  const frame = await screen.findByTitle('网页预览：chart.html');
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  expect(frame.getAttribute('srcdoc')).toContain("connect-src 'none'");
  view.unmount();
  render(
    <FileVisualPreview
      name="notes.md"
      mediaType="text/markdown"
      sizeBytes={80}
      loadBlob={vi
        .fn()
        .mockResolvedValue({ size: 80, text: async () => '# Notes\n<script>alert(1)</script>' })}
      onFailure={vi.fn()}
    />
  );
  expect(await screen.findByRole('heading', { name: 'Notes' })).toBeTruthy();
  expect(document.querySelector('.file-visual-markdown script')).toBeNull();
});
it('keeps unknown formats in a small failure dialog without reading bytes or showing a download landing page', () => {
  render(
    <FilePreviewDialog
      entry={{
        id: 'file',
        kind: 'attachment',
        name: 'archive.zip',
        mediaType: 'application/zip',
        sizeBytes: 4,
        updatedAt: '',
        version: null
      }}
      onClose={vi.fn()}
      registerCloseGuard={vi.fn()}
    />
  );
  expect(screen.getByRole('dialog', { name: '无法渲染' })).toBeTruthy();
  expect(screen.queryByText('此格式暂不支持在线预览，可下载后打开。')).toBeNull();
  expect(readBlob).not.toHaveBeenCalled();
});
it('reports large files before loading and handles quoted CSV cells and multiline values', async () => {
  const failure = vi.fn(),
    load = vi.fn();
  render(
    <FileVisualPreview
      name="large.json"
      mediaType="application/json"
      sizeBytes={100 * 1024 * 1024}
      loadBlob={load}
      onFailure={failure}
    />
  );
  await waitFor(() => expect(failure).toHaveBeenCalled());
  expect(load).not.toHaveBeenCalled();
  expect(parseDelimitedText('name,value\r\n"a,b","one\ntwo"\r\nlast,"say ""hi"""')).toEqual([
    ['name', 'value'],
    ['a,b', 'one\ntwo'],
    ['last', 'say "hi"']
  ]);
});

it('renders a stored Markdown document without depending on the office or attachment service', async () => {
  vi.stubGlobal('Blob', NodeBlob);
  try {
    render(
      <FilePreviewDialog
        entry={{
          id: 'source',
          kind: 'document',
          name: 'note.md',
          mediaType: 'text/markdown',
          sizeBytes: 10,
          version: 1,
          updatedAt: '',
          preview: '# My note'
        }}
        onClose={vi.fn()}
        registerCloseGuard={vi.fn()}
      />
    );
    expect(await screen.findByRole('heading', { name: 'My note' })).toBeTruthy();
    expect(readBlob).not.toHaveBeenCalled();
    expect(screen.queryByText('Office')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
