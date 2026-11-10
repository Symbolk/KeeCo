import { expect, it } from 'vitest';
import { filesNativeModelFixture } from './helpers/files-native-model.js';

it.each(['assistant', 'tool', 'without-digest'] as const)(
  'reads sealed retained %s media with current history and file fences',
  async (role) => {
    let denied = false;
    let historyReads = 0;
    const f = await filesNativeModelFixture(
      'none',
      undefined,
      false,
      'image',
      false,
      undefined,
      undefined,
      false,
      async () => {
        historyReads++;
        if (denied) throw new Error('original_tool_history_revoked');
      },
      role
    );
    try {
      const part = f.hidden.prepared!.contentParts.find((part) => part.type === 'image')!;
      if (part.type !== 'image' || part.source.kind !== 'attachment')
        throw new Error('image required');
      await f.validate.media(f.owner, f.invocation, part.source);
      expect(historyReads).toBe(1);
      await f.validate(f.owner, f.invocation);
      denied = true;
      await expect(f.validate.media(f.owner, f.invocation, part.source)).rejects.toThrow(
        'original_tool_history_revoked'
      );
      denied = false;
      await expect(
        f.validate.media(f.owner, f.invocation, {
          ...part.source,
          digest: `sha256:${'0'.repeat(64)}`
        })
      ).rejects.toThrow('file_model_attachment_provenance_invalid');
      await f.deny();
      await expect(f.validate.media(f.owner, f.invocation, part.source)).rejects.toThrow();
      await f.restoreFiles();
      await f.validate.media(f.owner, f.invocation, part.source);
      await f.stop();
      await expect(f.validate.media(f.owner, f.invocation, part.source)).rejects.toThrow(
        'file_model_dispatch_invalid'
      );
    } finally {
      await f.cleanup();
    }
  },
  30000
);

it('rejects retained native media whose sealed digest disagrees with its owner', async () => {
  const f = await filesNativeModelFixture(
    'none',
    undefined,
    false,
    'image',
    false,
    undefined,
    undefined,
    false,
    undefined,
    'wrong-digest'
  );
  try {
    await expect(f.validate(f.owner, f.invocation)).rejects.toThrow(
      'file_model_attachment_provenance_invalid'
    );
  } finally {
    await f.cleanup();
  }
}, 30000);

it('fences a selected media read with the original native dispatch and current file permission', async () => {
  let historyReads = 0;
  let historyDenied = false;
  const f = await filesNativeModelFixture(
    'original',
    undefined,
    false,
    'text',
    false,
    undefined,
    undefined,
    false,
    async () => {
      historyReads++;
      if (historyDenied) throw new Error('original_tool_history_revoked');
    }
  );
  try {
    const source = f.initial.prepared!.contentParts.flatMap((part) =>
      'source' in part && part.source?.kind === 'attachment' ? [part.source] : []
    )[0]!;
    expect(source).toBeDefined();
    await f.validate.media(f.owner, f.invocation, source);
    expect(historyReads).toBe(0);
    await f.validate(f.owner, f.invocation);
    expect(historyReads).toBe(1);
    historyDenied = true;
    await f.validate.media(f.owner, f.invocation, source);
    await expect(f.validate(f.owner, f.invocation)).rejects.toThrow(
      'original_tool_history_revoked'
    );
    historyDenied = false;
    await expect(
      f.validate.media(
        f.owner,
        {
          ...f.invocation,
          attemptId: 'wrong-attempt'
        },
        source
      )
    ).rejects.toThrow('file_model_dispatch_invalid');
    const hiddenSource = f.hidden.prepared!.contentParts.flatMap((part) =>
      'source' in part && part.source?.kind === 'attachment' ? [part.source] : []
    )[0]!;
    await expect(f.validate.media(f.owner, f.invocation, hiddenSource)).rejects.toThrow(
      'file_model_attachment_provenance_invalid'
    );
    await f.deny();
    await expect(f.validate.media(f.owner, f.invocation, source)).rejects.toThrow();
    await f.restoreFiles();
    await f.validate.media(f.owner, f.invocation, source);
    await f.stop();
    await expect(f.validate.media(f.owner, f.invocation, source)).rejects.toThrow(
      'file_model_dispatch_invalid'
    );
  } finally {
    await f.cleanup();
  }
}, 30000);
