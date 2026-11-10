import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { DataInvocation, VersionRef } from '@keeco/plugins/builtin/data';
import { DataSourceConsumption } from '../apps/api/src/local-data-source-consumption.js';

const invocation = (): { -readonly [Key in keyof DataInvocation]: DataInvocation[Key] } => ({
  subjectId: newEntityId(),
  sessionId: newEntityId(),
  operationId: newEntityId(),
  installationId: newEntityId(),
  releaseDigest: `sha256:${'a'.repeat(64)}`,
  signal: new AbortController().signal
});
const source = (): VersionRef => ({
  resource: { kind: 'keeco', owner: 'document', entityId: newEntityId() },
  revision: '1',
  digest: `sha256:${'b'.repeat(64)}`,
  readMode: 'immutable'
});

it('revalidates every consumed original source before later model or result disclosure', async () => {
  const inv = invocation(),
    first = source(),
    second = source();
  const denied = new Set<string>();
  const consumed = new DataSourceConsumption({
    read: async () => 'original bytes',
    authorizeRead: async (_inv, value) => {
      if (denied.has(JSON.stringify(value.resource))) throw new Error('source access revoked');
    }
  });
  await consumed.resources.read(inv, first);
  await consumed.resources.read(inv, second);
  denied.add(JSON.stringify(first.resource));
  await expect(consumed.validate()).rejects.toThrow('source access revoked');
  denied.clear();
  await expect(consumed.validate()).resolves.toBeUndefined();
  denied.add(JSON.stringify(second.resource));
  await expect(consumed.validate()).rejects.toThrow('source access revoked');
});

it('retains exact original source and invocation facts, not later caller mutations', async () => {
  const inv = invocation(),
    original = source();
  const expected = JSON.stringify({
    subjectId: inv.subjectId,
    sessionId: inv.sessionId,
    source: original
  });
  const consumed = new DataSourceConsumption({
    read: async () => 'original bytes',
    authorizeRead: async (who, value) => {
      if (
        JSON.stringify({ subjectId: who.subjectId, sessionId: who.sessionId, source: value }) !==
        expected
      )
        throw new Error('source identity changed');
    }
  });
  await consumed.resources.read(inv, original);
  inv.subjectId = newEntityId();
  original.revision = '2';
  await expect(consumed.validate()).resolves.toBeUndefined();
});

it('uses the original resource reader when no separate historical authorization port exists', async () => {
  const inv = invocation();
  let allowed = true;
  const consumed = new DataSourceConsumption({
    read: async () => {
      if (!allowed) throw new Error('source denied');
      return 'original bytes';
    }
  });
  await consumed.resources.read(inv, source());
  allowed = false;
  await expect(consumed.validate()).rejects.toThrow('source denied');
});

it.each(['read', 'read-then-retained', 'retained-then-read'] as const)(
  'keeps exact live validation for %s even when retained access remains permitted',
  async (mode) => {
    const inv = invocation(),
      original = source();
    let current = true;
    const consumed = new DataSourceConsumption({
      authorizeRead: async () => {},
      read: async () => {
        if (!current) throw new Error('data_source_changed');
        return 'original bytes';
      }
    });
    if (mode === 'retained-then-read') await consumed.resources.authorizeRead!(inv, original);
    await consumed.resources.read(inv, original);
    if (mode === 'read-then-retained') await consumed.resources.authorizeRead!(inv, original);
    current = false;
    await expect(consumed.validate()).rejects.toThrow('data_source_changed');
  }
);

it('revalidates retained access without requiring historical bytes to remain current', async () => {
  const inv = invocation(),
    original = source();
  let allowed = true;
  const consumed = new DataSourceConsumption({
    authorizeRead: async () => {
      if (!allowed) throw new Error('source access revoked');
    },
    read: async () => {
      throw new Error('data_source_changed');
    }
  });
  await consumed.resources.authorizeRead!(inv, original);
  await expect(consumed.validate()).resolves.toBeUndefined();
  allowed = false;
  await expect(consumed.validate()).rejects.toThrow('source access revoked');
});

it('snapshots only consumed sources without exposing mutable retained invocation state', async () => {
  const inv = invocation(),
    original = source();
  const consumed = new DataSourceConsumption({ read: async () => 'original bytes' });
  expect(consumed.snapshot()).toEqual([]);
  await consumed.resources.read(inv, original);
  const snapshot = consumed.snapshot();
  expect(snapshot[0]?.invocation).not.toHaveProperty('signal');
  expect(snapshot[0]?.source).toEqual(original);
  expect(() => {
    snapshot[0]!.source.revision = 'changed externally';
  }).toThrow();
  expect(consumed.snapshot()[0]?.source.revision).toBe('1');
  inv.subjectId = newEntityId();
  expect(consumed.snapshot()[0]?.invocation.subjectId).not.toBe(inv.subjectId);
});

it('deduplicates reordered source fields only within the exact original invocation scope', async () => {
  const inv = invocation(),
    original = source();
  let validations = 0;
  const consumed = new DataSourceConsumption({
    read: async () => 'original bytes',
    authorizeRead: async () => {
      validations++;
    }
  });
  await consumed.resources.read(inv, original);
  const reordered: VersionRef = {
    readMode: original.readMode,
    digest: original.digest,
    revision: original.revision,
    resource: { ...original.resource }
  };
  await consumed.resources.read(inv, reordered);
  expect(consumed.snapshot()).toHaveLength(1);
  await consumed.validate();
  expect(validations).toBe(1);
  await consumed.resources.read({ ...inv, installationId: newEntityId() }, original);
  await consumed.resources.read({ ...inv, operationId: newEntityId() }, original);
  await consumed.resources.read({ ...inv, releaseDigest: 'sha256:' + 'c'.repeat(64) }, original);
  expect(consumed.snapshot()).toHaveLength(4);
  await consumed.validate();
  expect(validations).toBe(5);
});
