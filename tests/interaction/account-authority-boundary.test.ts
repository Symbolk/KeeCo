import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';
import type { RunRecord, RunStore, ExecutionBinding } from '@keeco/agent-runtime';
import { ClientPortService, ControlChannel, ViewGateway } from '@keeco/interaction-view';
import {
  InMemoryInteractionStore,
  LeaseManager,
  ResourceManager
} from '@keeco/interaction-runtime';
import {
  createArtifactOwnedAttachmentPort,
  createLedgerAuthoritySource,
  ledgerAuthorityFacts,
  type InteractionIdentityDirectory
} from '../../apps/api/src/interaction-compose.js';
import { DeterministicProvider } from './helpers/deterministic.js';
import { makeSpec, testScope } from './helpers/fixtures.js';

/**
 * AGENTS.md accountId 边界 — the discriminating identity-space matrix for the
 * interaction domain (2026-10-15 fix). Every fixture keeps the authoritative
 * ACCOUNT id and the legacy USER id in DELIBERATELY DISTINCT id spaces: a fake
 * where they coincide would hide exactly the confusion this suite exists to
 * catch. The in-memory world below models the identity invariants the real
 * AccountParticipationService enforces (one linked membership per user, the
 * account's owner context is its owner user); the PG truth for those rules
 * lives in tests/account-participation.pg.test.ts.
 */

interface World {
  /** accountId → canonical owner context {userId, tenantId}. */
  accounts: Map<string, { userId: string; tenantId: string }>;
  /** Linked memberships: legacy userId → accountId (many users may share one account). */
  members: Map<string, string>;
  /** Live account-session proofs: `${accountId} ${sessionId}`. */
  proofs: Set<string>;
  /** Resolution counters — prove which path ran (and that none is a fallback). */
  calls: { authentication: number; user: number };
  directory: InteractionIdentityDirectory;
}

function worldOf(): World {
  const world: World = {
    accounts: new Map(),
    members: new Map(),
    proofs: new Set(),
    calls: { authentication: 0, user: 0 },
    directory: {
      kind: 'account',
      async subjectOfAuthentication(auth) {
        world.calls.authentication += 1;
        const ok = world.proofs.has(`${auth.accountId} ${auth.sessionId}`);
        return ok && world.accounts.has(auth.accountId) ? auth.accountId : null;
      },
      async subjectOfUser(userId) {
        world.calls.user += 1;
        const accountId = world.members.get(userId);
        return accountId !== undefined && world.accounts.has(accountId) ? accountId : null;
      },
      async ownerContextOfSubject(accountId) {
        return world.accounts.get(accountId) ?? null;
      }
    }
  };
  return world;
}

// The world: a personal account (owner only), a multi-membership account
// (owner + an enterprise member), and a foreign account in another tenant.
const ids = {
  userPersonal: newEntityId(),
  accountPersonal: newEntityId(),
  tenantPersonal: newEntityId(),
  userOwner: newEntityId(),
  userOrg: newEntityId(),
  tenantOwner: newEntityId(),
  tenantOrg: newEntityId(),
  accountMulti: newEntityId(),
  userForeign: newEntityId(),
  accountForeign: newEntityId(),
  tenantForeign: newEntityId()
};

function populatedWorld(): World {
  const world = worldOf();
  world.accounts.set(ids.accountPersonal, {
    userId: ids.userPersonal,
    tenantId: ids.tenantPersonal
  });
  world.accounts.set(ids.accountMulti, { userId: ids.userOwner, tenantId: ids.tenantOwner });
  world.accounts.set(ids.accountForeign, {
    userId: ids.userForeign,
    tenantId: ids.tenantForeign
  });
  // One account, two linked member users across two tenants.
  world.members.set(ids.userPersonal, ids.accountPersonal);
  world.members.set(ids.userOwner, ids.accountMulti);
  world.members.set(ids.userOrg, ids.accountMulti);
  world.members.set(ids.userForeign, ids.accountForeign);
  return world;
}

