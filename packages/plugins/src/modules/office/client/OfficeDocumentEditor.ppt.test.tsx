import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  return {
    ...actual,
    // Clickable page buttons stand in for the filmstrip so tests can drive
    // slide switches through the same onSelect contract.
    OfficeSlideThumbnails: ({
      slides,
      onSelect
    }: {
      slides: { slideId: string }[];
      onSelect: (index: number) => void;
    }) => (
      <div>
        {slides.map((slide, index) => (
          <button key={slide.slideId} onClick={() => onSelect(index)}>
            第 {index + 1} 页
          </button>
        ))}
      </div>
    )
  };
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
    expect(screen.getByRole('button', { name: '查看保存记录' }).getAttribute('title')).toContain(
      '#2'
    )
  );
  expect(screen.getByTestId('ppt-canvas').textContent).toContain('first');
  expect(screen.queryByText('正在渲染幻灯片…')).toBeNull();

  await act(async () => finishRender({ ...current, result: { svg: '<svg id="second" />' } }));
  await waitFor(() => expect(screen.getByTestId('ppt-canvas').textContent).toContain('second'));
});

it('keeps the slides surface mounted while switching to another slide (#79)', async () => {
  const slides = [
    { slideId: 'slide-1', elements: [] },
    { slideId: 'slide-2', elements: [] }
  ];
  current = { ...version(1), result: { inspect: { kind: 'pptx', slides } } };
  let finishSecondRender!: (value: OfficeDocument) => void;
  const secondRender = new Promise<OfficeDocument>((resolve) => {
    finishSecondRender = resolve;
  });
  vi.mocked(invokeOffice).mockImplementation(async (operation, input) => {
    if (operation === 'render')
      return input.slideId === 'slide-2'
        ? secondRender
        : { ...current, result: { svg: '<svg id="first" />' } };
    return current;
  });
  render(<OfficeDocumentEditor documentId="deck" name="流畅编辑.pptx" onClose={() => {}} />);
  expect((await screen.findByTestId('ppt-canvas')).textContent).toContain('first');

  fireEvent.click(screen.getByRole('button', { name: '第 2 页' }));

  // The surface stays mounted on the previous page instead of swapping to a
  // window-wide spinner, so the portal toolbar never unmounts.
  expect(screen.getByTestId('ppt-canvas').textContent).toContain('first');
  expect(screen.queryByText('正在渲染幻灯片…')).toBeNull();

  await act(async () => finishSecondRender({ ...current, result: { svg: '<svg id="second" />' } }));
  await waitFor(() => expect(screen.getByTestId('ppt-canvas').textContent).toContain('second'));
});

it('keeps the slides surface mounted while the current slide is deleted (#79)', async () => {
  current = {
    ...version(1),
    result: {
      inspect: {
        kind: 'pptx',
        slides: [
          { slideId: 'slide-1', elements: [] },
          { slideId: 'slide-2', elements: [] }
        ]
      }
    }
  };
  let finishSecondRender!: (value: OfficeDocument) => void;
  const secondRender = new Promise<OfficeDocument>((resolve) => {
    finishSecondRender = resolve;
  });
  vi.mocked(invokeOffice).mockImplementation(async (operation, input) => {
    if (operation === 'render')
      return input.slideId === 'slide-2'
        ? secondRender
        : { ...current, result: { svg: '<svg id="first" />' } };
    return current;
  });
  render(<OfficeDocumentEditor documentId="deck" name="流畅编辑.pptx" onClose={() => {}} />);
  expect((await screen.findByTestId('ppt-canvas')).textContent).toContain('first');

  // Deleting the current page lands a revision where slide-1 no longer
  // exists; the cursor falls through to the neighbour, whose render is slow.
  current = {
    ...version(2),
    result: { inspect: { kind: 'pptx', slides: [{ slideId: 'slide-2', elements: [] }] } }
  };
  act(() => {
    window.dispatchEvent(
      new CustomEvent('office-document-updated', { detail: { documentId: 'deck', version: 2 } })
    );
  });

  // The filmstrip shrinks to one page once the revision lands; only then is
  // the intermediate stage state observable.
  await waitFor(() => expect(screen.queryByRole('button', { name: '第 2 页' })).toBeNull());

  // The stage keeps the deleted page's snapshot mounted; the toolbar never
  // unmounts to a window-wide spinner while the neighbour renders.
  expect(screen.getByTestId('ppt-canvas').textContent).toContain('first');
  expect(screen.queryByText('正在渲染幻灯片…')).toBeNull();

  await act(async () => finishSecondRender({ ...current, result: { svg: '<svg id="second" />' } }));
  await waitFor(() => expect(screen.getByTestId('ppt-canvas').textContent).toContain('second'));
});

it('moves between slides with bare arrow keys before any click (#88)', async () => {
  const slides = [
    { slideId: 'slide-1', elements: [] },
    { slideId: 'slide-2', elements: [] }
  ];
  current = { ...version(1), result: { inspect: { kind: 'pptx', slides } } };
  vi.mocked(invokeOffice).mockImplementation(async (operation, input) => {
    if (operation === 'render')
      return { ...current, result: { svg: `<svg id="${input.slideId}" />` } };
    return current;
  });
  render(<OfficeDocumentEditor documentId="deck" name="流畅编辑.pptx" onClose={() => {}} />);
  expect((await screen.findByTestId('ppt-canvas')).textContent).toContain('slide-1');

  // A freshly opened deck leaves focus on <body>: no thumbnail is focused, so
  // bare arrows must still move the slide cursor.
  fireEvent.keyDown(document.body, { key: 'ArrowDown' });
  await waitFor(() =>
    expect(document.querySelector('.office-slide-position')?.textContent).toContain('2 / 2')
  );
  await waitFor(() => expect(screen.getByTestId('ppt-canvas').textContent).toContain('slide-2'));

  // ArrowUp climbs back; the edges keep the key's native meaning.
  fireEvent.keyDown(document.body, { key: 'ArrowUp' });
  await waitFor(() =>
    expect(document.querySelector('.office-slide-position')?.textContent).toContain('1 / 2')
  );
});
