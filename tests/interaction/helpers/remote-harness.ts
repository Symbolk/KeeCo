import { createHash, randomBytes } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type {
  NodeCommandEnvelope,
  NodeCredentialClaims,
  NodeMessage
} from '@keeco/interaction-contracts';
import {
  MemoryNodeJournal,
  NodeRemoteLink,
  PairingAuthority,
  computeDelegationProof,
  computeEnvelopeProof,
  type NodeExecutor,
  type NodeLinkTransport
} from '@keeco/interaction-node';

/**
 * In-memory remote-node harness (WP10): a fault-injecting transport pair
 * (drop / duplicate / partition, per direction), a paired credential, a
 * deterministic clock and a counting executor. No real sockets — the state
 * machines under test are transport-neutral by design; the WSS client is
 * production wiring.
 */

export const AUTHORITY_DOMAIN = 'keeco.test.authority';

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function pairedCredential(): Promise<{
  authority: PairingAuthority;
  claims: NodeCredentialClaims;
  secret: string;
}> {
  const authority = new PairingAuthority();
  const issue = await authority.issuePairing({
    accountId: newEntityId(),
    deviceId: newEntityId(),
    kinds: ['browser'],
    providers: ['playwright'],
    authorityDomain: AUTHORITY_DOMAIN,
    ttlMs: 60_000,
    now: 1_000
  });
  const consumed = await authority.consumePairing({
    code: issue.code,
    nodeId: newEntityId(),
    now: 1_100
  });
  if (consumed.status !== 'issued') throw new Error('pairing failed: ' + consumed.reason);
  return { authority, claims: consumed.credential.claims, secret: consumed.credential.secret };
}

export type ExecutorStep = (envelope: NodeCommandEnvelope) => {
  execution: 'completed' | 'failed' | 'unknown' | 'interrupted';
  effect: 'none' | 'possible' | 'confirmed';
};

/** Counting executor with scripted outcomes; throws mark crash windows. */
export class CountingExecutor implements NodeExecutor {
  readonly calls: NodeCommandEnvelope[] = [];
  constructor(
    private readonly script: readonly ExecutorStep[] = [
      () => ({ execution: 'completed', effect: 'confirmed' })
    ]
  ) {}
  async execute(input: { envelope: NodeCommandEnvelope; operationId: string }) {
    this.calls.push(input.envelope);
    const step = this.script[Math.min(this.calls.length - 1, this.script.length - 1)]!;
    return step(input.envelope);
  }
}

/** Fault-injecting duplex: control-plane side ↔ node side. */
export class FaultTransportPair {
  private nodeHandler: ((message: unknown) => Promise<void>) | null = null;
  private pending: Promise<unknown>[] = [];
  private partitioned = false;
  private dropCpToNode = 0;
  private dropNodeToCp = 0;
  private duplicateCpToNode = 0;
  /** Messages that made it back to the control-plane side (receipts/reports). */
  readonly cpInbox: unknown[] = [];

  partition(value: boolean): void {
    this.partitioned = value;
  }

  dropNextCpToNode(count: number): void {
    this.dropCpToNode = count;
  }

  dropNextNodeToCp(count: number): void {
    this.dropNodeToCp = count;
  }

  duplicateNextCpToNode(count: number): void {
    this.duplicateCpToNode = count;
  }

  /** The node-side transport handed to NodeRemoteLink.attach. */
  readonly nodeTransport: NodeLinkTransport = {
    send: (message: NodeMessage) => {
      if (this.partitioned) return;
      if (this.dropNodeToCp > 0) {
        this.dropNodeToCp -= 1;
        return; // ACK loss: the receipt vanished on the wire
      }
      this.cpInbox.push(message);
    },
    close: () => {
      this.nodeHandler = null;
    }
  };

  /** Wire the node's inbound handler (production: the WSS frame pump). */
  onNodeMessage(handler: (message: unknown) => Promise<void>): void {
    this.nodeHandler = handler;
  }

