import type {
  ActionReceipt,
  CloseReceipt,
  Observation,
  ProviderCapabilities,
  ResourceBinding,
  SemanticAction
} from '@keeco/interaction-contracts';
import type {
  ObserveRequest,
  Provider,
  TrustedExecutionEnvelope,
  TrustedResourceSpec,
  ValidatedAction
} from '@keeco/interaction-runtime';

/**
 * Deterministic scripted provider + node-side fence/journal simulation for
 * WP03 tests. It plays BOTH sides of the wire the design cares about:
 *
 * - provider: open/act/close with controllable failures;
 * - node: monotonic node fence (stale control fences are REJECTED here, the
 *   way a real node rejects them), and a persistent journal keyed by
 *   operationId that recovery queries after crash/ACK-loss windows.
 *
 * Nothing here talks to a real browser or OS — WP05/WP09 bring those. What
 * this file proves is the LEDGER and CONTROL discipline, which is WP03's
 * scope.
 */

export class SimulatedCrashError extends Error {
  constructor(public readonly phase: string) {
    super(`simulated crash: ${phase}`);
  }
}

export type ActScript =
  | { behavior: 'ok' }
  /** Waits for `ms`; honours the abort signal by throwing. */
  | { behavior: 'hang'; ms: number }
  /** Journal is written, the receipt never returns (crash window). */
  | { behavior: 'crash-before-receipt' }
  /** No journal entry, act throws before any effect. */
  | { behavior: 'throw-before-effect'; message: string };

export type CloseScript =
  { behavior: 'ok' } | { behavior: 'throw' } | { behavior: 'leftovers'; refs: string[] };

export class DeterministicProvider implements Provider {
  /** Node-side fence; a control-plane bump makes older envelopes stale. */
  nodeFence = 0n;
  /** Node journal: operationId → receipt (survives "crashes" of the caller). */
  readonly journal = new Map<string, ActionReceipt>();

  openCalls = 0;
  actCalls = 0;
  closeCalls = 0;
  readonly observedActions: SemanticAction[] = [];
  failOpen: string | null = null;
  nextAct: ActScript = { behavior: 'ok' };
  closeScript: CloseScript = { behavior: 'ok' };
  private readonly opened = new Set<string>();

  /** Simulates the node learning that a control epoch died. */
  bumpNodeFence(): void {
    this.nodeFence += 1n;
  }

  async describe(): Promise<ProviderCapabilities> {
    return {
      protocolVersion: { major: 1, minor: 0 },
      providerId: 'deterministic',
      providerVersion: '0.1.0',
      surfaceKinds: ['web', 'native-window'],
      observationModes: ['dom', 'image'],
      actions: ['activate', 'set_text', 'key', 'scroll', 'pointer'],
      executionModes: ['foreground', 'background'],
      backgroundActions: [],
      viewTransports: [],
      fileTransfer: { download: false, upload: false },
      inputModalities: ['mouse', 'keyboard'],
      platform: { os: 'other', arch: 'other' },
      permissionStates: [],
      available: true
    };
  }

  async open(
    spec: TrustedResourceSpec,
    _signal: AbortSignal
  ): Promise<{ binding: ResourceBinding; handleRef: string }> {
    this.openCalls += 1;
    if (this.failOpen) throw new Error(this.failOpen);
    this.opened.add(spec.resourceId);
    return {
      binding: {
        resourceId: spec.resourceId,
        activationId: '00000000-0000-7000-8000-000000000000',
        generation: 1,
        nodeId: spec.nodeId,
        providerId: spec.providerId,
        providerVersion: spec.providerVersion
      },
      handleRef: `handle:${spec.resourceId}`
    };
  }

  async observe(
    _binding: ResourceBinding,
    _request: ObserveRequest,
    _envelope: TrustedExecutionEnvelope,
    _signal: AbortSignal
  ): Promise<Observation> {
    throw new Error('observe is not part of WP03 ledger tests');
  }

  async act(
    validated: ValidatedAction,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<ActionReceipt> {
    this.actCalls += 1;
    this.observedActions.push(validated.action);
    // Node-side fencing: stale control epochs are refused exactly like the
    // real node refuses them (§9.2), with a contract error code.
    if (BigInt(envelope.fence) < this.nodeFence) {
      const error = new Error('stale control fence rejected by node') as Error & {
        code: string;
      };
      error.code = 'lease_expired';
      throw error;
    }
    const script = this.nextAct;
    this.nextAct = { behavior: 'ok' };
    const receipt: ActionReceipt = {
      operationId: envelope.operationId,
      execution: 'completed',
      effect: 'none',
      verification: 'not_checked',
      attachmentIds: []
    };
    if (script.behavior === 'throw-before-effect') throw new Error(script.message);
    if (script.behavior === 'hang') {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => resolve(), script.ms);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          },
          { once: true }
        );
      });
    }
    // The effect (journal write) happens before the receipt could reach the
    // controller — the exact crash window §9.3 protects.
    this.journal.set(envelope.operationId, receipt);
    if (script.behavior === 'crash-before-receipt')
      throw new SimulatedCrashError('after-input-before-receipt');
    return receipt;
  }

  async close(binding: ResourceBinding, reason: CloseReceipt['reason']): Promise<CloseReceipt> {
    this.closeCalls += 1;
    this.opened.delete(binding.resourceId);
    const script = this.closeScript;
    if (script.behavior === 'throw') throw new Error('simulated close failure');
    const leftovers =
      script.behavior === 'leftovers'
        ? script.refs.map((ref) => ({ kind: 'process' as const, ref }))
        : [];
    return {
      resourceId: binding.resourceId,
      activationId: binding.activationId,
      reason,
      cleanedUp: leftovers.length === 0,
      leftovers
    };
  }

  /** Journal access for recovery (the §9.3 "look at the node journal" step). */
  queryReceipt = (operationId: string): Promise<ActionReceipt | null> =>
    Promise.resolve(this.journal.get(operationId) ?? null);
}