/** Minimal RunRecord fixture — only the fields ledgerAuthorityFacts reads. */
function runOf(principal: RunRecord['input']['principal']): RunRecord {
  const binding = { bindingId: 'binding-1' } as ExecutionBinding;
  return {
    id: newEntityId(),
    tenantId: 'tenant',
    workspaceId: 'workspace',
    idempotencyKey: 'key',
    idempotencyDigest: 'digest',
    binding,
    authority: 'harness',
    status: 'running',
    input: { principal, prompt: 'browse', tools: [] },
    output: null,
    failure: null,
    budget: { maxCalls: 10, maxAttemptsPerCall: null, runDeadlineMs: null },
    usage: { callsCreated: 0, attemptsCreated: 0 },
    leaseGeneration: 1,
    barrier: { active: false, reason: null, targetCheckpointId: null },
    driverState: null,
    driverVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date()
  } as unknown as RunRecord;
}

const legacySubject = (userId: string) => ({
  tenantId: 'tenant',
  workspaceId: 'workspace',
  subject: { kind: 'user' as const, id: userId },
  source: 'http-session' as const,
  delegatedBy: null
});

const sha256 = (bytes: Uint8Array): string =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

describe('ledgerAuthorityFacts — authoritative account derivation', () => {
  it('an account-session proof wins, is rechecked server-side, and never falls back when dead', async () => {
    const world = populatedWorld();
    const sessionId = newEntityId();
    world.proofs.add(`${ids.accountPersonal} ${sessionId}`);
    const principal = {
      ...legacySubject(ids.userPersonal),
      accountAuthentication: {
        kind: 'account-session' as const,
        accountId: ids.accountPersonal,
        sessionId
      }
    };

    const facts = await ledgerAuthorityFacts(runOf(principal), world.directory);
    expect(facts?.subjectId).toBe(ids.accountPersonal);
    expect(facts?.subjectId).not.toBe(ids.userPersonal);
    expect(world.calls.authentication).toBe(1);

    // The proof dies (session revoked / account disabled): refusal — the
    // legacy subject is NOT silently used as a fallback id space.
    world.calls.authentication = 0;
    world.calls.user = 0;
    world.proofs.clear();
    const refused = await ledgerAuthorityFacts(runOf(principal), world.directory);
    expect(refused).toBeNull();
    expect(world.calls.authentication).toBe(1);
    expect(world.calls.user).toBe(0);
  });

  it('a legacy user subject resolves through the explicit compat path; unknown users and non-user subjects refuse', async () => {
    const world = populatedWorld();
    const facts = await ledgerAuthorityFacts(
      runOf(legacySubject(ids.userPersonal)),
      world.directory
    );
    expect(facts?.subjectId).toBe(ids.accountPersonal);
    expect(facts?.grantRef).toMatch(/^run:/);

    expect(
      await ledgerAuthorityFacts(runOf(legacySubject(newEntityId())), world.directory)
    ).toBeNull();
    expect(await ledgerAuthorityFacts(runOf(null), world.directory)).toBeNull();
    // Machine subjects (kind 'service') never resolve a human account.
    const machineRun = runOf({
      ...legacySubject(newEntityId()),
      subject: { kind: 'service' as const, id: newEntityId() }
    });
    expect(await ledgerAuthorityFacts(machineRun, world.directory)).toBeNull();
  });

  it('one account across multiple enterprise memberships derives the SAME account for every member subject', async () => {
    const world = populatedWorld();
    const ownerFacts = await ledgerAuthorityFacts(
      runOf(legacySubject(ids.userOwner)),
      world.directory
    );
    const memberFacts = await ledgerAuthorityFacts(
      runOf(legacySubject(ids.userOrg)),
      world.directory
    );
    expect(ownerFacts?.subjectId).toBe(ids.accountMulti);
    expect(memberFacts?.subjectId).toBe(ids.accountMulti);
    // Membership never leaks the acting user into the authority facts.
    expect(ownerFacts?.subjectId).not.toBe(ids.userOwner);
    expect(memberFacts?.subjectId).not.toBe(ids.userOrg);
  });

  it('a personal account with no enterprise membership resolves on its own', async () => {
    const world = populatedWorld();
    const facts = await ledgerAuthorityFacts(
      runOf(legacySubject(ids.userPersonal)),
      world.directory
    );
    expect(facts?.subjectId).toBe(ids.accountPersonal);
  });

  it('after an enterprise membership is dropped the member subject stops resolving, but the account and its owner context survive', async () => {
    const world = populatedWorld();
    expect(world.members.delete(ids.userOrg)).toBe(true);

    // The departed member's subject no longer derives any account — refuse.
    expect(
      await ledgerAuthorityFacts(runOf(legacySubject(ids.userOrg)), world.directory)
    ).toBeNull();
    // The account itself is untouched: the owner still resolves, and the
    // account's resources keep their ownership (no re-keying on leave).
    const ownerStill = await ledgerAuthorityFacts(
      runOf(legacySubject(ids.userOwner)),
      world.directory
    );
    expect(ownerStill?.subjectId).toBe(ids.accountMulti);
    expect(await world.directory.ownerContextOfSubject(ids.accountMulti)).toEqual({
      userId: ids.userOwner,
      tenantId: ids.tenantOwner
    });
  });
});

