/** Isolated native transport regression fixture. Never part of the product bundle. */
import '../../apps/mobile/host/shared-utf8.js';
import { newEntityId } from '@keeco/ids';
import type { TrustedSettlement } from '../../apps/mobile/src/trusted-abi.js';
import { encodeUtf8 } from '../../apps/mobile/host/shared-utf8.js';
import { createTrustedEngineCore } from '../../apps/mobile/host/trusted-engine-core.js';
import { createTrustedResultTransfers } from '../../apps/mobile/host/trusted-result-transfers.js';
import {
  installRealmStandardFacilities,
  type RealmStandardHandle
} from '../../apps/mobile/host/realm-standard.js';
import type { TrustedInitializePayload } from '../../apps/mobile/src/trusted-abi.js';
import type { TrustedEngineInstance } from '../../apps/mobile/host/trusted-engine-core.js';

const productionBundle = Reflect.get(globalThis, 'keecoTrusted') as
  undefined | { install(host: unknown): TrustedEngineInstance };

const fixture = {
  abiVersion: '1.0',
  utf8: { encode: (text: string) => [...encodeUtf8(text)] },
  install(host: unknown) {
    const waiting = new Map<
      string,
      { resolve(value: unknown): void; reject(error: Error): void }
    >();
    let internalSequence = 0;
    const production = productionBundle?.install({
      settle(callId: string, envelope: TrustedSettlement) {
        const waiter = waiting.get(callId);
        if (waiter) {
          waiting.delete(callId);
          if (envelope.ok) waiter.resolve(envelope.result);
          else waiter.reject(new Error('fixture_production_' + envelope.failure.code));
          return;
        }
        (host as { settle(id: string, envelope: TrustedSettlement): void }).settle(
          callId,
          envelope
        );
      }
    });
    const invokeProduction = (entry: string, payload: unknown): Promise<unknown> =>
      new Promise((resolve, reject) => {
        if (!production) {
          reject(new Error('fixture_requires_production_owner'));
          return;
        }
        const id = `fixture-internal-${++internalSequence}`;
        waiting.set(id, { resolve, reject });
        try {
          production.invoke(entry, payload, id);
        } catch (error) {
          waiting.delete(id);
          reject(error);
        }
      });
    let realm: RealmStandardHandle | undefined;
    let initialized: TrustedInitializePayload | undefined;
    let sourceExecutions = 0;
    const simulatedCalls = new Set<string>();
    const transfers = createTrustedResultTransfers({
      authorize: async (entry) =>
        entry === 'session.items'
          ? async () => {
              if (!initialized) throw new Error('fixture_not_initialized');
            }
          : null
    });
    const entries = new Map(transfers.entries);
    entries.set('session.items', async (payload) => {
      sourceExecutions++;
      const scenario = (payload as { scenario?: string }).scenario;
      if (scenario === 'near-limit') return { text: '会'.repeat(2_790_000) };
      const value =
        scenario === 'memory'
          ? { text: '忆'.repeat(1_000_000) }
          : {
              status: 'ended',
              digest: {
                notes: Array.from({ length: 12 }, () => ({
                  text: '会'.repeat(4000),
                  sources: [1]
                })),
                overview: [],
                decisions: [],
                actions: [],
                questions: []
              },
              items: [],
              readThrough: 1,
              revision: 1
            };
      const receipt = {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify(value) }],
        value
      };
      return {
        items: [
          {
            seq: '1',
            type: 'call.updated',
            payload: {
              tool: scenario === 'memory' ? 'memory.read' : 'meeting.transcript.wait',
              status: 'succeeded',
              detail: JSON.stringify({
                kind: 'tool',
                parameters: '{}',
                output: JSON.stringify(receipt),
                truncated: false
              })
            }
          }
        ],
        through: 1,
        hasMore: false
      };
    });
    entries.set('fixture.seed-memory', async () => {
      await invokeProduction('account.bootstrap', {});
      const available = (await invokeProduction('memory.scopes', {})) as {
        scopes: Array<{ kind: string; id: string }>;
      };
      const personal = available.scopes.find((scope) => scope.kind === 'personal');
      if (!personal) throw new Error('fixture_personal_memory_missing');
      const scope = { kind: personal.kind, id: personal.id };
      const saved = (await invokeProduction('memory.document.save', {
        scope,
        commandId: newEntityId(),
        memory: { text: '忆'.repeat(1_000_000) },
        enabled: true,
        private: true
      })) as { revision?: number; ok?: boolean };
      if (saved.ok === false || saved.revision !== 1) throw new Error('fixture_memory_save_failed');
      return { scope, revision: saved.revision, characters: 1_000_000 };
    });
    entries.set('fixture.usage', async () => ({ ...transfers.usage(), sourceExecutions }));
    const engine = createTrustedEngineCore({
      host,
      entries,
      resultTransport: transfers.transport,
      hooks: {
        async onInitialize(payload) {
          initialized = payload;
          if (production) {
            await production.initialize(payload);
            return;
          }
          Reflect.set(globalThis, 'crypto', {
            getRandomValues: (bytes: Uint8Array) => payload.facilities.crypto.getRandomValues(bytes)
          });
          const { http, timers, async: events } = payload.facilities;
          if (!http || !timers || !events)
            throw new Error('fixture_requires_native_async_facilities');
          realm = installRealmStandardFacilities({ http, timers, async: events });
        },
        async onSuspend() {
          await production?.suspend();
        },
        async onResume() {
          await production?.resume();
        },
        async onClose() {
          transfers.dispose();
          if (production) await production.close();
          else {
            realm?.dispose();
            initialized?.facilities.sqlite.close();
          }
          initialized = undefined;
        }
      }
    });
    return {
      ...engine,
      invoke(entry: string, payload: unknown, callId: string) {
        if (entry === 'session.items') simulatedCalls.add(callId);
        const sourceCallId =
          payload && typeof payload === 'object'
            ? (payload as { sourceCallId?: string }).sourceCallId
            : undefined;
        const simulatedTransfer =
          (entry === 'result.read' || entry === 'result.release') &&
          sourceCallId !== undefined &&
          simulatedCalls.has(sourceCallId);
        if (
          production &&
          entry !== 'session.items' &&
          !entry.startsWith('fixture.') &&
          !simulatedTransfer
        ) {
          production.invoke(entry, payload, callId);
        } else engine.invoke(entry, payload, callId);
        if (entry === 'result.release' && sourceCallId) simulatedCalls.delete(sourceCallId);
      },
      cancel(callId: string) {
        const own = engine.cancel(callId);
        return own === 'unknown' && production ? production.cancel(callId) : own;
      },
      async drain() {
        await Promise.all([engine.drain(), production?.drain()]);
      }
    };
  }
};
Reflect.set(globalThis, 'keecoTrusted', fixture);
