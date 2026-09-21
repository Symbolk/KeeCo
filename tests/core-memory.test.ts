import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  CoreMemoryGuide,
  CoreMemoryService,
  MemoryError,
  PgCoreMemoryAgentStore,
  PgCoreMemoryCollaborationStore,
  PgCoreMemoryIdentityStore,
  coreMemoryLayerLabel,
  coreMemoryReferencePath,
  decodeCoreMemoryValue,
  isValidCoreMemoryConsolidation,
  isValidCoreMemoryUpdate,
  isValidSha256Digest,
  loadBundledCoreMemoryGuide,
  type CoreMemoryActor,
  type CoreMemoryAgentStore,
  type CoreMemoryCollaborationAccess,
  type CoreMemoryCollaborationMemoryStore,
  type CoreMemoryCollaborator,
  type CoreMemoryDocument,
  type CoreMemoryEntityType,
  type CoreMemoryIdentitySnapshot,
  type CoreMemoryIdentityStore,
  type CoreMemoryUpdateRequest
} from '@keeco/memory';

/**
 * P16 batch 2 contract: core-memory domain rules (legacy sharedkernel/
 * corememory), the self/collaboration service permission matrix (legacy
 * orchestration/service/core_memory.go), and the PG stores over the
 * identity_tenants/identity_users/agents/collaborations memory columns with
 * the core_memory_patch CAS function (legacy 0286 migration shape).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const id = (prefix: string): string => `${prefix}-${randomBytes(4).toString('hex')}`;

// ---------- domain ----------

describe('core-memory domain', () => {
  it('decodes valid documents and enforces key presence and revision', () => {
    const value = decodeCoreMemoryValue({ text: 'hello', revision: 1 }, false);
    expect(value).toMatchObject({ text: 'hello', private: '', revision: 1 });
    expect(value.updatedAt).toBeUndefined();
    expect(() => decodeCoreMemoryValue({ text: 'x', revision: 0 }, false)).toThrow(MemoryError);
    expect(() => decodeCoreMemoryValue({ revision: 1 }, false)).toThrow(MemoryError);
    expect(() => decodeCoreMemoryValue({ text: 'x', revision: 1 }, true)).toThrow(MemoryError);
    expect(decodeCoreMemoryValue({ text: 'x', private: '', revision: 1 }, true).private).toBe('');
    expect(() => decodeCoreMemoryValue(null, false)).toThrow(MemoryError);
    expect(() => decodeCoreMemoryValue(['text'], false)).toThrow(MemoryError);
  });

  it('enforces the 128Ki rune limit and sha256 digest format', () => {
    const oversized = '字'.repeat(131073);
    expect(() => decodeCoreMemoryValue({ text: oversized, revision: 1 }, false)).toThrow(
      MemoryError
    );
    const atLimit = 'a'.repeat(131072);
    expect(decodeCoreMemoryValue({ text: atLimit, revision: 1 }, false).text).toBe(atLimit);
    expect(
      decodeCoreMemoryValue(
        { text: '', revision: 1, consolidationDigest: `sha256:${'a'.repeat(64)}` },
        false
      ).consolidationDigest
    ).toBe(`sha256:${'a'.repeat(64)}`);
    expect(() =>
      decodeCoreMemoryValue({ text: '', revision: 1, consolidationDigest: 'sha256:zz' }, false)
    ).toThrow(MemoryError);
    expect(isValidSha256Digest(`sha256:${'0'.repeat(64)}`)).toBe(true);
    expect(isValidSha256Digest(`SHA256:${'0'.repeat(64)}`)).toBe(false);
  });

  it('validates update and consolidation requests like the legacy guards', () => {
    const base: CoreMemoryUpdateRequest = {
      tenantId: 't',
      entityType: 'user',
      entityId: 'u',
      section: 'text',
      text: '',
      expectedRevision: 1,
      updatedBy: 'u',
      updatedAt: new Date()
    };
    expect(isValidCoreMemoryUpdate(base)).toBe(true);
    expect(isValidCoreMemoryUpdate({ ...base, tenantId: ' ' })).toBe(false);
    expect(isValidCoreMemoryUpdate({ ...base, expectedRevision: 0 })).toBe(false);
    expect(isValidCoreMemoryUpdate({ ...base, updatedAt: new Date(0) })).toBe(false);
    expect(isValidCoreMemoryUpdate({ ...base, text: 'x'.repeat(131073) })).toBe(false);
    const consolidation = {
      tenantId: 't',
      entityId: 'c',
      text: '',
      expectedRevision: 1,
      consolidationDigest: `sha256:${'b'.repeat(64)}`,
      updatedAt: new Date()
    };
    expect(isValidCoreMemoryConsolidation(consolidation)).toBe(true);
    expect(isValidCoreMemoryConsolidation({ ...consolidation, consolidationDigest: 'nope' })).toBe(
      false
    );
  });

  it('bundled guide is valid, composes in request order, and digests stably', () => {
    const guide = loadBundledCoreMemoryGuide();
    expect(guide.valid()).toBe(true);
    const composed = guide.compose('references/collaboration.md', 'references/tenant.md');
    expect(composed).toContain('核心记忆管理');
    expect(composed.split('\n\n---\n\n')).toHaveLength(3);
    // Duplicate paths are emitted once, unknown paths reject.
    const deduped = guide.compose('references/tenant.md', 'references/tenant.md');
    expect(deduped.split('\n\n---\n\n')).toHaveLength(2);
    expect(() => guide.compose('references/nope.md')).toThrow(MemoryError);
    expect(guide.digest('references/collaboration.md')).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(guide.digest()).toBe(guide.digest());
    expect(() => CoreMemoryGuide.create('instruction', {})).toThrow(MemoryError);
    expect(() => CoreMemoryGuide.create('', { ...{} })).toThrow(MemoryError);
  });

  it('maps entity/section pairs to reference paths like the legacy table', () => {
    expect(coreMemoryReferencePath('user', 'private')).toBe('references/user-private.md');
    expect(coreMemoryReferencePath('tenant', 'private')).toBeNull();
    expect(coreMemoryReferencePath('tenant', 'text')).toBe('references/tenant.md');
    expect(coreMemoryReferencePath('team', 'text')).toBe('references/team.md');
    expect(coreMemoryReferencePath('user', 'text')).toBe('references/user-public.md');
    expect(coreMemoryReferencePath('agent', 'text')).toBe('references/agent.md');
    expect(coreMemoryReferencePath('collaboration', 'text')).toBe('references/collaboration.md');
    expect(coreMemoryReferencePath('nope', 'text')).toBeNull();
    expect(coreMemoryLayerLabel('tenant')).toBe('全局记忆');
    expect(coreMemoryLayerLabel('unknown')).toBe('记忆');
  });
});

// ---------- service with in-memory fakes ----------

interface FixtureUser {
  id: string;
  label: string;
  text: string;
  private: string;
  revision: number;
}

interface FixtureAgent {
  id: string;
  label: string;
  text: string;
  revision: number;
}

function docOf(
  entityType: CoreMemoryEntityType,
  entityId: string,
  label: string,
  text: string,
  revision: number,
  privateText = ''
): CoreMemoryDocument {
  return {
    entityType,
    entityId,
    label,
    createdBy: '',
    memory: { text, private: privateText, revision }
  };
}

class FakeIdentityStore implements CoreMemoryIdentityStore {
  tenantText = '';
  tenantRevision = 1;
  users: FixtureUser[] = [];

  async snapshot(
    tenantId: string,
    viewerUserId: string,
    userIds: readonly string[]
  ): Promise<CoreMemoryIdentitySnapshot> {
    return {
      tenant: docOf('tenant', tenantId, tenantId, this.tenantText, this.tenantRevision),
      teams: [],
      users: this.users
        .filter((user) => userIds.includes(user.id))
        .map((user) =>
          docOf(
            'user',
            user.id,
            user.label,
            user.text,
            user.revision,
            user.id === viewerUserId ? user.private : ''
          )
        )
    };
  }

  async update(request: CoreMemoryUpdateRequest): Promise<CoreMemoryDocument> {
    if (request.entityType === 'tenant') {
      if (request.expectedRevision !== this.tenantRevision)
        throw new MemoryError('core_memory_revision_conflict', 'conflict');
      this.tenantText = request.text;
      this.tenantRevision += 1;
      return docOf(
        'tenant',
        request.entityId,
        request.tenantId,
        this.tenantText,
        this.tenantRevision
      );
    }
    const user = this.users.find((entry) => entry.id === request.entityId);
    if (!user || user.revision !== request.expectedRevision)
      throw new MemoryError('core_memory_revision_conflict', 'conflict');
    if (request.section === 'private') user.private = request.text;
    else user.text = request.text;
    user.revision += 1;
    return docOf('user', user.id, user.label, user.text, user.revision, user.private);
  }
}

class FakeAgentStore implements CoreMemoryAgentStore {
  agents: FixtureAgent[] = [];

  async snapshot(
    _tenantId: string,
    principalIds: readonly string[]
  ): Promise<CoreMemoryDocument[]> {
    return this.agents
      .filter((agent) => principalIds.includes(agent.id))
      .map((agent) => docOf('agent', agent.id, agent.label, agent.text, agent.revision));
  }

  async update(request: CoreMemoryUpdateRequest): Promise<CoreMemoryDocument> {
    const agent = this.agents.find((entry) => entry.id === request.entityId);
    if (!agent || agent.revision !== request.expectedRevision)
      throw new MemoryError('agent_memory_revision_conflict', 'conflict');
    agent.text = request.text;
    agent.revision += 1;
    return docOf('agent', agent.id, agent.label, agent.text, agent.revision);
  }
}

class FakeCollaborationMemoryStore implements CoreMemoryCollaborationMemoryStore {
  text = '';
  revision = 1;
  title = '协作';

  async getCollaborationMemory(
    _actor: CoreMemoryActor,
    collaborationId: string
  ): Promise<CoreMemoryDocument> {
    return docOf('collaboration', collaborationId, this.title, this.text, this.revision);
  }

  async updateCollaborationMemory(
    _actor: CoreMemoryActor,
    request: CoreMemoryUpdateRequest
  ): Promise<CoreMemoryDocument> {
    if (request.expectedRevision !== this.revision)
      throw new MemoryError('collaboration_memory_revision_conflict', 'conflict');
    this.text = request.text;
    this.revision += 1;
    return docOf('collaboration', request.entityId, this.title, this.text, this.revision);
  }
}

class FakeCollaborationAccess implements CoreMemoryCollaborationAccess {
  member = true;
  collaborators: CoreMemoryCollaborator[] = [];

  async requireMembership(_actor: CoreMemoryActor, _collaborationId: string): Promise<void> {
    if (!this.member)
      throw new MemoryError(
        'collaboration_membership_required',
        'Core memory requires an active collaboration membership.'
      );
  }

  async listCollaborators(): Promise<readonly CoreMemoryCollaborator[]> {
    return this.collaborators;
  }
}

const ACTOR: CoreMemoryActor = { tenantId: 't-1', userId: 'u-self' };

function makeService(): {
  service: CoreMemoryService;
  identities: FakeIdentityStore;
  agents: FakeAgentStore;
  memory: FakeCollaborationMemoryStore;
  access: FakeCollaborationAccess;
} {
  const identities = new FakeIdentityStore();
  const agents = new FakeAgentStore();
  const memory = new FakeCollaborationMemoryStore();
  const access = new FakeCollaborationAccess();
  const service = new CoreMemoryService({
    collaborations: access,
    memory,
    identities,
    agents,
    guide: loadBundledCoreMemoryGuide(),
    now: () => new Date('2026-09-18T06:00:00Z')
  });
  return { service, identities, agents, memory, access };
}

describe('core-memory service', () => {
  it('SelfMemory returns the editable self view with private visible', async () => {
    const { service, identities } = makeService();
    identities.users.push({
      id: 'u-self',
      label: '自己',
      text: '公开',
      private: '私有',
      revision: 3
    });
    identities.tenantText = '全局规则';
    const snapshot = await service.selfMemory(ACTOR);
    expect(snapshot.user).toMatchObject({
      layer: 'user',
      canEditText: true,
      canViewPrivate: true,
      canEditPrivate: true
    });
    expect(snapshot.user.document.memory).toMatchObject({
      text: '公开',
      private: '私有',
      revision: 3
    });
    expect(snapshot.tenant).toMatchObject({ layer: 'tenant', canEditText: false });
    expect(snapshot.tenant.document.memory.text).toBe('全局规则');
    expect(snapshot.teams).toEqual([]);
    await expect(service.selfMemory({ tenantId: ' ', userId: 'u' })).rejects.toMatchObject({
      code: 'core_memory_self_invalid'
    });
    await expect(
      service.selfMemory({ tenantId: 't-1', userId: 'u-missing' })
    ).rejects.toMatchObject({ code: 'core_memory_self_not_found' });
  });

  it('UpdateSelfMemory performs a CAS update on the user document', async () => {
    const { service, identities } = makeService();
    identities.users.push({ id: 'u-self', label: '自己', text: '', private: '', revision: 1 });
    const updated = await service.updateSelfMemory({
      actor: ACTOR,
      section: 'private',
      text: '仅自己可见',
      expectedRevision: 1
    });
    expect(updated.document.memory.private).toBe('仅自己可见');
    expect(updated.document.memory.revision).toBe(2);
    await expect(
      service.updateSelfMemory({ actor: ACTOR, section: 'text', text: 'x', expectedRevision: 1 })
    ).rejects.toMatchObject({ code: 'core_memory_revision_conflict' });
    await expect(
      service.updateSelfMemory({
        actor: ACTOR,
        section: 'nope' as never,
        text: 'x',
        expectedRevision: 2
      })
    ).rejects.toMatchObject({ code: 'core_memory_update_invalid' });
  });

  it('Snapshot assembles layers, strips other users private memory, and computes roles', async () => {
    const { service, identities, agents, memory, access } = makeService();
    identities.tenantText = 'T';
    identities.users.push(
      { id: 'u-self', label: '我', text: '我的公开', private: '我的私有', revision: 1 },
      { id: 'u-peer', label: '同事', text: '同事公开', private: '同事私有', revision: 1 }
    );
    agents.agents.push({ id: 'a-1', label: '助手', text: '代理记忆', revision: 1 });
    memory.text = '协作事实';
    access.collaborators = [
      { principalType: 'human', principalId: 'u-self', role: 'contributor', status: 'active' },
      { principalType: 'human', principalId: 'u-peer', role: 'viewer', status: 'active' },
      { principalType: 'agent', principalId: 'a-1', role: 'executor', status: 'active' },
      { principalType: 'agent', principalId: 'a-gone', role: 'executor', status: 'removed' }
    ];
    const snapshot = await service.snapshot(ACTOR, 'c-1');
    expect(snapshot.documents.map((view) => view.layer)).toEqual([
      'tenant',
      'user',
      'user',
      'agent',
      'collaboration'
    ]);
    const self = snapshot.documents.find((view) => view.document.entityId === 'u-self');
    const peer = snapshot.documents.find((view) => view.document.entityId === 'u-peer');
    expect(self?.document.memory.private).toBe('我的私有');
    expect(self?.canEditText).toBe(true);
    expect(peer?.document.memory.private).toBe('');
    expect(peer?.canViewPrivate).toBe(false);
    const collaboration = snapshot.documents.at(-1);
    expect(collaboration?.canEditText).toBe(true);
    // Two active humans → private memory is never exposed to agents.
    expect(snapshot.privateMemoryAvailableToAgents).toBe(false);
    expect(self?.privateAvailableToAgents).toBe(false);
    // Contributions: every layer present with the five legacy labels.
    expect(snapshot.contributions.map((c) => c.label)).toEqual([
      '全局',
      '团队',
      '协作用户',
      '智能体',
      '协作记忆'
    ]);
    const totalCharacters = snapshot.contributions.reduce((sum, c) => sum + c.characters, 0);
    expect(totalCharacters).toBeGreaterThan(0);
    expect(snapshot.contributions.reduce((sum, c) => sum + c.percent, 0)).toBeGreaterThan(0);
  });

  it('Snapshot marks private availability only when the sole human is the actor', async () => {
    const { service, identities, access } = makeService();
    identities.users.push({ id: 'u-self', label: '我', text: '', private: '私有', revision: 1 });
    access.collaborators = [
      { principalType: 'human', principalId: 'u-self', role: 'owner', status: 'active' },
      { principalType: 'agent', principalId: 'a-1', role: 'executor', status: 'active' }
    ];
    const snapshot = await service.snapshot(ACTOR, 'c-1');
    expect(snapshot.privateMemoryAvailableToAgents).toBe(true);
    expect(
      snapshot.documents.find((view) => view.document.entityId === 'u-self')
        ?.privateAvailableToAgents
    ).toBe(true);
    access.member = false;
    await expect(service.snapshot(ACTOR, 'c-1')).rejects.toMatchObject({
      code: 'collaboration_membership_required'
    });
  });

  it('Update enforces the permission matrix and CAS through the owning store', async () => {
    const { service, identities, memory, access } = makeService();
    identities.users.push(
      { id: 'u-self', label: '我', text: '原文', private: '', revision: 1 },
      { id: 'u-peer', label: '同事', text: '同事', private: '同事私有', revision: 1 }
    );
    memory.text = '协作原文';
    access.collaborators = [
      { principalType: 'human', principalId: 'u-self', role: 'viewer', status: 'active' },
      { principalType: 'human', principalId: 'u-peer', role: 'owner', status: 'active' }
    ];
    // Unknown document → 404 code.
    await expect(
      service.update({
        actor: ACTOR,
        collaborationId: 'c-1',
        entityType: 'user',
        entityId: 'u-nobody',
        section: 'text',
        text: 'x',
        expectedRevision: 1
      })
    ).rejects.toMatchObject({ code: 'core_memory_not_found' });
    // Other user's private section → 403 code.
    await expect(
      service.update({
        actor: ACTOR,
        collaborationId: 'c-1',
        entityType: 'user',
        entityId: 'u-peer',
        section: 'private',
        text: 'x',
        expectedRevision: 1
      })
    ).rejects.toMatchObject({ code: 'core_memory_edit_forbidden' });
    // Viewer role cannot edit the collaboration document.
    await expect(
      service.update({
        actor: ACTOR,
        collaborationId: 'c-1',
        entityType: 'collaboration',
        entityId: 'c-1',
        section: 'text',
        text: 'x',
        expectedRevision: 1
      })
    ).rejects.toMatchObject({ code: 'core_memory_edit_forbidden' });
    // Owner role path: promote the actor and update the collaboration memory.
    access.collaborators = [
      { principalType: 'human', principalId: 'u-self', role: 'owner', status: 'active' },
      { principalType: 'human', principalId: 'u-peer', role: 'viewer', status: 'active' }
    ];
    const updated = await service.update({
      actor: ACTOR,
      collaborationId: 'c-1',
      entityType: 'collaboration',
      entityId: 'c-1',
      section: 'text',
      text: '确认的事实',
      expectedRevision: 1
    });
    expect(updated.document.memory).toMatchObject({ text: '确认的事实', revision: 2 });
  });

  it('Write initializes only empty sections and rejects re-initialization', async () => {
    const { service, identities, access } = makeService();
    identities.users.push({ id: 'u-self', label: '我', text: '', private: '', revision: 1 });
    access.collaborators = [
      { principalType: 'human', principalId: 'u-self', role: 'owner', status: 'active' }
    ];
    await expect(
      service.write({
        actor: ACTOR,
        collaborationId: 'c-1',
        entityType: 'user',
        entityId: 'u-self',
        section: 'text',
        text: '  ',
        expectedRevision: 1
      })
    ).rejects.toMatchObject({ code: 'core_memory_write_empty' });
    const written = await service.write({
      actor: ACTOR,
      collaborationId: 'c-1',
      entityType: 'user',
      entityId: 'u-self',
      section: 'text',
      text: '初始内容',
      expectedRevision: 1
    });
    expect(written.document.memory.text).toBe('初始内容');
    await expect(
      service.write({
        actor: ACTOR,
        collaborationId: 'c-1',
        entityType: 'user',
        entityId: 'u-self',
        section: 'text',
        text: '覆盖',
        expectedRevision: 2
      })
    ).rejects.toMatchObject({ code: 'core_memory_already_initialized' });
  });

  it('RecallCoreMemory composes the guide with labeled sections and honors privacy', async () => {
    const { service, identities, memory, access } = makeService();
    // Everything blank → empty recall, no guide.
    identities.users.push({ id: 'u-self', label: '我', text: '', private: '', revision: 1 });
    access.collaborators = [
      { principalType: 'human', principalId: 'u-self', role: 'owner', status: 'active' }
    ];
    await expect(service.recallCoreMemory(ACTOR, 'c-1')).resolves.toBe('');
    identities.tenantText = '全局约定';
    identities.users[0]!.text = '我的偏好';
    identities.users[0]!.private = '只给代理看的私有';
    memory.text = '协作事实';
    const recalled = await service.recallCoreMemory(ACTOR, 'c-1');
    expect(recalled).toContain('核心记忆管理'); // guide instruction
    expect(recalled).toContain('[全局记忆 · t-1]\n全局约定');
    expect(recalled).toContain('[协作用户记忆 · 我]\n我的偏好');
    expect(recalled).toContain('[用户私有 · 我]\n只给代理看的私有');
    expect(recalled).toContain('[协作记忆 · 协作]\n协作事实');
    // A second human hides the private section from the recall.
    access.collaborators = [
      ...access.collaborators,
      { principalType: 'human', principalId: 'u-peer', role: 'viewer', status: 'active' }
    ];
    const recalledShared = await service.recallCoreMemory(ACTOR, 'c-1');
    expect(recalledShared).not.toContain('用户私有');
  });
});

// ---------- PostgreSQL stores ----------

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('core-memory stores (PostgreSQL)', () => {
  async function makePg() {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    return {
      pool,
      identities: new PgCoreMemoryIdentityStore(pool),
      agents: new PgCoreMemoryAgentStore(pool),
      memory: new PgCoreMemoryCollaborationStore(pool)
    };
  }

  async function seedUser(pool: import('pg').Pool, tenantId: string): Promise<string> {
    const userId = id('usr');
    await pool.query(
      `INSERT INTO identity_users (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'active', '[]', 'x', now(), now())`,
      [userId, tenantId, `${userId}@test.local`, `用户${userId.slice(-4)}`]
    );
    return userId;
  }

  async function seedCollaboration(pool: import('pg').Pool, tenantId: string, userId: string) {
    const collaborationId = id('col');
    await pool.query(
      `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
       VALUES ($1, $2, $3, 'general', 'chat', $4, now(), now())`,
      [collaborationId, tenantId, id('ws'), `协作${collaborationId.slice(-4)}`]
    );
    await pool.query(
      `INSERT INTO collaboration_participants
         (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, created_at, updated_at)
       VALUES ($1, $2, 'human', $3, 'owner', 'collaboration', 'active', $3, now(), now())`,
      [id('prt'), collaborationId, userId]
    );
    return collaborationId;
  }

  it('identity store seeds the tenant lazily and CAS-updates user memory', async () => {
    const { pool, identities } = await makePg();
    const tenantId = id('t');
    const userId = await seedUser(pool, tenantId);
    const snapshot = await identities.snapshot(tenantId, userId, [userId]);
    expect(snapshot.tenant).toMatchObject({ entityType: 'tenant', entityId: tenantId });
    expect(snapshot.tenant.memory).toMatchObject({ text: '', revision: 1 });
    expect(snapshot.teams).toEqual([]);
    expect(snapshot.users).toHaveLength(1);
    expect(snapshot.users[0]!.memory).toMatchObject({ text: '', private: '', revision: 1 });
    // CAS update: revision bumps, updatedAt is stamped.
    const updated = await identities.update({
      tenantId,
      entityType: 'user',
      entityId: userId,
      section: 'private',
      text: '私有偏好',
      expectedRevision: 1,
      updatedBy: userId,
      updatedAt: new Date()
    });
    expect(updated.memory).toMatchObject({ private: '私有偏好', revision: 2 });
    expect(typeof updated.memory.updatedAt).toBe('string');
    await expect(
      identities.update({
        tenantId,
        entityType: 'user',
        entityId: userId,
        section: 'text',
        text: 'x',
        expectedRevision: 1,
        updatedBy: userId,
        updatedAt: new Date()
      })
    ).rejects.toMatchObject({ code: 'core_memory_revision_conflict' });
    // The database contract check rejects oversize text.
    await expect(
      identities.update({
        tenantId,
        entityType: 'user',
        entityId: userId,
        section: 'text',
        text: 'x'.repeat(131073),
        expectedRevision: 2,
        updatedBy: userId,
        updatedAt: new Date()
      })
    ).rejects.toThrow();
    // Tenant update path requires entityId === tenantId.
    const tenantDoc = await identities.update({
      tenantId,
      entityType: 'tenant',
      entityId: tenantId,
      section: 'text',
      text: '全局约定',
      expectedRevision: 1,
      updatedBy: userId,
      updatedAt: new Date()
    });
    expect(tenantDoc.memory).toMatchObject({ text: '全局约定', revision: 2 });
    await expect(
      identities.update({
        tenantId,
        entityType: 'tenant',
        entityId: 'other',
        section: 'text',
        text: 'x',
        expectedRevision: 2,
        updatedBy: userId,
        updatedAt: new Date()
      })
    ).rejects.toMatchObject({ code: 'core_memory_target_invalid' });
  });

  it('identity snapshot strips private memory for non-viewer users in SQL', async () => {
    const { pool, identities } = await makePg();
    const tenantId = id('t');
    const viewer = await seedUser(pool, tenantId);
    const peer = await seedUser(pool, tenantId);
    await identities.update({
      tenantId,
      entityType: 'user',
      entityId: peer,
      section: 'private',
      text: '同事私有',
      expectedRevision: 1,
      updatedBy: peer,
      updatedAt: new Date()
    });
    const snapshot = await identities.snapshot(tenantId, viewer, [viewer, peer]);
    const peerDoc = snapshot.users.find((doc) => doc.entityId === peer);
    expect(peerDoc?.memory.private).toBe('');
    expect(peerDoc?.memory.revision).toBe(2);
  });

  it('agent store snapshots labels and CAS-updates with legacy conflict code', async () => {
    const { pool, agents } = await makePg();
    const tenantId = id('t');
    const agentId = id('agt');
    await pool.query(
      `INSERT INTO agents (id, tenant_id, name, created_by, updated_by) VALUES ($1, $2, $3, 'seed', 'seed')`,
      [agentId, tenantId, '测试智能体']
    );
    const docs = await agents.snapshot(tenantId, [agentId, 'missing']);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ entityType: 'agent', entityId: agentId, label: '测试智能体' });
    expect(docs[0]!.memory).toMatchObject({ text: '', revision: 1 });
    const updated = await agents.update({
      tenantId,
      entityType: 'agent',
      entityId: agentId,
      section: 'text',
      text: '代理记忆',
      expectedRevision: 1,
      updatedBy: 'u-1',
      updatedAt: new Date()
    });
    expect(updated.memory).toMatchObject({ text: '代理记忆', revision: 2 });
    await expect(
      agents.update({
        tenantId,
        entityType: 'agent',
        entityId: agentId,
        section: 'text',
        text: 'y',
        expectedRevision: 1,
        updatedBy: 'u-1',
        updatedAt: new Date()
      })
    ).rejects.toMatchObject({ code: 'agent_memory_revision_conflict' });
    await expect(
      agents.update({
        tenantId,
        entityType: 'agent',
        entityId: agentId,
        section: 'private',
        text: 'y',
        expectedRevision: 2,
        updatedBy: 'u-1',
        updatedAt: new Date()
      })
    ).rejects.toMatchObject({ code: 'agent_memory_update_invalid' });
  });

  it('collaboration store updates memory and records the legacy event', async () => {
    const { pool, memory } = await makePg();
    const tenantId = id('t');
    const userId = await seedUser(pool, tenantId);
    const collaborationId = await seedCollaboration(pool, tenantId, userId);
    const actor: CoreMemoryActor = { tenantId, userId };
    const current = await memory.getCollaborationMemory(actor, collaborationId);
    expect(current.memory).toMatchObject({ text: '', revision: 1 });
    const updated = await memory.updateCollaborationMemory(actor, {
      tenantId,
      entityType: 'collaboration',
      entityId: collaborationId,
      section: 'text',
      text: '确认的事实',
      expectedRevision: 1,
      updatedBy: userId,
      updatedAt: new Date()
    });
    expect(updated.memory).toMatchObject({ text: '确认的事实', revision: 2 });
    // Legacy CollaborationMemoryUpdatedEvent row with {"revision": n} payload.
    const events = await pool.query(
      `SELECT type, payload FROM collaboration_events WHERE collaboration_id=$1 ORDER BY seq`,
      [collaborationId]
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({
      type: 'collaboration.memory.updated',
      payload: { revision: 2 }
    });
    // Consolidation sets the digest and records a second event.
    const digest = `sha256:${'c'.repeat(64)}`;
    const consolidated = await memory.consolidateCollaborationMemory(actor, {
      tenantId,
      entityId: collaborationId,
      text: '压缩后的协作记忆',
      expectedRevision: 2,
      consolidationDigest: digest,
      updatedAt: new Date()
    });
    expect(consolidated.memory).toMatchObject({
      text: '压缩后的协作记忆',
      revision: 3,
      consolidationDigest: digest
    });
    const after = await pool.query(
      `SELECT seq, payload FROM collaboration_events WHERE collaboration_id=$1 ORDER BY seq`,
      [collaborationId]
    );
    expect(after.rows.map((row: { seq: string }) => Number(row.seq))).toEqual([1, 2]);
    await expect(
      memory.updateCollaborationMemory(actor, {
        tenantId,
        entityType: 'collaboration',
        entityId: collaborationId,
        section: 'text',
        text: 'stale',
        expectedRevision: 2,
        updatedBy: userId,
        updatedAt: new Date()
      })
    ).rejects.toMatchObject({ code: 'collaboration_memory_revision_conflict' });
    // A non-member cannot read the collaboration memory at all.
    const outsider = await seedUser(pool, tenantId);
    await expect(
      memory.getCollaborationMemory({ tenantId, userId: outsider }, collaborationId)
    ).rejects.toMatchObject({ code: 'collaboration_not_found' });
  });
});
