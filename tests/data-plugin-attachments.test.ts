import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { textDigest, type DataInvocation } from '@keeco/plugins/builtin/data';
import { localDataAttachments } from '../apps/api/src/local-data-attachments.js';

const inv: DataInvocation = {
  accountId: newEntityId(),
  operationId: newEntityId(),
  installationId: newEntityId(),
  releaseDigest: 'sha256:' + 'a'.repeat(64),
  signal: new AbortController().signal
};
function fixture() {
  const actor = { tenantId: newEntityId(), userId: inv.accountId };
  const file = {
    id: newEntityId(),
    name: 'report.docx',
    mediaType: 'application/octet-stream',
    content: Buffer.from('original binary')
  };
  let allowed = true;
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
