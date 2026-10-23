import { newEntityId } from '@keeco/ids';
import { describe, expect, it } from 'vitest';
import { InMemoryModelCatalogStore, ProviderCredentialResolver } from '@keeco/model-gateway';
import { SecretsBox } from '@keeco/secrets';
import {
  isBindingIntact,
  type ExecutionBinding,
  type ExecutionPrincipal,
  type ExecutionTarget,
  type ToolCapability
} from '@keeco/agent-runtime';
import {
  createPersonalLocalSessionLoop,
  createPersonalLocalSubmissionResolver
} from '../packages/execution-plane/dist/personal-local-session-execution.js';
import type { SubmissionResolver } from '../packages/agent-runtime/src/execution/resolver.js';
import type { RunFactsPort } from '../packages/execution-plane/dist/session-advance.js';

/**
 * A2 session-lane ports (resume 2026-10-18 A04-2, 二十二轮): the submission
 * resolver that lets a personal-local session input seal a REAL execution
 * binding over the host's own catalog, and the scheduler-driven loop that
 * claims queued inputs through the same single-flight pump that dispatches
 * the model calls. Composition semantics here; the end-to-end claim→deliver
 * →submit→dispatch chain is the unified-session scheduler suites' domain.
 *
 * Not run during the development freeze; A05 executes it at unified
 * verification.
 */

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const providerId = newEntityId();
const modelId = newEntityId();
const tenantId = 'tenant-a';
const workspaceId = 'ws-1';
const userId = 'user-1';
const scope = { tenantId, workspaceId };

const principal: ExecutionPrincipal = {
  tenantId,
  workspaceId,
  subject: { kind: 'user', id: userId },
  source: 'http-session',
  delegatedBy: null
};

/** Seeds exactly one usable tenant model: provider + enabled model + route. */
async function seedCatalog(
  store: InMemoryModelCatalogStore,
  credentials: ProviderCredentialResolver
): Promise<string> {
  await store.createProvider({
    id: providerId,
    tenantId,
    providerKey: 'loopback',
    name: 'Loopback',
    baseUrl: 'http://127.0.0.1:9/v1',
    credentialRef: credentials.seal('sk-local-only'),
    rpmLimit: null,
    tpmLimit: null,
    spendLimitMicros: null,
    status: 'active',
    ownerUserId: null
  });
  await store.createModel({
    id: modelId,
    tenantId,
    providerId: providerId,
    ownerUserId: null,
    modelId: 'gpt-loopback',
    legacyModelIds: [],
    upstreamModelId: 'gpt-loopback-upstream',
    upstreamModelName: null,
    baseModelName: null,
    name: { zh: 'Loopback' },
    modelVendor: null,
    modelTypes: [],
    modelFeatures: [],
    protocolCapabilities: null,
    webSearchEnabled: false,
    contextLength: null,
    maxOutputTokens: null,
    modelSource: null,
    pricing: null,
    status: 'enabled'
  });
  await store.syncDefaultRoute({
    tenantId,
    modelCatalogId: modelId,
    providerId: providerId,
    upstreamModelId: 'gpt-loopback-upstream',
    priority: 100,
    weight: 100,
    complianceTags: [],
    protocolCapabilities: null,
    protocol: 'openai.chat',
    status: 'enabled'
  });
  return modelId;
}

const activeIdentity = {
  getUser: async (id: string) => (id === userId ? { status: 'active' } : null)
};

const makeResolver = (
  over: {
    store?: InMemoryModelCatalogStore;
    credentials?: ProviderCredentialResolver;
    identity?: { getUser(userId: string): Promise<{ status: string } | null> };
  } = {}
): SubmissionResolver => {
  const store = over.store ?? new InMemoryModelCatalogStore();
  const credentials =
    over.credentials ?? new ProviderCredentialResolver(new SecretsBox({ allowDevFallback: true }));
  return createPersonalLocalSubmissionResolver({
    catalog: store,
    credentials,
    identity: over.identity ?? activeIdentity,
    // Model-only target (二十一轮): the same instance a composition dispatches on.
    targets: [],
    scope
  });
};

