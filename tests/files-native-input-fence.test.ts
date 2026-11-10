import { expect, it, vi } from 'vitest';
import { filesNativeModelFixture } from './helpers/files-native-model.js';

it('refuses native writer loss during an actual attachment owner read', async () => {
  const f = await filesNativeModelFixture('original');
  const read = f.attachmentsOwner.metadata.bind(f.attachmentsOwner);
  let released = false;
  const intercept = vi.spyOn(f.attachmentsOwner, 'metadata').mockImplementation(async (...args) => {
    const result = await read(...args);
    if (!released) {
      released = true;
      await f.ledger.releaseWriter(f.ownership);
    }
    return result;
  });
  try {
    await expect(f.validate(f.owner, f.invocation)).rejects.toThrow('file_model_dispatch_invalid');
    expect(released).toBe(true);
  } finally {
    intercept.mockRestore();
    await f.cleanup();
  }
}, 30000);
