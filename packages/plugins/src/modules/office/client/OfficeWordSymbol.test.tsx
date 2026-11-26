import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfficeWordSymbolDialog, validSymbolGlyph } from './OfficeWordSymbol';
import type { OfficeSession } from './useOfficeSession';

afterEach(cleanup);

const block = {
  blockId: 'p1',
  type: 'paragraph' as const,
  text: 'Hello',
  editable: true
};

const sessionOf = (run: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(true)) =>
  ({
    values: {},
    staged: {},
    run,
    stage: vi.fn(),
    document: { documentId: 'word', result: { inspect: { blocks: [block] } } }
  }) as unknown as OfficeSession;

const selection = { blockId: 'p1', start: 5, count: 0, paragraphText: 'Hello' };

describe('validSymbolGlyph', () => {
  it('accepts exactly one printable scalar', () => {
    expect(validSymbolGlyph('©')).toBe(true);
    expect(validSymbolGlyph('→')).toBe(true);
    expect(validSymbolGlyph('😀')).toBe(true);
  });

  it('rejects empty, multi-character, whitespace-only and control input', () => {
    expect(validSymbolGlyph('')).toBe(false);
    expect(validSymbolGlyph('ab')).toBe(false);
    expect(validSymbolGlyph(' ')).toBe(false);
    expect(validSymbolGlyph('\n')).toBe(false);
  });
});

describe('OfficeWordSymbolDialog', () => {
  it('inserts the clicked glyph at the caret through replaceTextRange', async () => {
    const run = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();
    render(
      <OfficeWordSymbolDialog
        session={sessionOf(run)}
        selection={selection}
        locked={false}
        onClose={onClose}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '插入符号 ©' }));
    await waitFor(() =>
      expect(run).toHaveBeenCalledWith('transact', {
        commands: [{ type: 'replaceTextRange', blockId: 'p1', start: 5, count: 0, text: '©' }]
      })
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledWith({ start: 5, count: 1 }));
  });

  it('inserts a typed custom character and rejects invalid input', async () => {
    const run = vi.fn().mockResolvedValue(true);
    render(
      <OfficeWordSymbolDialog
        session={sessionOf(run)}
        selection={selection}
        locked={false}
        onClose={vi.fn()}
      />
    );
    const custom = screen.getByLabelText('自定义符号');
    fireEvent.change(custom, { target: { value: 'xyz' } });
    fireEvent.click(screen.getByRole('button', { name: '插入' }));
    await screen.findByRole('alert');
    expect(run).not.toHaveBeenCalled();

    fireEvent.change(custom, { target: { value: '★' } });
    fireEvent.click(screen.getByRole('button', { name: '插入' }));
    await waitFor(() =>
      expect(run).toHaveBeenCalledWith('transact', {
        commands: [{ type: 'replaceTextRange', blockId: 'p1', start: 5, count: 0, text: '★' }]
      })
    );
  });

  it('refuses to insert when the paragraph changed since the dialog opened', async () => {
    const run = vi.fn().mockResolvedValue(true);
    render(
      <OfficeWordSymbolDialog
        session={sessionOf(run)}
        selection={{ ...selection, paragraphText: 'Changed' }}
        locked={false}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '插入符号 ©' }));
    await screen.findByRole('alert');
    expect(run).not.toHaveBeenCalled();
  });
});
