import { expect, it, vi } from 'vitest';
import type { SessionDocumentReference } from '@keeco/contracts';
import {
  captureOfficeRequest,
  OfficeRequestPreparationError,
  type OfficeRequestPreparer
} from './officeRequestPreparation';

function reference(documentId: string): SessionDocumentReference {
  return {
    intent: 'direct',
    annotations: [],
    selection: {
      documentId,
      version: 4,
      digest: 'a'.repeat(64),
      format: 'docx',
      name: `${documentId}.docx`,
      label: '第一段',
      blockId: 'p1'
    }
  };
}

it('freezes all targets before starting any save and deduplicates a document', async () => {
  const events: string[] = [];
  const original = [
    reference('A'),
    reference('B'),
    {
      ...reference('A'),
      intent: 'analysis' as const,
      selection: { ...reference('A').selection, blockId: 'p2' }
    }
  ];
  const capture = captureOfficeRequest(original, (id) => (group) => {
    events.push(`capture:${id}:${group.length}`);
    return {
      draftSequence: 7,
      prepare: async () => {
        events.push(`save:${id}`);
        return { documentId: id, version: 5, digest: 'b'.repeat(64) };
      }
    };
  });
  expect(events).toEqual(['capture:A:2', 'capture:B:1']);
  original[0]!.intent = 'preview';
  const prepared = await capture.prepare();
  expect(events).toEqual(['capture:A:2', 'capture:B:1', 'save:A', 'save:B']);
  expect(prepared.map((entry) => entry.intent)).toEqual(['direct', 'direct', 'analysis']);
  expect(
    prepared.every((entry) => entry.selection.version === 5 && entry.draftSequence === 7)
  ).toBe(true);
  expect(original[0]!.selection.version).toBe(4);
});

it('waits for all target receipts after one fails and reports real successful preparations', async () => {
  let finish!: () => void;
  const later = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const completed = vi.fn();
  const capture = captureOfficeRequest([reference('A'), reference('B')], (id) => () => ({
    draftSequence: 1,
    prepare: async () => {
      if (id === 'A') throw new Error('保存未知，先查询回执');
      await later;
      return { documentId: id, version: 5, digest: 'b'.repeat(64) };
    }
  }));
  const pending = capture.prepare().catch((error: unknown) => {
    completed();
    return error;
  });
  await Promise.resolve();
  expect(completed).not.toHaveBeenCalled();
  finish();
  const error = await pending;
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain('整批请求尚未发送');
  expect((error as Error).message).toContain('已准备：B.docx');
  expect((error as Error).message).toContain('不会回滚');
  expect(error).toBeInstanceOf(OfficeRequestPreparationError);
  expect(
    (error as OfficeRequestPreparationError).preparedReferences.map(
      (entry) => entry.selection.version
    )
  ).toEqual([4, 5]);
});

it('does not start an earlier save when a later capture is unavailable', () => {
  const save = vi.fn();
  const preparer: OfficeRequestPreparer = () => ({ draftSequence: 0, prepare: save });
  expect(() =>
    captureOfficeRequest([reference('A'), reference('B')], (id) =>
      id === 'A' ? preparer : undefined
    )
  ).toThrow('请打开 B.docx');
  expect(save).not.toHaveBeenCalled();
});

it('rejects conflicting overlapping intents before saving any target', () => {
  const preparer = vi.fn();
  expect(() =>
    captureOfficeRequest(
      [reference('A'), { ...reference('A'), intent: 'analysis' }],
      () => preparer
    )
  ).toThrow('重叠范围有不同处理方式');
  expect(preparer).not.toHaveBeenCalled();
});

it('refuses a receipt from another document instead of forwarding its baseline', async () => {
  const capture = captureOfficeRequest([reference('A')], () => () => ({
    draftSequence: 0,
    prepare: async () => ({ documentId: 'B', version: 5, digest: 'b'.repeat(64) })
  }));
  await expect(capture.prepare()).rejects.toThrow('未返回匹配的文档基线');
});