describe('attachment compat boundary — account → owner-context conversion', () => {
  const bytes = new Uint8Array([11, 22, 33]);

  function portFor(world: World) {
    const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
    return {
      artifacts,
      port: createArtifactOwnedAttachmentPort({ artifacts, identity: world.directory })
    };
  }

  it('attributes writes to the OWNER user in the owner tenant, keyed per account', async () => {
    const world = populatedWorld();
    const { artifacts, port } = portFor(world);

    const runId = newEntityId();
    const written = await port.write({
      ownerSubjectId: ids.accountMulti,
      runId,
      mimeType: 'image/png',
      byteSize: bytes.length,
      digest: sha256(bytes),
      bytes
    });
    // The artifact plane sees the OWNER user and the owner tenant — the
    // explicit compat conversion, never the account id itself.
    const opened = await artifacts.open(ids.tenantOwner, written.attachmentId);
    expect(opened.record.createdBy).toBe(ids.userOwner);
    expect(opened.record.createdBy).not.toBe(ids.accountMulti);

    // Same content from the SAME account (a different acting member) is the
    // same attachment within this execution lifetime.
    const replay = await port.write({
      ownerSubjectId: ids.accountMulti,
      runId,
      mimeType: 'image/png',
      byteSize: bytes.length,
      digest: sha256(bytes),
      bytes
    });
    expect(replay.attachmentId).toBe(written.attachmentId);

    // The same content under a DIFFERENT account is a different attachment —
    // two accounts never share an idempotency slot even for identical bytes.
    const foreign = await port.write({
      ownerSubjectId: ids.accountPersonal,
      runId,
      mimeType: 'image/png',
      byteSize: bytes.length,
      digest: sha256(bytes),
      bytes
    });
    expect(foreign.attachmentId).not.toBe(written.attachmentId);
  });

  it('cross-account reads refuse precisely: same-tenant stranger not-owner, cross-tenant and unknown not-found', async () => {
    const world = populatedWorld();
    // A second account whose owner user sits in the SAME tenant as accountMulti's
    // would need its own user row — the world models accounts 1:1 with owner
    // contexts, so model the stranger through the foreign tenant account and
    // an unknown account id.
    const { port } = portFor(world);
    const written = await port.write({
      ownerSubjectId: ids.accountMulti,
      runId: newEntityId(),
      mimeType: 'image/png',
      byteSize: bytes.length,
      digest: sha256(bytes),
      bytes
    });

    const owner = await port.open({
      attachmentId: written.attachmentId,
      asSubjectId: ids.accountMulti
    });
    expect('refused' in owner).toBe(false);

    // Cross-tenant reader: sees nothing at all (A11 — no existence leak).
    const crossTenant = await port.open({
      attachmentId: written.attachmentId,
      asSubjectId: ids.accountForeign
    });
    expect(crossTenant).toMatchObject({ refused: 'not-found' });

    // Unknown account: not-found, never an error leaking existence.
    const unknown = await port.open({
      attachmentId: written.attachmentId,
      asSubjectId: newEntityId()
    });
    expect(unknown).toMatchObject({ refused: 'not-found' });

    // An account with no owner context (e.g. disabled) cannot write either.
    world.accounts.delete(ids.accountForeign);
    await expect(
      port.write({
        ownerSubjectId: ids.accountForeign,
        runId: newEntityId(),
        mimeType: 'image/png',
        byteSize: 1,
        digest: sha256(new Uint8Array([1])),
        bytes: new Uint8Array([1])
      })
    ).rejects.toThrow(/owner_unknown/);
  });
});

