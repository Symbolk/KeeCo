import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AccountClaimPlanStore } from '@keeco/session';
import type { AccountClaimPrincipalProofPort, ClaimProofVerification } from '@keeco/identity';
import { registerSyncTransportRoutes } from '../apps/api/src/sync-transport.js';

/**
 * Account-claim route hardening (A03 static audits, interfaces.md §10
 * three-call chain) — WRITTEN, NOT RUN; A05 executes it in the unified
 * isolated verification phase.
 *
 * Bare Fastify over STRUCTURAL fakes: what must not drift here is the ROUTE
 * policy, not the stores — (a) `from` binds to the authenticated caller's
 * own account on BOTH faces, and an accountless caller is refused
 * (`claim_source_unbound`), never passed through; (b) the same-human fact
 * is server-verified through A02's principal-bound port and the body flag
 * is OVERWRITTEN, never trusted; without the face planning refuses
 * `account_claim_unproven` (fail-closed); (c) the supersede-intent
 * enumeration is SERVER-DERIVED through the principal-filtered port — the
 * request DTO carries no `openIntents` at all, and a missing intents face
 * refuses planning; (d) `/execute` runs only the STORED server plan: an
 * unknown planId is 404, a tampered echo is 409, and the executor receives
 * the durable plan, never the client's shape; (e) the side-effecting merge
 * driver runs only on `/execute` (claimControl) and a refused authorization
 * never reaches the sync steps.
 */

const TENANT = 'tenant-claim';
const USER = 'user-1';
const ACCOUNT = 'acct-1';

const REMOTE = { accountId: 'acct-remote', attestedBy: 'cloud', attestation: 'att-1' };

const planRequestBody = (overrides: Record<string, unknown> = {}) => ({
  tenantId: TENANT,
  from: { principal: { type: 'user', id: USER }, accountId: ACCOUNT },
  to: { principal: { type: 'user', id: 'user-remote' }, accountId: REMOTE.accountId },
  provenSameHuman: true,
  remote: REMOTE,
  fromPreference: null,
  toPreference: null,
  createdAt: new Date().toISOString(),
  ...overrides
});

