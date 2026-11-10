import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { RepositoryPushStore } from '@keeco/plugins/builtin/project-files';
import type { RepositoryPushReview } from '@keeco/contracts';
import { dropTestSchema } from './helpers/bounded-test-database.js';
const endpoint = (connection: string) => {
  const url = new URL(connection);
  return `${['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? 'loopback' : url.hostname}:${url.port || 5432}${url.pathname}`;
};
const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
suite('repository push admission in isolated PostgreSQL', () => {
  it('atomically admits one writer, restores receipts across owners and scopes reads to the current account and connection', async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw Error('Independent test database required');
    for (const path of ['config/local.yaml', '.local/dev.yaml'])
      if (existsSync(path)) {
        const daily = await loadConfig(path);
        if (
          daily.database &&
          endpoint(daily.database.connectionString) === endpoint(config.database.connectionString)
        )
          throw Error('Shared daily database refused');
      }
    const schema = `repository_pushes_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...config.database, schema }, () => {});
    let created = false;
    try {
      await pool.query(`CREATE SCHEMA "${schema}"`);
      created = true;
      await pool.query('CREATE TABLE identity_accounts(id text PRIMARY KEY)');
      const accountId = newEntityId();
      await pool.query('INSERT INTO identity_accounts(id) VALUES($1)', [accountId]);
      await pool.query(await readFile('migrations/0296_repository_push_submissions.sql', 'utf8'));
      await pool.query(await readFile('migrations/0297_repository_push_verifications.sql', 'utf8'));
      const access = { accountId, connectionId: newEntityId(), validate: async () => {} };
      const request = {
        projectId: newEntityId(),
        owner: 'owner',
        repo: 'app',
        branch: 'main',
        expectedRevision: 'a'.repeat(64),
        commandKey: 'push-command'
      };
      const review: RepositoryPushReview = {
        projectId: request.projectId,
        provider: 'github',
        repository: 'owner/app',
        externalRepositoryId: '42',
        revision: request.expectedRevision,
        branch: 'main',
        sourceBranch: 'main',
        sourceCommit: 'b'.repeat(40),
        remoteCommit: null,
        commits: [],
        truncated: false,
        unavailableReason: null
      };
      const first = new RepositoryPushStore(pool, 'postgres'),
        second = new RepositoryPushStore(pool, 'postgres');
      const results = await Promise.all([
        first.claim(access, request, 'identity', review),
        second.claim(access, request, 'identity', review)
      ]);
      expect(results.filter((result) => result.claimed)).toHaveLength(1);
      expect(results[0]!.record.id).toEqual(results[1]!.record.id);
      const record = {
        ...results[0]!.record,
        status: 'unknown' as const,
        writeAttempt: 'may-have-started' as const,
        message: '结果未确认'
      };
      await first.save(access, record);
      expect(await second.find(access, request, 'identity')).toEqual(record);
      expect(await second.list(access, 'github', request)).toEqual([record]);
      expect(await second.list(access, 'gitee', request)).toEqual([]);
      expect(await second.list(access, 'github', { ...request, projectId: newEntityId() })).toEqual(
        []
      );
      expect(await second.list({ ...access, accountId: newEntityId() }, 'github', request)).toEqual(
        []
      );
      expect(
        await second.list({ ...access, connectionId: newEntityId() }, 'github', request)
      ).toEqual([]);
      expect(
        await second.find({ ...access, accountId: newEntityId() }, request, 'identity')
      ).toBeNull();
      expect(
        await second.find({ ...access, connectionId: newEntityId() }, request, 'identity')
      ).toBeNull();
      await expect(
        second.find(access, { ...request, branch: 'other' }, 'identity')
      ).rejects.toMatchObject({ code: 'project_conflict' });
      const verified = await second.observe(access, record, record.sourceCommit);
      expect(verified.verification?.matches).toBe(true);
      await first.save(access, { ...record, status: 'rejected' });
      expect((await second.list(access, 'github', request))[0]).toMatchObject({
        status: 'rejected',
        verification: verified.verification
      });
      const differing = await first.observe(access, record, 'c'.repeat(40));
      expect((await second.list(access, 'github', request))[0]?.verification).toEqual(
        differing.verification
      );
      expect((await pool.query('SELECT id FROM repository_push_verifications')).rows).toHaveLength(
        2
      );
    } finally {
      if (created) await dropTestSchema(pool, schema);
      await pool.end();
    }
  });
});