const submission = (key: string) => ({
  idempotencyKey: key,
  prompt: '你好',
  tools: [],
  budget: { runDeadlineMs: 60_000 }
});

const resolveCall = (resolver: SubmissionResolver, over: Record<string, unknown> = {}) =>
  resolver.resolveForSubmission({
    submission: submission('sess:input_1'),
    principal,
    scope,
    agent: null,
    existing: null,
    ...over
  });

describe('personal-local session execution (A2 session-lane slice)', () => {
  describe('createPersonalLocalSubmissionResolver', () => {
    it('refuses an empty catalog with model_unavailable — no binding without a model', async () => {
      const resolver = makeResolver();
      const result = await resolveCall(resolver);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe('model_unavailable');
        expect(result.message).toContain('no enabled default model');
      }
    });

    it('seals an intact binding over a seeded catalog row', async () => {
      const store = new InMemoryModelCatalogStore();
      const credentials = new ProviderCredentialResolver(
        new SecretsBox({ allowDevFallback: true })
      );
      await seedCatalog(store, credentials);
      const resolver = makeResolver({ store, credentials });
      const result = await resolveCall(resolver);
      expect(result.ok).toBe(true);
      if (result.ok) {
        // The sealed binding must satisfy the ledger's own integrity check —
        // this is exactly what submitRun re-verifies on the next turn.
        expect(isBindingIntact(result.binding)).toBe(true);
        expect(result.binding.model).not.toBeNull();
        expect(result.binding.model?.modelCatalogId).toBe(modelId);
        expect(result.binding.agent).toBeNull();
        expect(result.binding.tools).toEqual([]);
        expect(result.binding.principal.subject.id).toBe(userId);
      }
    });

    it('revalidates selected local plugin tools and refuses them after removal', async () => {
      const store = new InMemoryModelCatalogStore();
      const credentials = new ProviderCredentialResolver(
        new SecretsBox({ allowDevFallback: true })
      );
      await seedCatalog(store, credentials);
      let available = true;
      const selection = {
        cordis: { sourceNamespace: 'bundled', packageKey: 'office' },
        operations: ['session.office']
      };
      const capability: ToolCapability = {
        id: 'session.office',
        version: '1.0.0',
        sideEffect: 'none',
        inputSchema: { type: 'object' },
        run: async () => ({})
      };
      const target: ExecutionTarget = {
        id: 'local-office-test',
        kind: 'local-trusted',
        trusted: true,
        canExecute: (id) => id === capability.id,
        describeCapability: (id) => (id === capability.id ? capability : null),
        execute: async () => {
          throw new Error('Admission test must not execute');
        }
      };
      const resolver = createPersonalLocalSubmissionResolver({
        catalog: store,
        credentials,
        identity: activeIdentity,
        targets: [target],
        scope,
        sessionComposition: async () => {
          if (!available) throw new Error('Plugin removed');
          return {
            tools: [
              {
                capability: capability.id,
                capabilityVersion: capability.version,
                plugin: null,
                operations: [],
                sessionPlugin: selection
              }
            ],
            composition: [
              {
                selection,
                version: 'installed-version',
                entry: { id: 'keeco-office', name: 'office' },
                inject: ['sessionCapabilities'],
                provide: []
              }
            ]
          };
        }
      });
      const first = await resolveCall(resolver, { plugins: [selection] });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const inherited = await resolveCall(resolver, { existing: first.binding });
      expect(inherited, JSON.stringify(inherited)).toMatchObject({ ok: true });
      available = false;
      expect(await resolveCall(resolver, { existing: first.binding })).toMatchObject({
        ok: false,
        reason: 'plugin_operation_revoked'
      });
    });

    it('refuses when the local account is no longer active', async () => {
      const store = new InMemoryModelCatalogStore();
      const credentials = new ProviderCredentialResolver(
        new SecretsBox({ allowDevFallback: true })
      );
      await seedCatalog(store, credentials);
      const resolver = makeResolver({
        store,
        credentials,
        identity: { getUser: async () => null }
      });
      const result = await resolveCall(resolver);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('account_disabled');
    });

    it('revalidates an inherited binding instead of re-resolving, and refuses a tampered one', async () => {
      const store = new InMemoryModelCatalogStore();
      const credentials = new ProviderCredentialResolver(
        new SecretsBox({ allowDevFallback: true })
      );
      await seedCatalog(store, credentials);
      const resolver = makeResolver({ store, credentials });
      const first = await resolveCall(resolver);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const binding = first.binding;
      // Same principal, same agent (none): the retry inherits the sealed binding.
      const retry = await resolveCall(resolver, { existing: binding });
      expect(retry.ok).toBe(true);
      if (retry.ok) expect(retry.binding.bindingId).toBe(binding.bindingId);
      // A tampered binding fails the closure digest — never silently re-resolved.
      const tampered: ExecutionBinding = {
        ...binding,
        budget: { ...binding.budget, runDeadlineMs: 3_600_000 }
      };
      const drifted = await resolveCall(resolver, { existing: tampered });
      expect(drifted.ok).toBe(false);
    });
  });

  describe('createPersonalLocalSessionLoop', () => {
    const fakeRuns = (order: string[]) => ({
      recover: async () => {
        order.push('recover');
        return 0;
      },
      dispatchReady: async () => {
        order.push('dispatch');
        return 0;
      }
    });

    const loop = (order: string[], over: { failScan?: boolean } = {}) => {
      const errors: Array<[string, string]> = [];
      const pump = createPersonalLocalSessionLoop({
        runs: fakeRuns(order),
        // None of these are consulted while the scan finds no sessions — the
        // loop only needs them to satisfy the advance composition's contract.
        service: {} as never,
        admission: {
          scanSessionsNeedingAdvance: async () => {
            order.push('schedule');
            if (over.failScan) throw new Error('scan boom');
            return [];
          }
        } as never,
        store: {} as never,
        runFacts: {} as RunFactsPort,
        onError: (error, phase) => errors.push([phase, String(error)])
      });
      return { pump, errors };
    };

    it('runs the session lane first, then recover, then dispatch — one pass', async () => {
      const order: string[] = [];
      const { pump } = loop(order);
      pump.kick();
      await wait(10);
      expect(order).toEqual(['schedule', 'recover', 'dispatch']);
      await pump.stop();
    });

    it('isolates a scheduler-lane failure and keeps dispatching behind it', async () => {
      const order: string[] = [];
      const { pump, errors } = loop(order, { failScan: true });
      pump.kick();
      await wait(10);
      expect(order).toEqual(['schedule', 'recover', 'dispatch']);
      expect(errors).toEqual([['schedule', 'Error: scan boom']]);
      // The loop survives: a later kick runs all three phases again.
      order.length = 0;
      pump.kick();
      await wait(10);
      expect(order).toEqual(['schedule', 'recover', 'dispatch']);
      await pump.stop();
    });
  });
});

