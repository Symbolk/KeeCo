import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SessionDocumentReference } from '@keeco/contracts';
import { SessionDocumentReferences } from './SessionDocumentReferences';
const reference = (index: number): SessionDocumentReference => ({
  selection: {
    documentId: `doc-${index}`,
    version: 1,
    digest: 'a'.repeat(64),
    format: 'docx',
    name: `文档${index}.docx`,
    label: `段落${index}`,
    blockId: `p${index}`
  },
  annotations: []
});
afterEach(cleanup);
it('keeps references compact, locates the exact source, and changes intent only on explicit choice', async () => {
  const entry = reference(1);
  const onFocus = vi.fn();
  const onRemove = vi.fn();
  const onIntentChange = vi.fn();
  render(
    <SessionDocumentReferences
      references={[entry]}
      activeSelection={entry.selection}
      onFocus={onFocus}
      onRemove={onRemove}
      onIntentChange={onIntentChange}
    />
  );
  const chip = screen.getByRole('button', { name: '定位引用 文档1.docx · 段落1' });
  expect(chip.textContent).toBe('文档选区');
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(chip);
  expect(onFocus).toHaveBeenCalledWith(entry.selection);
  expect(onIntentChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '引用设置 段落1' }));
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: '处理方式 段落1' }));
  fireEvent.click(
    await screen.findByText('仅分析', { selector: '.ant-select-item-option-content' })
  );
  expect(onIntentChange).toHaveBeenCalledWith(entry, 'analyze');
  fireEvent.click(screen.getByRole('button', { name: '移除文档引用 段落1' }));
  expect(onRemove).toHaveBeenCalledWith(entry);
});
it('collapses many references without dropping them and keeps controls disabled during submission', () => {
  const entries = [1, 2, 3, 4, 5].map(reference);
  const onRemove = vi.fn();
  const onFocus = vi.fn();
  render(
    <SessionDocumentReferences
      references={entries}
      disabled
      onFocus={onFocus}
      onRemove={onRemove}
      onIntentChange={vi.fn()}
    />
  );
  const region = screen.getByRole('region', { name: '引用的文档范围' });
  expect(within(region).getAllByRole('button', { name: /^定位引用/ })).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: '展开全部 5 项' }));
  expect(within(region).getAllByRole('button', { name: /^定位引用/ })).toHaveLength(5);
  fireEvent.click(screen.getByRole('button', { name: '移除文档引用 段落1' }));
  expect(onRemove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '定位引用 文档1.docx · 段落1' }));
  expect(onFocus).toHaveBeenCalledWith(entries[0]!.selection);
});

it('shows one shared idea with independently locatable paragraph references', () => {
  const ranges = [1, 2, 3].map((index) => ({
    ...reference(index).selection,
    documentId: 'doc-1',
    name: '文档1.docx',
    startCharacter: 0,
    endCharacter: 3
  }));
  const annotation = {
    id: 'server-note',
    selection: ranges[0]!,
    selections: ranges,
    text: '统一缩短这三段',
    status: 'open' as const,
    createdAt: '2026-10-16T00:00:00.000Z',
    updatedAt: '2026-10-16T00:00:00.000Z'
  };
  const onFocus = vi.fn();
  render(
    <SessionDocumentReferences
      references={ranges.map((selection) => ({ selection, annotations: [annotation] }))}
      onFocus={onFocus}
      onRemove={vi.fn()}
      onIntentChange={vi.fn()}
    />
  );
  expect(screen.getAllByText(annotation.text)).toHaveLength(1);
  expect(screen.getByText('3 处引用 · 同一条批注')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '定位引用 文档1.docx · 段落2' }));
  expect(onFocus).toHaveBeenCalledWith(ranges[1]);
});

it('keeps PDF character sources read-only even if a restored reference asks to edit', async () => {
  const entry: SessionDocumentReference = {
    selection: {
      documentId: 'pdf',
      version: 1,
      digest: 'a'.repeat(64),
      format: 'pdf',
      page: 1,
      startCharacter: 6,
      endCharacter: 9,
      name: '原件.pdf',
      label: 'PDF 三个字'
    },
    annotations: [],
    intent: 'edit'
  };
  render(
    <SessionDocumentReferences
      references={[entry]}
      onFocus={vi.fn()}
      onRemove={vi.fn()}
      onIntentChange={vi.fn()}
    />
  );
  const settings = screen.getByRole('button', { name: '引用设置 PDF 三个字' });
  expect(settings.textContent).toContain('仅分析');
  fireEvent.click(settings);
  const select = await screen.findByRole('combobox');
  expect(select.hasAttribute('disabled')).toBe(true);
  expect(within(select).queryByRole('option', { name: '直接修改并保存' })).toBeNull();
  expect(screen.getByText('AI 仅分析引用内容，不修改文档。')).toBeTruthy();
});
