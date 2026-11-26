import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeWordBookmarkDialog, validWordBookmarkName } from './OfficeWordBookmark';
import type { OfficeSession } from './useOfficeSession';

afterEach(cleanup);

function sessionWith(text: string) {
  return {
    values: {},
    staged: {},
    run: vi.fn(async () => true),
    stage: vi.fn(),
    document: {
      documentId: 'word',
      result: {
        inspect: {
          blocks: [{ blockId: 'p1', type: 'paragraph', text, editable: true }]
        }
      }
    }
  } as unknown as OfficeSession;
}

const selection = { blockId: 'p1', start: 1, count: 2, paragraphText: '标题内容' };

it('accepts Word-safe bookmark names and rejects the rest', () => {
  expect(validWordBookmarkName('Section1')).toBe(true);
  expect(validWordBookmarkName('_章节')).toBe(true);
  expect(validWordBookmarkName('1abc')).toBe(false);
  expect(validWordBookmarkName('has space')).toBe(false);
  expect(validWordBookmarkName('a'.repeat(41))).toBe(false);
});

it('inserts a bookmark over the selected range and closes with that range', async () => {
  const session = sessionWith('标题内容');
  const onClose = vi.fn();
  render(
    <OfficeWordBookmarkDialog
      session={session}
      selection={selection}
      locked={false}
      onClose={onClose}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '插入书签' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '书签名称' }), {
    target: { value: 'Section1' }
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '插入' }));
  expect(session.run).toHaveBeenCalledWith('transact', {
    commands: [
      {
        type: 'setBookmark',
        blockId: 'p1',
        start: 1,
        count: 2,
        expectedText: '题内',
        name: 'Section1'
      }
    ]
  });
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledWith({ start: 1, count: 2 }));
});

it('rejects an invalid name before running a transaction', async () => {
  const session = sessionWith('标题内容');
  render(
    <OfficeWordBookmarkDialog
      session={session}
      selection={selection}
      locked={false}
      onClose={() => {}}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '插入书签' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '书签名称' }), {
    target: { value: '1bad' }
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '插入' }));
  expect(await within(dialog).findByRole('alert')).toBeTruthy();
  expect(session.run).not.toHaveBeenCalled();
});

it('refuses to bookmark a paragraph that changed under the dialog', async () => {
  const session = sessionWith('已修改内容');
  render(
    <OfficeWordBookmarkDialog
      session={session}
      selection={selection}
      locked={false}
      onClose={() => {}}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '插入书签' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '书签名称' }), {
    target: { value: 'Section1' }
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '插入' }));
  expect(await within(dialog).findByRole('alert')).toBeTruthy();
  expect(session.run).not.toHaveBeenCalled();
});
