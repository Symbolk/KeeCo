import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  officeOperationArgumentSchema,
  parseInvocation
} from '../../packages/plugins/src/builtin/office/service/src/arguments.js';

vi.mock('@keeco/office', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/office')>()),
  officeOperationArgumentSchema,
  parseInvocation
}));
import { officeBuiltinTools } from '../../packages/plugins/src/builtin/office/tools.js';

const tools = officeBuiltinTools({ invokeWithContext: vi.fn() } as never);
const outline = {
  title: '稳定性改进',
  theme: 'default',
  replaceExisting: true,
  pages: [{ title: '当前问题', purpose: '说明真实验证发现的问题' }]
};
const tool = (name: string) => tools.find((t) => t.id === `office.${name}`)!;

it('advertises the actual generation controls and refuses irrelevant revision controls before dispatch', () => {
  const native = tool('startgeneration');
  const json = z.toJSONSchema(native.schema, { io: 'input' });
  const args = (
    json.properties as Record<
      string,
      { properties: Record<string, unknown>; required: string[]; additionalProperties: boolean }
    >
  ).arguments!;
  expect(Object.keys(args.properties).sort()).toEqual(['documentId', 'outline']);
  expect(args.required).toEqual(['documentId', 'outline']);
  expect(args.additionalProperties).toBe(false);
  const valid = { documentId: '019a0010-0000-7000-8000-000000000001', outline };
  expect(native.schema.safeParse({ arguments: valid }).success).toBe(true);
  expect(() => parseInvocation('startgeneration', JSON.stringify(valid))).not.toThrow();
  for (const invalid of [
    { ...valid, baseVersion: 1 },
    { ...valid, baseDigest: '0'.repeat(64) },
    { documentId: valid.documentId },
    { outline }
  ]) {
    expect(native.schema.safeParse({ arguments: invalid }).success).toBe(false);
  }
});

it('all native operations publish closed operation-specific controls and preserve exact document identifiers', () => {
  for (const native of tools) {
    const parsed = native.schema.safeParse({ arguments: { tenantId: 'untrusted' } });
    expect(parsed.success, native.id).toBe(false);
  }
  const id = '019a0010-0000-7000-8000-000000000001';
  expect(tool('inspect').schema.parse({ arguments: { documentId: id } })).toEqual({
    arguments: { documentId: id }
  });
  expect(tool('capabilities').schema.safeParse({ arguments: {} }).success).toBe(true);
  expect(tool('capabilities').schema.safeParse({ arguments: { documentId: id } }).success).toBe(
    false
  );
  expect(tool('open').schema.safeParse({ arguments: {} }).success).toBe(false);
  expect(tool('open').schema.safeParse({ arguments: { attachmentId: id } }).success).toBe(true);
});

it('uses the actual parser for conditional inspect and preview combinations', () => {
  const invalid = { documentId: 'document', sourceSearch: 'text', sourceOffset: 1 };
  expect(() => parseInvocation('inspect', JSON.stringify(invalid))).toThrow();
  expect(tool('inspect').schema.safeParse({ arguments: invalid }).success).toBe(false);
  expect(
    tool('render').schema.safeParse({ arguments: { documentId: 'document', theme: 'default' } })
      .success
  ).toBe(false);
  const json = z.toJSONSchema(tool('generatepage').schema, { io: 'input' });
  expect(
    Object.keys(
      (json.properties!.arguments as { properties: Record<string, unknown> }).properties
    ).sort()
  ).toEqual(['documentId', 'generationId', 'pageIndex', 'plan']);
});

it('publishes the formal deck plan and rejects the failed slides-as-outline shape', async () => {
  const { composeDeck } = await import('@keeco/office-kernel');
  const args = {
    documentId: 'document',
    baseVersion: 1,
    baseDigest: 'a'.repeat(64),
    plan: {
      title: '稳定性改进',
      designMode: 'newTheme',
      replaceExisting: true,
      slides: [{ clientRef: 'overview', title: '验收要求', bullets: ['尚待真实验证'] }]
    }
  };
  const parsed = tool('compose').schema.parse({ arguments: args }) as { arguments: typeof args };
  expect(() =>
    composeDeck(parsed.arguments.plan as Parameters<typeof composeDeck>[0])
  ).not.toThrow();
  for (const plan of [
    outline.pages,
    { title: '稳定性改进', pages: outline.pages },
    { kind: 'pptx', ...args.plan }
  ])
    expect(tool('compose').schema.safeParse({ arguments: { ...args, plan } }).success).toBe(false);
  expect(
    tool('compose').schema.safeParse({ arguments: { documentId: 'document', plan: args.plan } })
      .success
  ).toBe(false);
  expect(
    tool('generatepage').schema.safeParse({
      arguments: {
        documentId: 'document',
        plan: { ...args.plan, slides: [...args.plan.slides, ...args.plan.slides] }
      }
    }).success
  ).toBe(false);
});