describe('data: account-claim route hardening (three-call chain)', () => {
  const apps: FastifyInstance[] = [];
  let app: FastifyInstance;
  let proofCalls: Array<{
    tenantId: string;
    principalType: string;
    principalId: string;
    remoteAccountId: string;
  }>;
  let intentCalls: Array<{
    tenantId: string;
    limit: number;
    principalType: string;
    principalId: string;
  }>;
  let cursorCalls: Array<{ tenantId: string; limit: number; principalId: string }>;
  let authorizeCalls: number;
  let executeCalls: number;
  let executedPlans: unknown[];
  let createdPlans: unknown[];
  let proven: boolean;
  let authorizeOutcome: { kind: string; reason?: string };
  let withProofs: boolean;
  let withIntents: boolean;
  let withAuthorizer: boolean;
  let principalAccountId: string | undefined;
  /**
   * What the durable store actually holds. `/execute` binds and runs the
   * STORED plan (the echo is only digest-checked), so a case that needs the
   * stored source to be foreign must say so here — editing only the echo
   * would test the digest check instead.
   */
  let storedOverride: Record<string, unknown>;

  const proofs: AccountClaimPrincipalProofPort = {
    verifySameHumanForPrincipal: async (input) => {
      proofCalls.push({
        tenantId: input.tenantId,
        principalType: input.principal.type,
        principalId: input.principal.id,
        remoteAccountId: input.remote.accountId
      });
      const verification: ClaimProofVerification = proven
        ? {
            provenSameHuman: true,
            localAccountId: input.principal.id,
            remoteAccountId: input.remote.accountId
          }
        : {
            provenSameHuman: false,
            localAccountId: input.principal.id,
            remoteAccountId: input.remote.accountId,
            reason: 'local_account_inactive'
          };
      return verification;
    }
  };

  const intents = {
    listOpenIntents: async (
      tenantId: string,
      limit: number,
      principal?: { type: string; id: string }
    ) => {
      intentCalls.push({
        tenantId,
        limit,
        principalType: principal?.type ?? '',
        principalId: principal?.id ?? ''
      });
      return [
        {
          requestKey: 'rk-source-1',
          digest: 'sha256:intent',
          resourceKind: 'session' as const,
          resourceId: 'res-1',
          operation: 'upsert' as const,
          payload: {},
          createdAt: new Date().toISOString()
        }
      ];
    },
    listCursors: async (
      tenantId: string,
      principal: { type: string; id: string },
      limit: number
    ) => {
      cursorCalls.push({ tenantId, limit, principalId: principal.id });
      return [
        {
          resourceKind: 'session' as const,
          resourceId: 'res-1',
          checkpointId: 'cp-source-1',
          updatedAt: new Date().toISOString()
        }
      ];
    }
  };

  const authorizer = {
    authorizeClaim: async (request: { survivor: 'local' | 'remote' }) => {
      authorizeCalls += 1;
      expect(request.survivor).toBe('local');
      return authorizeOutcome;
    }
  };

  /** The durable server-planned shape the store answers with. */
  const storedPlan = (overrides: Record<string, unknown> = {}) => ({
    planId: 'account-claim:stored0000000000',
    tenantId: TENANT,
    from: { principal: { type: 'user', id: USER }, accountId: ACCOUNT },
    to: { principal: { type: 'user', id: 'user-remote' }, accountId: REMOTE.accountId },
    createdAt: new Date().toISOString(),
    steps: [],
    digest: 'sha256:stored-plan-digest',
    ...overrides
  });

  const store: AccountClaimPlanStore = {
    create: async (plan: Parameters<AccountClaimPlanStore['create']>[0]) => {
      createdPlans.push(plan);
      return 'created';
    },
    read: async (planId: string) =>
      planId === 'account-claim:stored0000000000' ? (storedPlan(storedOverride) as never) : null,
    listReceipts: async () => [],
    recordReceipt: async () => 'recorded'
  } as unknown as AccountClaimPlanStore;

  const executor = {
    execute: async (plan: unknown) => {
      executeCalls += 1;
      executedPlans.push(plan);
      return { planId: 'account-claim:stored0000000000', status: 'completed', receipts: [] };
    }
  };

  const boot = async () => {
    app = Fastify();
    apps.push(app);
    registerSyncTransportRoutes(app, {
      // The claim routes never touch these; minimal structural stand-ins.
      service: {} as never,
      handoffStore: {} as never,
      claims: {
        store,
        executor: executor as never,
        ...(withProofs ? { proofs } : {}),
        ...(withIntents ? { intents } : {}),
        ...(withAuthorizer ? { authorizer } : {})
      },
      resolvePrincipal: () => ({
        tenantId: TENANT,
        principal: { type: 'user', id: USER },
        ...(principalAccountId === undefined ? {} : { accountId: principalAccountId })
      })
    });
    await app.ready();
  };

  afterAll(async () => {
    for (const instance of apps) await instance.close().catch(() => undefined);
  });

  beforeEach(() => {
    proofCalls = [];
    intentCalls = [];
    cursorCalls = [];
    authorizeCalls = 0;
    executeCalls = 0;
    executedPlans = [];
    createdPlans = [];
    proven = true;
    authorizeOutcome = { kind: 'merged' };
    withProofs = true;
    withIntents = true;
    withAuthorizer = true;
    principalAccountId = ACCOUNT;
    storedOverride = {};
  });

  it('refuses planning without the proof face — a client self-attestation never plans', async () => {
    withProofs = false;
    await boot();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/plan',
      payload: planRequestBody()
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'refused',
      reason: 'account_claim_unproven',
      blockers: ['proofs_not_composed']
    });
    expect(executeCalls).toBe(0);
  });

  it('refuses planning without the intents face — a client-reported list is never trusted', async () => {
    withIntents = false;
    await boot();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/plan',
      payload: planRequestBody()
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'refused',
      reason: 'open_intents_not_composed',
      blockers: ['open_intents_not_composed']
    });
    expect(executeCalls).toBe(0);
  });

  it('rejects a body that still carries openIntents or checkpoints — the DTO owns no such fields', async () => {
    await boot();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/plan',
      payload: planRequestBody({ openIntents: [], checkpoints: [] })
    });
    expect(response.statusCode).toBe(400);
    expect((response.json() as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
  });

  it('derives the supersede-intent enumeration server-side through the principal filter', async () => {
    await boot();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/plan',
      payload: planRequestBody({ provenSameHuman: false })
    });
    // proven=false in the BODY, but the port proves true ⇒ the plan builds
    // from the SERVER's intent enumeration, not anything the body reported.
    expect(response.statusCode).toBe(200);
    expect(proofCalls).toHaveLength(1);
    expect(proofCalls[0]).toEqual({
      tenantId: TENANT,
      principalType: 'account',
      principalId: ACCOUNT,
      remoteAccountId: REMOTE.accountId
    });
    expect(intentCalls).toEqual([
      { tenantId: TENANT, limit: 1000, principalType: 'user', principalId: USER }
    ]);
    expect(cursorCalls).toEqual([{ tenantId: TENANT, limit: 1000, principalId: USER }]);
    const body = response.json() as {
      status: string;
      plan: { planId: string; steps: Array<{ stepId: string }> };
    };
    expect(body.status).toBe('planned');
    expect(body.plan.steps.map((step) => step.stepId)).toContain('supersede-intent:rk-source-1');
    expect(body.plan.steps.map((step) => step.stepId)).toContain(
      'drop-checkpoint:session:res-1:cp-source-1'
    );
    // Planning persists the plan — /execute later runs only stored shapes.
    expect(createdPlans).toHaveLength(1);
    expect((createdPlans[0] as { planId: string }).planId).toBe(body.plan.planId);
  });

  it('refuses planning when the port does not prove the same human', async () => {
    proven = false;
    await boot();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/plan',
      payload: planRequestBody()
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'refused',
      reason: 'local_account_inactive',
      blockers: ['same_human_unproven']
    });
  });

  it('refuses an accountless caller — claim_source_unbound on both faces', async () => {
    principalAccountId = undefined;
    await boot();
    const plan = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/plan',
      payload: planRequestBody()
    });
    expect(plan.statusCode).toBe(403);
    expect((plan.json() as { error: { code: string } }).error.code).toBe('claim_source_unbound');

    const execute = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/execute',
      payload: { plan: storedPlan() }
    });
    expect(execute.statusCode).toBe(403);
    expect((execute.json() as { error: { code: string } }).error.code).toBe('claim_source_unbound');
    expect(executeCalls).toBe(0);
  });

  it('binds `from` to the caller: another account is 403 on both faces', async () => {
    await boot();
    const other = planRequestBody({
      from: { principal: { type: 'user', id: USER }, accountId: 'acct-someone-else' }
    });
    const plan = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/plan',
      payload: other
    });
    expect(plan.statusCode).toBe(403);
    expect((plan.json() as { error: { code: string } }).error.code).toBe('claim_source_not_caller');

    // On /execute the binding runs against the STORED plan's source (the
    // echo is digest-checked first): a durable plan whose source is someone
    // else's account never executes for this caller, even with a matching
    // echo. The store — not the body — carries the foreign source.
    const foreignSource = {
      from: { principal: { type: 'user', id: USER }, accountId: 'acct-someone-else' }
    };
    storedOverride = foreignSource;
    const execute = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/execute',
      payload: { plan: storedPlan(foreignSource) }
    });
    expect(execute.statusCode).toBe(403);
    expect((execute.json() as { error: { code: string } }).error.code).toBe(
      'claim_source_not_caller'
    );
    expect(executeCalls).toBe(0);
  });

  it('runs only stored server plans: unknown planId 404, tampered echo 409', async () => {
    await boot();
    const fabricated = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/execute',
      payload: { plan: storedPlan({ planId: 'account-claim:notplanned000000' }) }
    });
    expect(fabricated.statusCode).toBe(404);

    // A tampered echo is the DIGEST disagreement (the echoed digest is what
    // the route compares against the durable plan's); the stored shape is
    // what would run, so a divergent digest must stop before the executor.
    const tampered = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/execute',
      payload: {
        plan: storedPlan({
          steps: [
            {
              stepId: 'supersede-intent:injected',
              action: 'supersede-intent',
              ref: 'injected',
              resourceKind: 'session' as const,
              resourceId: 'res-9',
              detail: 'injected'
            }
          ],
          digest: 'sha256:tampered-echo-digest'
        })
      }
    });
    expect(tampered.statusCode).toBe(409);
    expect((tampered.json() as { error: { code: string } }).error.code).toBe(
      'claim_plan_shape_mismatch'
    );
    expect(executeCalls).toBe(0);
  });

  it('drives the merge authorization before the sync steps, and a refusal stops execution', async () => {
    await boot();
    authorizeOutcome = { kind: 'refused', reason: 'remote_attestation_missing' };
    const refused = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/execute',
      payload: {
        plan: storedPlan(),
        claimControl: {
          localToken: 'tok-l',
          remoteToken: 'tok-r',
          remote: REMOTE,
          survivor: 'local'
        }
      }
    });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({
      error: { code: 'claim_authorization_refused', reason: 'remote_attestation_missing' }
    });
    expect(authorizeCalls).toBe(1);
    expect(executeCalls).toBe(0);

    authorizeOutcome = { kind: 'merged' };
    const merged = await app.inject({
      method: 'POST',
      url: '/api/v1/account-claims/execute',
      payload: {
        plan: storedPlan(),
        claimControl: {
          localToken: 'tok-l',
          remoteToken: 'tok-r',
          remote: REMOTE,
          survivor: 'local'
        }
      }
    });
    expect(merged.statusCode).toBe(200);
    expect(authorizeCalls).toBe(2);
    expect(executeCalls).toBe(1);
    // The executor received the STORED durable plan, not the client echo.
    expect((executedPlans[0] as { digest: string }).digest).toBe('sha256:stored-plan-digest');
  });
});
