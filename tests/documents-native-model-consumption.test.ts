import { expect, it } from 'vitest';
import { filesNativeModelFixture } from './helpers/files-native-model.js';

it.each(['original', 'adopted'] as const)(
  'rechecks documents permission at native consumption of parsed %s accepted input',
  async (mode) => {
    const f = await filesNativeModelFixture(mode, undefined, true, 'docx');
    try {
      const input = mode === 'original' ? f.initial : f.adopted;
      expect(input.prepared?.text).toContain('document-structure');
      expect(input.prepared?.text).toContain(`${mode} extracted text`);
      await f.validate(f.owner, f.invocation);
      await f.denyDocuments();
      await expect(f.validate(f.owner, f.invocation)).rejects.toThrow();
      expect(f.seen).toContain(input.inputId);
      await f.restoreDocuments();
      await f.validate(f.owner, f.invocation);
    } finally {
      await f.cleanup();
    }
  },
  30000
);

it.each(['text', 'image'] as const)(
  'does not attach document dependency to original %s attachment',
  async (kind) => {
    const f = await filesNativeModelFixture('original', undefined, true, kind);
    try {
      await f.denyDocuments();
      await f.validate(f.owner, f.invocation);
      await f.deny();
      await expect(f.validate(f.owner, f.invocation)).rejects.toThrow();
    } finally {
      await f.cleanup();
    }
  },
  30000
);

it('rechecks documents for prompt-only delegated DOCX at native consumption', async () => {
  const f = await filesNativeModelFixture('original', undefined, true, 'docx', true);
  try {
    expect(f.initial.prepared?.text).toContain('document-structure');
    await f.validate(f.owner, f.invocation);
    await f.denyDocuments();
    await expect(f.validate(f.owner, f.invocation)).rejects.toThrow();
    await f.restoreDocuments();
    await f.validate(f.owner, f.invocation);
  } finally {
    await f.cleanup();
  }
}, 30000);

it.each(['text', 'image'] as const)(
  'keeps delegated %s material independent of documents permission',
  async (kind) => {
    const f = await filesNativeModelFixture('original', undefined, true, kind, true);
    try {
      await f.denyDocuments();
      await f.validate(f.owner, f.invocation);
      await f.deny();
      await expect(f.validate(f.owner, f.invocation)).rejects.toThrow();
    } finally {
      await f.cleanup();
    }
  },
  30000
);
