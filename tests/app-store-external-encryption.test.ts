import { expect, it } from 'vitest';
import { SecretsAccess, SecretsBox, generateMasterKey } from '@keeco/secrets';
import { newEntityId } from '@keeco/ids';
import { externalArtifactCipher } from '../apps/api/src/plugin-resource-external.js';
import { externalWorld } from './helpers/external-publication-world.js';

it('authenticates actual retained ciphertext against the exact owner, intake, path and raw digest', async () => {
  const w = await externalWorld('sqlite', false);
  try {
    const input = w.input();
    const status = await w.service.submit(w.actor, input);
    const job = (await w.state.get(status.id))!;
    const file = job.definition.files[0]!;
    const selected = (await w.state.files(status.id)).find((row) => row.path === file.path)!;
    const { reader } = await w.artifacts.openReader(
      job.definition.artifactPartitionId,
      selected.artifactId
    );
    const chunks: Uint8Array[] = [];
    try {
      for (;;) {
        const next = await reader.next();
        if (next.done) break;
        chunks.push(next.value);
      }
    } finally {
      await reader.close();
    }
    const ciphertext = Buffer.concat(chunks);
    const tuple = [
      'external-upload-v1',
      job.definition.owner.kind,
      job.definition.owner.id,
      job.definition.id,
      file.path,
      file.digest
    ];
    const aad = (value: string[]) => Buffer.from(JSON.stringify(value));
    expect(await w.cipher.open(ciphertext, aad(tuple))).toEqual(
      input.files.find((entry) => entry.path === file.path)!.content
    );
    for (const [index, value] of [
      [1, 'account'],
      [2, newEntityId()],
      [3, newEntityId()],
      [4, 'skills/substituted/SKILL.md'],
      [5, `sha256:${'0'.repeat(64)}`]
    ] as const) {
      const changed = [...tuple];
      changed[index] = value;
      await expect(w.cipher.open(ciphertext, aad(changed))).rejects.toMatchObject({
        code: 'secret_decrypt_failed'
      });
    }
    expect((await w.state.files(status.id))[0]!.artifactId).toBe(selected.artifactId);
  } finally {
    await w.close();
  }
});

it('reads previous-key ciphertext after rotation without rewriting the selected bytes', async () => {
  const previousKey = generateMasterKey();
  const nextKey = generateMasterKey();
  const before = externalArtifactCipher(new SecretsBox({ masterKey: previousKey }));
  const aad = Buffer.from(
    JSON.stringify([
      'external-upload-v1',
      'local-owner',
      newEntityId(),
      newEntityId(),
      'plugin.json',
      'sha256:input'
    ])
  );
  const raw = Buffer.from('isolated rotation content');
  const ciphertext = await before.seal(raw, aad);
  const snapshot = Buffer.from(ciphertext);
  const rotatedBox = new SecretsBox({ masterKey: nextKey, previousMasterKeys: [previousKey] });
  expect(rotatedBox.activeKeyId).not.toBe(new SecretsBox({ masterKey: previousKey }).activeKeyId);
  expect(await externalArtifactCipher(rotatedBox).open(ciphertext, aad)).toEqual(raw);
  expect(ciphertext).toEqual(snapshot);
  await expect(
    externalArtifactCipher(new SecretsBox({ masterKey: nextKey })).open(ciphertext, aad)
  ).rejects.toMatchObject({ code: 'secret_decrypt_failed' });
});

it('rejects missing host keys and active development fallback keys for sealing and opening', async () => {
  const aad = Buffer.from('isolated key availability');
  const raw = Buffer.from('isolated content');
  const valid = externalArtifactCipher(new SecretsBox({ masterKey: generateMasterKey() }));
  const ciphertext = await valid.seal(raw, aad);
  let requestedMaterial = false;
  const missing = externalArtifactCipher(
    new SecretsAccess({
      state: async () => 'missing',
      current: async () => {
        requestedMaterial = true;
        throw new Error('must not request missing material');
      },
      historical: async () => null
    })
  );
  await expect(missing.seal(raw, aad)).rejects.toMatchObject({ code: 'secret_key_missing' });
  await expect(missing.open(ciphertext, aad)).rejects.toMatchObject({ code: 'secret_key_missing' });
  expect(requestedMaterial).toBe(false);
  const fallback = externalArtifactCipher(new SecretsBox({ allowDevFallback: true }));
  await expect(fallback.seal(raw, aad)).rejects.toMatchObject({ code: 'app_store_unavailable' });
  await expect(fallback.open(ciphertext, aad)).rejects.toMatchObject({
    code: 'app_store_unavailable'
  });
});
