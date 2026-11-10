/**
 * US11 (docs/runtime/UNIFIED-SESSION-CONTRACTS.md §8.4): the production export
 * DeliveryChannel — the one channel with real backing in this deployment.
 * Pure behavior over fakes:
 *
 * - happy path: every pinned version is read from the authority, re-hashed,
 *   framed deterministically, and uploaded through the artifact plane's
 *   staging→available port with expectedDigest (self-verifying upload);
 * - a digest mismatch fails BEFORE any byte is staged (no partial artifact);
 * - the size cap fails closed the same way;
 * - replays converge: the deterministic `delivery-export:{target}:{digest}`
 *   idempotency key means a retry lands on the SAME artifact record;
 * - the channel reads and uploads strictly as the manifest's tenant — an
 *   external effect never crosses the tenant boundary.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (US14).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createArtifactExportChannel } from '@keeco/session';

const encoder = new TextEncoder();
const sha256 = (bytes: Uint8Array): string =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

class MemoryAuthority {
  private readonly versions = new Map<string, Uint8Array>();
  readonly reads: { tenantId: string; resourceId: string; versionRef: string }[] = [];

  put(resourceId: string, versionRef: string, bytes: Uint8Array): string {
    const digest = sha256(bytes);
    this.versions.set(`${resourceId}@${versionRef}`, bytes);
    return digest;
  }

  async describe(input: { tenantId: string; resourceId: string; versionRef: string }) {
    const bytes = this.versions.get(`${input.resourceId}@${input.versionRef}`);
    return bytes ? { digest: sha256(bytes), contentLength: bytes.byteLength } : null;
  }

  async read(input: { tenantId: string; resourceId: string; versionRef: string }) {
    this.reads.push(input);
    const bytes = this.versions.get(`${input.resourceId}@${input.versionRef}`);
    if (!bytes) throw new Error(`unknown version ${input.resourceId}@${input.versionRef}`);
    return bytes;
  }
}

interface PutCall {
  tenantId: string;
  name: string;
  mediaType: string;
  content: Uint8Array;
  createdBy: string;
  idempotencyKey?: string;
  expectedDigest?: string;
}

class MemoryArtifacts {
  readonly puts: PutCall[] = [];

  async put(input: {
    tenantId: string;
    name: string;
    mediaType: string;
    content: AsyncIterable<Uint8Array>;
    createdBy: string;
    idempotencyKey?: string;
    expectedDigest?: string;
  }): Promise<{ record: { id: string; digest: string; status: string } }> {
    const chunks: Uint8Array[] = [];
    for await (const chunk of input.content) chunks.push(chunk);
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
    const digest = sha256(new Uint8Array(bytes));
    if (input.expectedDigest && input.expectedDigest !== digest) {
      throw new Error(`digest mismatch: expected ${input.expectedDigest}, got ${digest}`);
    }
    this.puts.push({ ...input, content: new Uint8Array(bytes) });
    // Content-addressed: the same idempotency key converges to one record —
    // the id derives from the FIRST carry under the key, so a replay returns
    // the record id the initial carry created (the real plane's dedup).
    const first = this.puts.findIndex((row) => row.idempotencyKey === input.idempotencyKey);
    return { record: { id: `artifact-${first + 1}`, digest, status: 'available' } };
  }
}

const TARGET = { targetId: 'exp-1', kind: 'export' as const, destination: 'ops/export' };

describe('US11 artifact export channel', () => {
  it('frames, verifies and uploads the bundle as the manifest tenant', async () => {
    const authority = new MemoryAuthority();
    const artifacts = new MemoryArtifacts();
    const bodyA = encoder.encode('quarterly numbers');
    const bodyB = encoder.encode('second page');
    const digestA = authority.put('report', 'v1', bodyA);
    const digestB = authority.put('report', 'v2', bodyB);
    const channel = createArtifactExportChannel({ authority, artifacts });
    const result = await channel.deliver({
      idempotencyKey: 'export-basic-once',
      target: TARGET,
      items: [
        { resourceId: 'report', versionRef: 'v1', digest: digestA },
        { resourceId: 'report', versionRef: 'v2', digest: digestB }
      ],
      tenantId: 'tenant-77'
    });
    expect(result.outcome).toBe('succeeded');
    if (result.outcome !== 'succeeded') return;
    expect(result.externalKey).toBe('artifact-1');
    expect(result.evidenceRef).toBeTruthy();
    // Every read happened as the manifest's tenant.
    expect(authority.reads.every((read) => read.tenantId === 'tenant-77')).toBe(true);
    // Deterministic framing: header + per-item headers + raw bytes.
    const put = artifacts.puts[0]!;
    expect(put.tenantId).toBe('tenant-77');
    expect(put.createdBy).toBe('service:delivery');
    expect(put.mediaType).toBe('application/x-keeco-export');
    expect(put.name).toBe('delivery-export-exp-1.bundle');
    const expected = Buffer.concat([
      Buffer.from(encoder.encode(`KEECO-EXPORT-1\nexport\nexp-1\n2\n`)),
      Buffer.from(encoder.encode(`report\nv1\n${digestA}\n${bodyA.byteLength}\n`)),
      Buffer.from(bodyA),
      Buffer.from(encoder.encode(`report\nv2\n${digestB}\n${bodyB.byteLength}\n`)),
      Buffer.from(bodyB)
    ]);
    expect(Buffer.compare(Buffer.from(put.content), expected)).toBe(0);
    expect(put.expectedDigest).toBe(sha256(new Uint8Array(expected)));
  });

  it('fails BEFORE staging when an item digest mismatches the manifest', async () => {
    const authority = new MemoryAuthority();
    const artifacts = new MemoryArtifacts();
    const digestA = authority.put('report', 'v1', encoder.encode('real body'));
    const channel = createArtifactExportChannel({ authority, artifacts });
    const result = await channel.deliver({
      idempotencyKey: 'export-digest-mismatch',
      target: TARGET,
      items: [{ resourceId: 'report', versionRef: 'v1', digest: `sha256:${'0'.repeat(64)}` }],
      tenantId: 'tenant-77'
    });
    expect(result.outcome).toBe('failed');
    if (result.outcome !== 'failed') return;
    expect(result.evidenceRef).toBe('digest_mismatch:report@v1');
    expect(artifacts.puts).toHaveLength(0);
    expect(digestA).not.toBe(`sha256:${'0'.repeat(64)}`);
  });

  it('fails closed on the size cap without staging', async () => {
    const authority = new MemoryAuthority();
    const artifacts = new MemoryArtifacts();
    const digestA = authority.put('report', 'v1', encoder.encode('x'.repeat(64)));
    const channel = createArtifactExportChannel({ authority, artifacts, maxBytes: 16 });
    const result = await channel.deliver({
      idempotencyKey: 'export-too-large',
      target: TARGET,
      items: [{ resourceId: 'report', versionRef: 'v1', digest: digestA }],
      tenantId: 'tenant-77'
    });
    expect(result.outcome).toBe('failed');
    if (result.outcome !== 'failed') return;
    expect(result.evidenceRef).toBe('export_too_large');
    expect(artifacts.puts).toHaveLength(0);
  });

  it('replays converge onto one idempotency key and one artifact', async () => {
    const authority = new MemoryAuthority();
    const artifacts = new MemoryArtifacts();
    const digestA = authority.put('report', 'v1', encoder.encode('stable body'));
    const channel = createArtifactExportChannel({ authority, artifacts });
    const items = [{ resourceId: 'report', versionRef: 'v1', digest: digestA }];
    const first = await channel.deliver({
      idempotencyKey: 'export-replay-same-key',
      target: TARGET,
      items,
      tenantId: 'tenant-77'
    });
    const second = await channel.deliver({
      idempotencyKey: 'export-replay-same-key',
      target: TARGET,
      items,
      tenantId: 'tenant-77'
    });
    expect(first.outcome).toBe('succeeded');
    expect(second.outcome).toBe('succeeded');
    if (first.outcome !== 'succeeded' || second.outcome !== 'succeeded') return;
    // Both carries used the SAME deterministic key; the artifact plane
    // converges them onto one record (same externalKey).
    expect(second.externalKey).toBe(first.externalKey);
    expect(artifacts.puts).toHaveLength(2);
    expect(artifacts.puts[0]!.idempotencyKey).toBe(artifacts.puts[1]!.idempotencyKey);
    expect(artifacts.puts[0]!.idempotencyKey).toMatch(/^delivery-export:exp-1:[0-9a-f]{64}$/);
  });
});
