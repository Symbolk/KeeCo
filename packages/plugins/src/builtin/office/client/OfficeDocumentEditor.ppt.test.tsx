import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invokeOffice } from '@keeco/plugins/builtin/office/client/api/office';
import { type OfficeDocument } from '@keeco/shared/api/types/office';
import { OfficeDocumentEditor } from './OfficeDocumentEditor';

vi.mock('@keeco/plugins/builtin/office/client/api/office', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@keeco/plugins/builtin/office/client/api/office')>();
  return {
    ...actual,
    invokeOffice: vi.fn(),
    fetchOfficeCapabilities: vi.fn(async () => ({})),
    listOfficeProposals: vi.fn(async () => [])
  };
});
vi.mock('./OfficePptEditor', () => ({
  OfficePptEditor: ({ svg }: { svg: string }) => <div data-testid="ppt-canvas">{svg}</div>
}));
vi.mock('./OfficeSlideThumbnails', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./OfficeSlideThumbnails')>();
  return { ...actual, OfficeSlideThumbnails: () => null };
});

const slide = { slideId: 'slide-1', elements: [] };
const version = (revision: number): OfficeDocument => ({
  documentId: 'deck',
  name: '流畅编辑.pptx',
  version: revision,
  digest: String(revision).repeat(64),
  format: 'pptx',
  result: { inspect: { kind: 'pptx', slides: [slide] } }
});
let current = version(1);

beforeEach(() => {
  current = version(1);
  vi.clearAllMocks();
});
afterEach(cleanup);

it('keeps the previous slide canvas mounted while a newer revision renders', async () => {
  let finishRender!: (value: OfficeDocument) => void;
  const newerRender = new Promise<OfficeDocument>((resolve) => {
    finishRender = resolve;
  });
  vi.mocked(invokeOffice).mockImplementation(async (operation) => {
    if (operation === 'render')
      return current.version === 1
        ? { ...current, result: { svg: '<svg id="first" />' } }
        : newerRender;
    return current;
  });
  render(<OfficeDocumentEditor documentId="deck" name="流畅编辑.pptx" onClose={() => {}} />);
  expect((await screen.findByTestId('ppt-canvas')).textContent).toContain('first');

  current = version(2);
  act(() => {
    window.dispatchEvent(
      new CustomEvent('office-document-updated', { detail: { documentId: 'deck', version: 2 } })
    );
  });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '查看文档版本' }).getAttribute('title')).toContain(
      'v2'
    )
  );
  expect(screen.getByTestId('ppt-canvas').textContent).toContain('first');
  expect(screen.queryByText('正在渲染幻灯片…')).toBeNull();

  await act(async () => finishRender({ ...current, result: { svg: '<svg id="second" />' } }));
  await waitFor(() => expect(screen.getByTestId('ppt-canvas').textContent).toContain('second'));
});