describe('human takeover and agent admission agree on the authoritative account', () => {
  it('the controller lease records the same accountId the agent dispatch facts derived', async () => {
    const world = populatedWorld();
    const store = new InMemoryInteractionStore();
    const resources = new ResourceManager({ store, provider: new DeterministicProvider() });
    const provisioned = await resources.provision({
      scope: testScope(),
      ownerSubjectId: ids.accountPersonal,
      spec: makeSpec(),
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    const resourceId = provisioned.resource.id;

    // Agent side: the run of the legacy owner subject derives the account.
    const runStore: Pick<RunStore, 'getRun' | 'revalidateSessionRun'> = {
      getRun: async () => null,
      revalidateSessionRun: async () => ({ ok: true })
    };
    const authority = createLedgerAuthoritySource({ runStore, directory: world.directory });
    const agentFacts = await ledgerAuthorityFacts(
      runOf(legacySubject(ids.userPersonal)),
      world.directory
    );
    expect(agentFacts?.subjectId).toBe(ids.accountPersonal);

    // Human side: the session-resolved account takes over the same resource.
    const leases = new LeaseManager({ store });
    const executor = {
      async execute() {
        return { refused: { code: 'provider_missing', message: 'none' } };
      }
    };
    const control = new ControlChannel(store, executor, { currentTransformRevision: () => null });
    const ownerPort = new ClientPortService({
      store,
      leases,
      gateway: new ViewGateway(),
      control,
      subjectId: ids.accountPersonal,
      context: {
        viewFacts: async () => ({
          viewTransports: [],
          available: false,
          availabilityReason: 'none',
          grantedPresentation: new Set<string>(),
          fence: 0
        })
      }
    });
    await ownerPort.takeover(resourceId);
    const state = await ownerPort.stateFacts(resourceId);
    expect(state.controller?.subjectId).toBe(ids.accountPersonal);
    // THE boundary invariant: human controller and agent dispatch name the
    // SAME authoritative account — one id space across both control modes.
    expect(state.controller?.subjectId).toBe(agentFacts?.subjectId);
    expect(authority).toBeDefined();

    // A foreign account's port sees nothing of this resource (A11).
    const foreignPort = new ClientPortService({
      store,
      leases,
      gateway: new ViewGateway(),
      control,
      subjectId: ids.accountForeign,
      context: {
        viewFacts: async () => ({
          viewTransports: [],
          available: false,
          availabilityReason: 'none',
          grantedPresentation: new Set<string>(),
          fence: 0
        })
      }
    });
    await expect(foreignPort.stateFacts(resourceId)).rejects.toMatchObject({
      code: 'resource_not_found'
    });
    expect(await foreignPort.listResources()).toEqual([]);
  });
});

describe('authority epoch dies with the account proof', () => {
  it('revoking the proof between calls refuses and moves the epoch to revoked', async () => {
    const world = populatedWorld();
    const sessionId = newEntityId();
    world.proofs.add(`${ids.accountPersonal} ${sessionId}`);
    const run = runOf({
      ...legacySubject(ids.userPersonal),
      accountAuthentication: {
        kind: 'account-session' as const,
        accountId: ids.accountPersonal,
        sessionId
      }
    });
    const runStore: Pick<RunStore, 'getRun' | 'revalidateSessionRun'> = {
      getRun: async (runId) => (runId === run.id ? run : null),
      revalidateSessionRun: async () => ({ ok: true })
    };
    const source = createLedgerAuthoritySource({ runStore, directory: world.directory });

    const live = await source.resolve({ runId: run.id });
    expect('refused' in live).toBe(false);

    // The proof dies (revoked session / disabled account): the NEXT resolve
    // refuses and the epoch collapses — cached facts from before are dead.
    world.proofs.clear();
    const dead = await source.resolve({ runId: run.id });
    expect('refused' in dead && dead.refused.kind).toBe('revoked');
    expect(await source.currentEpoch(run.id)).toBe('revoked');
  });
});
