import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { sessionToolEvidence } from '@keeco/agent-runtime';
import { sessionItemEvidence } from '@keeco/plugins/builtin/sessions';
import { SessionEvidenceReader } from '../packages/execution-plane/src/session-evidence.js';
import { evidenceFixture } from './fixtures/session-evidence.js';

// Real SQL predicates; the Session fixture tests protocol, not model behavior.
it.each(['read', 'dependency', 'summary'] as const)(
  'retains source predicates until the final %s read finishes',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-session-read-interval-'));
    const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
    try {
      await db.query('CREATE TABLE source_permission(allowed INTEGER)');
      await db.query('INSERT INTO source_permission VALUES(1)');
      const f = await evidenceFixture();
      const reference = `native-call:${f.trace.runId}:${f.trace.callId}`;
      await f.store.foldItemEvent(f.scope, 'session', { ...f.fold, itemId: reference });
      const section = {
        ...f.section,
        text: JSON.stringify({ traceReference: reference, trace: f.trace, truncated: false })
      };
      const evidence = sessionToolEvidence([section])[0]!;
      f.run.input.sessionContext!.sections = [section];
      await f.store.foldItemEvent(f.scope, 'session', {
        itemId: 'compaction:interval',
        kind: 'notice',
        parentItemId: null,
        audience: 'members',
        throughSeq: 1,
        payload: {
          compacted: true,
          automatic: true,
          summary: 'Original summary',
          sourceInputSeq: 1,
          sourceDigest: 'original',
          summaryProvenance: {
            version: 'keeco-session-summary-provenance-v1',
            sourceDigest: 'original',
            sources: [{ kind: 'tool', ...evidence }]
          }
        },
        now: new Date(1)
      });
      const [item] = await f.store.listItems(f.scope, 'session', {
        afterSeq: -1,
        limit: 2,
        itemIds: ['compaction:interval']
      });
      const summary = {
        text: 'Original summary',
        summarySource: {
          sessionId: 'session',
          itemId: item!.itemId,
          fingerprint: sessionItemEvidence(item!).fingerprint
        }
      };
      let sourceAuthorized = false;
      let revoke = false;
      let revoked = false;
      let sourceItemReads = 0;
      let sourceMembershipReads = 0;
      const remove = async () => {
        if (revoke && !revoked) {
          await db.query('UPDATE source_permission SET allowed=0');
          revoked = true;
        }
      };
      const originalItems = f.store.readItemEvidence.bind(f.store);
      vi.spyOn(f.store, 'readItemEvidence').mockImplementation(async (...args) => {
        if (sourceAuthorized && ++sourceItemReads === 2 && mode === 'dependency') await remove();
        return originalItems(...args);
      });
      const originalMemberships = f.store.listMemberships.bind(f.store);
      vi.spyOn(f.store, 'listMemberships').mockImplementation(async (...args) => {
        if (sourceAuthorized) {
          sourceMembershipReads++;
          if (
            (mode === 'read' && sourceMembershipReads === 1) ||
            (mode === 'summary' && sourceMembershipReads === 2)
          )
            await remove();
        }
        return originalMemberships(...args);
      });
      const options = {
        store: f.store,
        messages: f.messages,
        readInterval: <T>(task: () => Promise<T>) => db.withReadConsumerGuard(task),
        authorizeSources: async () => {
          await db.withCommitGuard(
            [{ sql: 'SELECT 1 FROM source_permission WHERE allowed=1', expectRows: 1 }],
            () => db.query('SELECT 1')
          );
          sourceAuthorized = true;
          return [true];
        }
      };
      const reader = new SessionEvidenceReader(options);
      const consume = () =>
        mode === 'summary'
          ? reader.readSummarySources(f.run, summary, () => true)
          : mode === 'dependency'
            ? reader.readDependency(f.run, evidence)
            : reader.read(f.run, evidence.reference, evidence.digest);
      await consume();
      sourceAuthorized = false;
      sourceItemReads = 0;
      sourceMembershipReads = 0;
      revoke = true;
      const outcome = await consume().then(
        () => 'disclosed',
        (error: unknown) => error
      );
      expect(revoked).toBe(true);
      expect(outcome).toBeInstanceOf(Error);
      await db.query('UPDATE source_permission SET allowed=1');
      revoke = false;
      await consume();
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it.each(['abort', 'run'] as const)(
  'rejects %s during the final SQLite read fence',
  async (ending) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-session-read-final-'));
    const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
    try {
      const f = await evidenceFixture();
      const controller = new AbortController();
      let taskFinished = false;
      let finalFence = false;
      const originalQuery = db.query.bind(db);
      const querySpy = vi.spyOn(db, 'query').mockImplementation(async (...args) => {
        if (taskFinished && args[0] === 'SELECT 1') {
          finalFence = true;
          if (ending === 'abort') controller.abort();
          else Object.assign(f.run.input.principal!.subject, { id: 'changed-after-source' });
          await Promise.resolve();
        }
        return originalQuery(...args);
      });
      const reader = new SessionEvidenceReader({
        store: f.store,
        messages: f.messages,
        readInterval: (task) =>
          db.withReadConsumerGuard(async () => {
            const value = await task();
            taskFinished = true;
            return value;
          }),
        authorizeSources: async () => [true]
      });
      try {
        const outcome = await reader
          .read(f.run, f.evidence.reference, f.evidence.digest, controller.signal)
          .then(
            () => 'disclosed',
            (error: unknown) => error
          );
        expect(finalFence).toBe(true);
        expect(outcome).toBeInstanceOf(Error);
      } finally {
        querySpy.mockRestore();
      }
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