  /** Control plane → node, through the fault knobs. */
  cpSend(message: NodeMessage): void {
    if (this.partitioned) return;
    let deliveries: NodeMessage[] = [message];
    if (this.duplicateCpToNode > 0) {
      this.duplicateCpToNode -= 1;
      deliveries = [message, message];
    }
    if (this.dropCpToNode > 0) {
      this.dropCpToNode -= 1;
      deliveries = [];
    }
    for (const delivery of deliveries)
      if (this.nodeHandler) this.pending.push(this.nodeHandler({ ...delivery }));
  }

  async flush(): Promise<void> {
    while (this.pending.length > 0) await Promise.all(this.pending.splice(0));
  }
}

let envelopeCounter = 0;

export function makeEnvelope(input: {
  secret: string;
  overrides?: Partial<Omit<NodeCommandEnvelope, 'proof'>>;
}): NodeCommandEnvelope {
  envelopeCounter += 1;
  const base: Omit<NodeCommandEnvelope, 'proof'> = {
    protocolVersion: 1,
    kind: 'command',
    authorityDomain: AUTHORITY_DOMAIN,
    runId: newEntityId(),
    invocationId: newEntityId(),
    binding: { resourceId: newEntityId(), activationId: newEntityId(), generation: 1 },
    fence: 1,
    deadlineMs: 10_000,
    argsDigest: sha256('args-' + envelopeCounter)
  };
  const envelope = { ...base, ...input.overrides } as Omit<NodeCommandEnvelope, 'proof'>;
  return {
    ...envelope,
    proof: computeEnvelopeProof(input.secret, envelope as NodeCommandEnvelope)
  };
}

export function possessionProof(secret: string, nonce: string): string {
  return computeDelegationProof(secret, nonce);
}

/** Re-sign an envelope under field overrides — proofs cover `kind` too. */
export function resign(
  secret: string,
  envelope: NodeCommandEnvelope,
  overrides: Partial<Omit<NodeCommandEnvelope, 'proof'>>
): NodeCommandEnvelope {
  const { proof: _proof, ...rest } = envelope;
  const next = { ...rest, ...overrides } as Omit<NodeCommandEnvelope, 'proof'>;
  return { ...next, proof: computeEnvelopeProof(secret, next as NodeCommandEnvelope) };
}

export interface LinkHarness {
  transport: FaultTransportPair;
  link: NodeRemoteLink;
  executor: CountingExecutor;
  journal: MemoryNodeJournal;
  claims: NodeCredentialClaims;
  secret: string;
  nowMs: { value: number };
  /** Control-plane send through the fault transport + settle. */
  send: (envelope: NodeCommandEnvelope) => Promise<void>;
}

/** A live link over the fault transport; attach performs the initial reconcile. */
export function makeLink(input?: {
  freshnessMs?: number;
  executor?: CountingExecutor;
  startAt?: number;
}): LinkHarness {
  // Node-side harness: pairing already happened — the link needs only the
  // claims and the shared secret, so this stays synchronous.
  const claims: NodeCredentialClaims = {
    nodeId: newEntityId(),
    accountId: newEntityId(),
    deviceId: newEntityId(),
    kinds: ['browser'],
    providers: ['playwright'],
    authorityDomain: AUTHORITY_DOMAIN
  };
  const secret = randomBytes(32).toString('base64');
  const nowMs = { value: input?.startAt ?? 1_000 };
  const executor = input?.executor ?? new CountingExecutor();
  const journal = new MemoryNodeJournal();
  const link = new NodeRemoteLink({
    claims,
    secret,
    journal,
    executor,
    freshnessMs: input?.freshnessMs ?? 5_000,
    now: () => nowMs.value
  });
  const transport = new FaultTransportPair();
  link.attach(transport.nodeTransport, nowMs.value);
  transport.onNodeMessage(async (message) => {
    await link.handle(message);
  });
  return {
    transport,
    link,
    executor,
    journal,
    claims,
    secret,
    nowMs,
    send: async (envelope) => {
      transport.cpSend({ type: 'envelope', envelope });
      await transport.flush();
    }
  };
}