it('seals a single desktop delegation without a default model and revalidates its target', async () => {
  let available = true;
  const capability: ToolCapability = {
    id: 'external.codex.run',
    version: '1',
    sideEffect: 'external-unknown',
    inputSchema: { type: 'object' },
    run: async () => ({})
  };
  const target: ExecutionTarget = {
    id: 'desktop-external',
    kind: 'local-trusted',
    trusted: true,
    canExecute: (id) => available && id === capability.id,
    describeCapability: (id) => (available && id === capability.id ? capability : null),
    execute: async () => {
      throw new Error('Admission must not execute');
    }
  };
  const resolver = createPersonalLocalSubmissionResolver({
    catalog: new InMemoryModelCatalogStore(),
    credentials: new ProviderCredentialResolver(new SecretsBox({ allowDevFallback: true })),
    identity: activeIdentity,
    targets: [target],
    scope
  });
  const result = await resolveCall(resolver, {
    submission: { ...submission('native-only'), tools: [capability.id] }
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(isBindingIntact(result.binding)).toBe(true);
  expect(result.binding.model).toBeNull();
  expect(result.binding.tools.map((t) => t.capability)).toEqual([capability.id]);
  available = false;
  const refused = await resolveCall(resolver, {
    submission: { ...submission('native-uninstalled'), tools: [capability.id] }
  });
  expect(refused.ok).toBe(false);
});
