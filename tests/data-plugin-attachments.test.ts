import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { textDigest, type DataInvocation } from '@keeco/plugins/builtin/data';
import { localDataAttachments } from '../apps/api/src/local-data-attachments.js';

const inv: DataInvocation = {
  subjectId: newEntityId(),
  operationId: newEntityId(),
  installationId: newEntityId(),
  releaseDigest: 'sha256:' + 'a'.repeat(64),
  signal: new AbortController().signal
};
function fixture() {
  let actor = { tenantId: newEntityId(), userId: inv.subjectId };
  const file = {
    id: newEntityId(),
    name: 'report.docx',
    mediaType: 'application/octet-stream',
    content: Buffer.from('original binary')
  };
  let allowed = true;
  let afterRead = () => {};
  const parsed = {
    text: '提取的正文',
    truncated: false,
    parserVersion: 'office-inspect-v2' as const,
    contentDigest: textDigest('original binary'),
    parseDigest: textDigest('提取的正文')
  };
  const owner = localDataAttachments({
    actor: async () => {
      if (!allowed) throw new Error('revoked');
      return actor;
    },
    attachments: {
      read: async (_actor, id) => {
        if (id !== file.id || !allowed) throw new Error('not_owned');
        afterRead();
        return file;
      },
      publish: async () => {
        throw new Error('unexpected_write');
      }
    },
    extract: async () => parsed
  });
  return {
    owner,
    file,
    parsed,
    afterRead: (callback: () => void) => {
      afterRead = callback;
    },
    changeActor: (field: 'tenantId' | 'userId') => {
      actor = { ...actor, [field]: newEntityId() };
    },
    revoke: () => {
      allowed = false;
    }
  };
}
it('keeps original and extraction digests distinct, and rejects changed parser output on evidence reread', async () => {
  const { owner, parsed, file } = fixture();
  const { source } = await owner.read(file.id);
  expect(source.digest).toBe(parsed.contentDigest);
  expect(source.extraction?.digest).toBe(parsed.parseDigest);
  expect(source.digest).not.toBe(source.extraction?.digest);
  expect(await owner.resources.read(inv, source)).toBe('提取的正文');
  parsed.text = 'changed';
  parsed.parseDigest = textDigest(parsed.text);
  await expect(owner.resources.read(inv, source)).rejects.toThrow('data_source_changed');
});
it('refuses partial parsing and a parser response for another original', async () => {
  const { owner, parsed, file } = fixture();
  parsed.truncated = true;
  await expect(owner.read(file.id)).rejects.toThrow('data_attachment_partial_extraction');
  parsed.truncated = false;
  parsed.contentDigest = textDigest('another file');
  await expect(owner.read(file.id)).rejects.toThrow('data_source_changed');
});
it('rechecks owner authorization instead of using the stored representation as evidence', async () => {
  const { owner, file, revoke } = fixture();
  const { source } = await owner.read(file.id);
  revoke();
  await expect(owner.resources.read(inv, source)).rejects.toThrow('revoked');
});

it.each(['original', 'extraction'] as const)(
  'rejects changed %s during later source authorization',
  async (kind) => {
    const { owner, file, parsed } = fixture();
    const { source } = await owner.read(file.id);
    if (kind === 'original') file.content = Buffer.from('replacement binary');
    else {
      parsed.text = 'replacement extraction';
      parsed.parseDigest = textDigest(parsed.text);
    }
    await expect(owner.resources.authorizeRead!(inv, source)).rejects.toThrow(
      'data_source_changed'
    );
  }
);

it('rejects owner revocation during the source read before accepting its evidence', async () => {
  const f = fixture();
  const { source } = await f.owner.read(f.file.id);
  f.afterRead(f.revoke);
  await expect(f.owner.resources.authorizeRead!(inv, source)).rejects.toThrow('revoked');
});

it('honors cancellation of the original data invocation before re-reading a source', async () => {
  const f = fixture();
  const { source } = await f.owner.read(f.file.id);
  const controller = new AbortController();
  controller.abort(new Error('original invocation canceled'));
  await expect(
    f.owner.resources.authorizeRead!({ ...inv, signal: controller.signal }, source)
  ).rejects.toThrow('original invocation canceled');
});

it.each(['tenantId', 'userId'] as const)(
  'rejects changed %s while consuming the original attachment',
  async (field) => {
    const f = fixture();
    const { source } = await f.owner.read(f.file.id);
    f.afterRead(() => f.changeActor(field));
    await expect(f.owner.resources.authorizeRead!(inv, source)).rejects.toThrow(
      'data_authorization_changed'
    );
  }
);
