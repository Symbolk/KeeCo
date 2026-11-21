import { itWithExternalScanner as it } from './helpers/real-external-scanner.js';
import { expect, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { publicationBinding } from '@keeco/plugin-platform/resources';
import { externalWorld } from './helpers/external-publication-world.js';

it('returns the exact scanned inventory only for its published owner and refuses stale or revoked consumption', async () => {
  const w = await externalWorld();
  try {
    const input = w.input('Summarize the supplied text using [notes](notes.md).');
    input.files.push(
      { path: 'skills/summary/notes.md', content: Buffer.from('Keep the original meaning.') },
      {
        path: 'skills/review/SKILL.md',
        content: Buffer.from(
          '---\nname: review\ndescription: Review text\n---\nReview supplied text.\n'
        )
      }
    );
    input.components.push({
      ...input.components[0]!,
      entryPath: 'skills/review/SKILL.md',
      name: 'Review'
    });
    const queued = await w.service.submit(w.actor, input);
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status).toBe('published');
    expect(done.components).toHaveLength(2);
    const component = done.components.find((c) => c.entryPath === input.components[0]!.entryPath)!;
    const read = () =>
      w.service.source.readPublishedPackage(w.owner, component.itemId!, component.versionId!);
    const result = await read();
    expect(result).toMatchObject({
      intakeId: done.id,
      scope: w.actor.scope,
      entryPath: input.components[0]!.entryPath
    });
    expect(result.files.map((f) => [f.path, Buffer.from(f.content).toString()]).sort()).toEqual(
      input.files.map((f) => [f.path, f.content.toString()]).sort()
    );
    result.files[0]!.content.fill(0);
    expect((await read()).files.every((f) => f.content.some((byte) => byte !== 0))).toBe(true);
    await expect(
      w.service.source.readPublishedPackage(
        { kind: 'local-owner', id: newEntityId() },
        component.itemId!,
        component.versionId!
      )
    ).rejects.toMatchObject({ code: 'app_store_forbidden' });
    w.setNow(Date.now() + 8 * 86400000);
    await expect(read()).rejects.toMatchObject({ code: 'app_store_admission_denied' });
    w.setNow(Date.now());
    await w.service.control(w.owner, done.id, 'revoke');
    await expect(read()).rejects.toMatchObject({ code: 'app_store_admission_denied' });
  } finally {
    await w.close();
  }
}, 60000);

it.each(['source-revoked', 'version-revoked', 'scan-expired', 'rescan'] as const)(
  'refuses %s while reading actual encrypted artifacts, including the publication verifier',
  async (mutation) => {
    const w = await externalWorld();
    try {
      const queued = await w.service.submit(w.actor, w.input());
      await w.service.runOnce();
      const done = await w.service.detail(w.owner, queued.id);
      expect(done.status).toBe('published');
      const component = done.components[0]!;
      const binding = await publicationBinding(
        w.catalog,
        w.owner,
        component.itemId!,
        component.versionId!
      );
      const open = w.artifacts.openReader.bind(w.artifacts);
      const spy = vi.spyOn(w.artifacts, 'openReader').mockImplementationOnce(async (...args) => {
        const result = await open(...args);
        if (mutation === 'version-revoked') {
          const item = (await w.catalog.getItem(w.owner, component.itemId!))!;
          await w.catalog.revokeVersion(w.owner, item.id, component.versionId!, item.head.revision);
        } else if (mutation === 'scan-expired') {
          w.setNow(Date.now() + 8 * 86400000);
        } else {
          await w.service.control(w.owner, done.id, mutation === 'rescan' ? 'rescan' : 'revoke');
        }
        return result;
      });
      expect(await w.service.source.verify(binding)).toBeNull();
      spy.mockRestore();
    } finally {
      await w.close();
    }
  },
  60000
);
