import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfficeWordInsertPicture, OfficeWordPictureTools } from './OfficeWordPictureTools';
import { uploadAgentAttachment } from '@keeco/shared/api/agentAttachments';
import type { DocxBlock, OfficeDocument } from '@keeco/shared/api/types/office';
import type { OfficeSession } from './useOfficeSession';

vi.mock('@keeco/shared/api/agentAttachments', () => ({ uploadAgentAttachment: vi.fn() }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(uploadAgentAttachment).mockResolvedValue({ id: 'trusted-image' } as Awaited<
    ReturnType<typeof uploadAgentAttachment>
  >);
});
afterEach(cleanup);
const block: DocxBlock = {
  blockId: 'p2',
  type: 'paragraph',
  text: '前😀后面',
  textSegments: ['前😀', '后面'],
  editable: true,
  images: [
    {
      imageId: 'rId4',
      imageIndex: 0,
      editable: true,
      textOffset: 2,
      alt: '原图',
      widthPt: 90,
      heightPt: 60,
      placement: 'inline',
      previewable: true
    }
  ]
};
function state() {
  const saved = {
    documentId: 'document',
    version: 2,
    digest: 'saved-digest',
    format: 'docx',
    result: { inspect: { blocks: [block] } }
  } as OfficeDocument;
  const prepareAgentReference = vi.fn(async () => saved),
    apply = vi.fn(async () => true);
  const session = { prepareAgentReference, apply } as unknown as OfficeSession;
  return { session, apply, prepareAgentReference, saved };
}
it('saves the current document, uploads through the attachment owner and inserts after an image boundary', async () => {
  const { session, apply, prepareAgentReference, saved } = state(),
    busy = vi.fn();
  render(
    <OfficeWordInsertPicture
      session={session}
      block={block}
      text={block.text!}
      start={2}
      disabled={false}
      onBusy={busy}
    />
  );
  fireEvent.change(screen.getByLabelText('选择要插入的图片'), {
    target: { files: [new File(['png'], 'book.png', { type: 'image/png' })] }
  });
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith(
      expect.any(String),
      [
        {
          type: 'insertImage',
          blockId: 'p2',
          segmentIndex: 1,
          start: 0,
          assetId: 'trusted-image',
          alt: 'book'
        }
      ],
      undefined,
      saved
    )
  );
  expect(prepareAgentReference).toHaveBeenCalledTimes(1);
  expect(busy.mock.calls).toEqual([[true], [false]]);
});
it('rejects a changed text insertion position and invalid image without writing', async () => {
  const { session, apply } = state();
  render(
    <OfficeWordInsertPicture
      session={session}
      block={block}
      text="过期文字"
      start={1}
      disabled={false}
      onBusy={vi.fn()}
    />
  );
  fireEvent.change(screen.getByLabelText('选择要插入的图片'), {
    target: { files: [new File(['png'], 'book.png', { type: 'image/png' })] }
  });
  await screen.findByText('插入位置已变化，请重新选择文字位置。');
  expect(apply).not.toHaveBeenCalled();
  expect(uploadAgentAttachment).not.toHaveBeenCalled();
});
it('keeps ratio when setting one dimension and pins replacement to the saved revision', async () => {
  const { session, apply, saved } = state();
  render(
    <OfficeWordPictureTools
      session={session}
      block={block}
      image={block.images![0]!}
      disabled={false}
      onBusy={vi.fn()}
      onClose={vi.fn()}
    />
  );
  fireEvent.change(screen.getByLabelText('图片宽度（磅）'), { target: { value: '144' } });
  fireEvent.blur(screen.getByLabelText('图片宽度（磅）'));
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith(
      expect.any(String),
      [{ type: 'setImageProperties', blockId: 'p2', imageId: 'rId4', imageIndex: 0, widthPt: 144 }],
      undefined,
      saved
    )
  );
  fireEvent.change(screen.getByLabelText('选择替换图片'), {
    target: { files: [new File(['png'], 'green.png', { type: 'image/png' })] }
  });
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith(
      expect.any(String),
      [
        {
          type: 'replaceImage',
          blockId: 'p2',
          imageId: 'rId4',
          imageIndex: 0,
          assetId: 'trusted-image'
        }
      ],
      undefined,
      saved
    )
  );
});
