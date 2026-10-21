import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage/local';
import {
  RepositoryPushStore,
  RepositoryPushVerifier,
  repositoryPushSubmissionsTable,
  repositoryPushVerificationsTable,
  repositoryPushVerificationsIndex
} from '@keeco/plugins/builtin/project-files';
import type { RemoteRepositoryView, RepositoryPushReview } from '@keeco/contracts';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-push-verification-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const filename = join(root, 'state.sqlite');
  const db = await SqliteDatabase.open(filename);
  cleanup.push(() => db.close());
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)');
  const access = {
    accountId: newEntityId(),
    connectionId: newEntityId(),
    validate: vi.fn(async () => {})
  };
  await db.query('INSERT INTO identity_accounts(id) VALUES(?)', [access.accountId]);
  await db.query(repositoryPushSubmissionsTable);
  await db.query(repositoryPushVerificationsTable);
  await db.query(repositoryPushVerificationsIndex);
  const store = new RepositoryPushStore(db, 'sqlite');
  const request = {
    projectId: newEntityId(),
    owner: 'owner',
    repo: 'app',
    branch: 'feature/中文',
    expectedRevision: 'a'.repeat(64),
    commandKey: 'verification-command'
  };
  const review: RepositoryPushReview = {
    projectId: request.projectId,
    provider: 'github',
    repository: 'owner/app',
    externalRepositoryId: '42',
    branch: request.branch,
    sourceBranch: 'main',
    sourceCommit: 'b'.repeat(40),
    remoteCommit: null,
    revision: request.expectedRevision,
    commits: [],
    truncated: false,
    unavailableReason: null
  };
  const record = (await store.claim(access, request, 'identity', review)).record;
  record.status = 'unknown';
  record.writeAttempt = 'may-have-started';
  await store.save(access, record);
  const repository = {
    provider: 'github',
    externalId: '42',
    owner: 'owner',
    name: 'app',
    fullName: 'owner/app'
  } as RemoteRepositoryView;
  const read = vi.fn(async () => review.sourceCommit);
  const verifier = new RepositoryPushVerifier(store);
  return {
    db,
    filename,
    store,
    access,
    request,
    lookup: {
      projectId: request.projectId,
      owner: request.owner,
      repo: request.repo,
      commandKey: request.commandKey
    },
    review,
    record,
    repository,
    read,
    verifier
  };
}
it('records exact remote evidence without changing the original uncertain write, even after a late writer saves', async () => {
  const f = await fixture();
  const verified = await f.verifier.verify(f.access, f.repository, f.lookup, f.read);
  expect(f.read).toHaveBeenCalledExactlyOnceWith('feature/中文');
  expect(verified).toMatchObject({
    status: 'unknown',
    writeAttempt: 'may-have-started',
    verification: {
      matches: true,
      observedCommit: f.review.sourceCommit,
      submissionId: f.record.id
    }
  });
  expect(verified.verification!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  await f.store.save(f.access, { ...f.record, status: 'rejected', writeAttempt: 'reported' });
  expect((await f.store.list(f.access, 'github', f.request))[0]).toMatchObject({
    status: 'rejected',
    verification: verified.verification
  });
  await f.db.close();
  const reopened = await SqliteDatabase.open(f.filename);
  cleanup.push(() => reopened.close());
  expect(
    (await new RepositoryPushStore(reopened, 'sqlite').list(f.access, 'github', f.request))[0]!
      .verification
  ).toEqual(verified.verification);
});
it('retains differing observations as inconclusive and never converts read failures to rejection or disappearance', async () => {
  const f = await fixture();
  await f.verifier.verify(f.access, f.repository, f.lookup, f.read);
  f.read.mockResolvedValue('c'.repeat(40));
  const different = await f.verifier.verify(f.access, f.repository, f.lookup, f.read);
  expect(different).toMatchObject({
    status: 'unknown',
    verification: { matches: false, observedCommit: 'c'.repeat(40) }
  });
  f.read.mockRejectedValue(new Error('404 or connection unavailable'));
  await expect(f.verifier.verify(f.access, f.repository, f.lookup, f.read)).rejects.toThrow();
  expect((await f.store.list(f.access, 'github', f.request))[0]!.verification).toEqual(
    different.verification
  );
  expect((await f.db.query('SELECT id FROM repository_push_verifications')).rows).toHaveLength(2);
});
it('refuses foreign owners, connections, projects and replaced repository identity before reading the branch', async () => {
  const f = await fixture();
  for (const access of [
    { ...f.access, accountId: newEntityId() },
    { ...f.access, connectionId: newEntityId() }
  ])
    await expect(f.verifier.verify(access, f.repository, f.lookup, f.read)).rejects.toMatchObject({
      code: 'project_denied'
    });
  await expect(
    f.verifier.verify(f.access, f.repository, { ...f.lookup, projectId: newEntityId() }, f.read)
  ).rejects.toMatchObject({ code: 'project_denied' });
  await expect(
    f.verifier.verify(f.access, { ...f.repository, externalId: 'another' }, f.lookup, f.read)
  ).rejects.toMatchObject({ code: 'project_conflict' });
  expect(f.read).not.toHaveBeenCalled();
  expect((await f.db.query('SELECT id FROM repository_push_verifications')).rows).toEqual([]);
});
it('finds a specific old command outside the latest 50 records', async () => {
  const f = await fixture();
  for (let index = 0; index < 51; index++)
    await f.store.claim(
      f.access,
      { ...f.request, commandKey: `later-command-${index}` },
      'identity',
      f.review
    );
  const { commandKey: _key, ...target } = f.request;
  const recent = await f.store.list(f.access, 'github', target);
  expect(recent).toHaveLength(50);
  expect(recent.some((item) => item.id === f.record.id)).toBe(false);
  expect((await f.verifier.verify(f.access, f.repository, f.lookup, f.read)).id).toBe(f.record.id);
});
it('does not retain an observation after authority is revoked during the read or when the returned commit is malformed', async () => {
  const f = await fixture();
  f.read.mockResolvedValue('not-a-commit');
  await expect(f.verifier.verify(f.access, f.repository, f.lookup, f.read)).rejects.toMatchObject({
    code: 'project_unavailable'
  });
  f.read.mockImplementation(async () => {
    f.access.validate.mockRejectedValue(new Error('revoked'));
    return f.review.sourceCommit;
  });
  await expect(f.verifier.verify(f.access, f.repository, f.lookup, f.read)).rejects.toThrow(
    'revoked'
  );
  expect((await f.db.query('SELECT id FROM repository_push_verifications')).rows).toEqual([]);
});
