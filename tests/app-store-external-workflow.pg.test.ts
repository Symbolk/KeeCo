import { itWithExternalScanner as it } from './helpers/real-external-scanner.js';
import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { publicationBinding } from '@keeco/plugin-platform/resources';
import { externalWorld } from './helpers/external-publication-world.js';

it('keeps PG multi-skill publication atomic per component and preserves successful receipts through retry and withdrawal races', async () => {
  const w = await externalWorld('pg');
  try {
    const input = w.input();
    input.files.push({
      path: 'skills/second/SKILL.md',
      content: Buffer.from(
        '---\nname: second\ndescription: Summarize text\n---\nSummarize supplied text.\n'
      )
    });
    input.components.push({
      ...input.components[0]!,
      entryPath: 'skills/second/SKILL.md',
      name: 'Second'
    });
    const queued = await w.service.submit(w.actor, input);
    await w.pool!.query(
      "CREATE FUNCTION reject_second_external() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF (SELECT name FROM plugin_resource_items WHERE id=NEW.item_id)='Second' THEN RAISE EXCEPTION 'isolated_admission_failure'; END IF; RETURN NEW; END $$"
    );
    await w.pool!.query(
      'CREATE TRIGGER reject_second_external BEFORE INSERT ON plugin_resource_publication_admissions FOR EACH ROW EXECUTE FUNCTION reject_second_external()'
    );
    await w.service.runOnce();
    const partial = await w.service.detail(w.owner, queued.id);
    expect(partial.status, JSON.stringify(partial)).toBe('partial');
    expect(partial.components.map((c) => c.status)).toEqual(['published', 'blocked']);
    const failed = (await w.catalog.getItem(w.owner, partial.components[1]!.itemId!))!;
    expect(failed.head.versionId).toBeNull();
    const first = (await w.catalog.getItem(w.owner, partial.components[0]!.itemId!))!;
    await w.pool!.query(
      'DROP TRIGGER reject_second_external ON plugin_resource_publication_admissions'
    );
    await w.catalog.withdraw(w.owner, first.id, first.head.revision);
    await w.service.control(w.owner, queued.id, 'retry');
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status, JSON.stringify(done)).toBe('published');
    expect((await w.catalog.getItem(w.owner, first.id))!.head.versionId).toBeNull();
    expect(done.components[0]!.receipt).toEqual(partial.components[0]!.receipt);
  } finally {
    await w.close();
  }
}, 90000);

it('rejects PG stale claims, immutable receipt rewrites and drift of genuine persisted scan bindings', async () => {
  const w = await externalWorld('pg');
  try {
    const queued = await w.service.submit(w.actor, w.input());
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status).toBe('published');
    const c = done.components[0]!,
      binding = await publicationBinding(w.catalog, w.owner, c.itemId!, c.versionId!);
    const job = (await w.state.get(done.id))!,
      receipt = (await w.state.scan(job))!;
    await expect(
      w.pool!.query(
        'UPDATE plugin_resource_external_scan_receipts SET receipt_json=receipt_json WHERE attempt_id=$1',
        [receipt.attemptId]
      )
    ).rejects.toThrow('app_store_source_immutable');
    // Isolated corruption injection: production immutable receipt trigger is tested above.
    await w.pool!.query(
      'DROP TRIGGER store_external_scan_receipts_immutable ON plugin_resource_external_scan_receipts'
    );
    const corruptions = [
      (r: typeof receipt) => {
        r.result.policy = 'retired-policy';
      },
      (r: typeof receipt) => {
        r.result.rulesDigest = '0'.repeat(64);
      },
      (r: typeof receipt) => {
        r.result.engines[0]!.digest = '0'.repeat(64);
      },
      (r: typeof receipt) => {
        r.result.inventoryDigest = '0'.repeat(64);
      },
      (r: typeof receipt) => {
        r.result.sourceEvidenceDigest = '0'.repeat(64);
      },
      (r: typeof receipt) => {
        r.bindings[0]!.binding.manifestDigest = 'sha256:' + '0'.repeat(64);
      },
      (r: typeof receipt) => {
        r.bindings[0]!.binding.closureDigest = 'sha256:' + '0'.repeat(64);
      },
      (r: typeof receipt) => {
        r.result.completedAt = new Date(Date.now() - 8 * 86400000).toISOString();
      }
    ];
    for (const corrupt of corruptions) {
      const changed = structuredClone(receipt);
      corrupt(changed);
      await w.pool!.query(
        'UPDATE plugin_resource_external_scan_receipts SET receipt_json=$2 WHERE attempt_id=$1',
        [receipt.attemptId, JSON.stringify(changed)]
      );
      expect(await w.service.source.verify(binding)).toBeNull();
    }
    await w.pool!.query(
      'UPDATE plugin_resource_external_scan_receipts SET receipt_json=$2 WHERE attempt_id=$1',
      [receipt.attemptId, JSON.stringify(receipt)]
    );
    expect(await w.service.source.verify(binding)).not.toBeNull();
    const second = await w.service.submit(w.actor, {
      ...w.input(),
      idempotencyKey: 'pg-stale-claim'
    });
    const old = (await w.state.claim())!;
    await w.state.change(second.id, (j) => {
      j.state.leaseUntil = Date.now() - 1;
    });
    const claimed = (await w.state.claim())!;
    expect(claimed.state.generation).toBeGreaterThan(old.state.generation);
    await expect(
      w.state.guard(old, () =>
        w.catalog.createItem(w.owner, {
          kind: 'skill',
          name: 'stale',
          summary: '',
          publisherName: 'x',
          visibility: 'owner'
        })
      )
    ).rejects.toThrow();
    await w.service.control(w.owner, second.id, 'cancel');
    await expect(
      w.state.guard(claimed, () => w.catalog.getItem(w.owner, newEntityId()))
    ).rejects.toThrow();
  } finally {
    await w.close();
  }
}, 90000);
