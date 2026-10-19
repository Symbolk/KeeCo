import { describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { OutboundCredentialPort } from '@keeco/identity';
import { registerOutboundEnrollmentRoutes } from '../apps/api/src/outbound-enrollment.js';

/**
 * A02 W5-N1 boundary ruling (2026-10-18): a target's `expiresAt` must name an
 * UNAMBIGUOUS instant. The port adapters (SQLite and PG twins) deliberately
 * share one permissive normalize-not-reject semantics; the strictness lives
 * HERE, at the ingress where an untrusted peer's string arrives, so neither
 * write path ever persists an instant that depends on the host's timezone.
 *
 * Sources only — never executed during development (write-only until A05's
 * unified isolated verification). Wire is faked; the route is the real one.
 */

type RecordInput = Parameters<OutboundCredentialPort['recordOutboundCredential']>[0];
type RotateInput = Parameters<OutboundCredentialPort['rotateOutboundCredential']>[0];

interface Harness {
  readonly app: FastifyInstance;
  readonly records: RecordInput[];
  readonly rotations: RotateInput[];
}

function harness(options: {
  pairing?: unknown;
  rotation?: unknown;
  current?: Awaited<ReturnType<OutboundCredentialPort['outboundCredentialOf']>>;
}): Harness {
  const records: RecordInput[] = [];
  const rotations: RotateInput[] = [];
  const credentials: Pick<
    OutboundCredentialPort,
    | 'recordOutboundCredential'
    | 'rotateOutboundCredential'
    | 'forgetOutboundCredential'
    | 'outboundCredentialOf'
  > = {
    recordOutboundCredential: async (input) => {
      records.push(input);
      return { ...input, expiresAt: input.expiresAt ?? null, learnedAt: 1, updatedAt: 1 };
    },
    rotateOutboundCredential: async (input) => {
      rotations.push(input);
      if (!options.current || options.current.kind !== 'ok')
        throw new Error('Cannot rotate an unknown target credential');
      return {
        ...options.current,
        ...input,
        expiresAt: input.expiresAt ?? null,
        learnedAt: 1,
        updatedAt: 1
      };
    },
    forgetOutboundCredential: async () => undefined,
    outboundCredentialOf: async () => options.current ?? null
  };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    const body = url.endsWith('/pairing/consume') ? options.pairing : options.rotation;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }) as unknown as typeof fetch;
  const app = Fastify({ logger: false });
  registerOutboundEnrollmentRoutes(app, {
    credentials,
    localOrigin: 'http://127.0.0.1:4310',
    fetchImpl,
    timeoutMs: 2_000
  });
  return { app, records, rotations };
}

const paired = (expiresAt: string | null) => ({
  accountId: 'account-at-target',
  tenantId: 'tenant-a',
  deviceId: 'device-at-target',
  expiresAt,
  generation: 1
});

/**
 * `deviceCredentialRotatedSchema` is strict and REQUIRES the retired
 * generation (A05 static review, 2026-10-18): an answer without it is a
 * payload this host cannot verify, and the route refuses it before the
 * expiry gate — so the ambiguous-instant case could never reach its own
 * assertion without this field.
 */
const rotated = (expiresAt: string | null) => ({
  deviceId: 'device-at-target',
  generation: 2,
  retiredGeneration: 1,
  expiresAt
});

/**
 * The read face is a THREE-answer union, not a bare row (A05 static review):
 * the route refuses anything that is not `kind: 'ok'` with 409
 * `outbound_credential_unavailable`. The enrollment facts (`learnedAt`,
 * `updatedAt`) are part of the `ok` half.
 */
const currentEnrollment = {
  kind: 'ok' as const,
  targetScope: 'cloud:tenant-a',
  deviceKey: 'device-key-at-rest',
  generation: 1,
  expiresAt: '2026-11-01T00:00:00.000Z',
  baseUrl: 'https://peer.example.test/',
  targetTenantId: 'tenant-a',
  learnedAt: 1,
  updatedAt: 1
};

describe('admission: outbound enrollment refuses timezone-ambiguous instants', () => {
  it('refuses a pairing answer whose expiry carries no zone, before any durable write', async () => {
    const { app, records } = harness({ pairing: paired('2026-11-01T00:00:00') });
    try {
      const answer = await app.inject({
        method: 'POST',
        url: '/api/v1/connectors/devices/enrollments',
        payload: {
          targetScope: 'cloud:tenant-a',
          targetBaseUrl: 'https://peer.example.test',
          code: 'pair-1'
        }
      });
      expect(answer.statusCode).toBe(502);
      expect(answer.json()).toMatchObject({
        error: {
          code: 'outbound_pairing_protocol_invalid',
          remoteConsumed: true,
          enrolled: false
        }
      });
      expect(records).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('accepts an explicit offset and a Z instant verbatim', async () => {
    for (const expiresAt of ['2026-11-01T08:00:00+08:00', '2026-11-01T00:00:00.000Z']) {
      const { app, records } = harness({ pairing: paired(expiresAt) });
      try {
        const answer = await app.inject({
          method: 'POST',
          url: '/api/v1/connectors/devices/enrollments',
          payload: {
            targetScope: 'cloud:tenant-a',
            targetBaseUrl: 'https://peer.example.test',
            code: 'pair-1'
          }
        });
        expect(answer.statusCode).toBe(200);
        expect(records).toHaveLength(1);
        expect(records[0]?.expiresAt).toBe(expiresAt);
      } finally {
        await app.close();
      }
    }
  });

  it('refuses an ambiguous rotation answer, saying the target already rotated', async () => {
    const { app, rotations } = harness({
      pairing: paired('2026-11-01T00:00:00.000Z'),
      rotation: rotated('2026-12-01T00:00:00'),
      current: currentEnrollment
    });
    try {
      const answer = await app.inject({
        method: 'POST',
        url: '/api/v1/connectors/devices/enrollments/rotate',
        payload: { targetScope: 'cloud:tenant-a' }
      });
      expect(answer.statusCode).toBe(502);
      expect(answer.json()).toMatchObject({
        error: {
          code: 'outbound_pairing_protocol_invalid',
          remoteRotated: true,
          rotationPersisted: false
        }
      });
      expect(rotations).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('persists a canonical rotation answer', async () => {
    const { app, rotations } = harness({
      pairing: paired('2026-11-01T00:00:00.000Z'),
      rotation: rotated('2026-12-01T00:00:00.000Z'),
      current: currentEnrollment
    });
    try {
      const answer = await app.inject({
        method: 'POST',
        url: '/api/v1/connectors/devices/enrollments/rotate',
        payload: { targetScope: 'cloud:tenant-a' }
      });
      expect(answer.statusCode).toBe(200);
      expect(rotations).toHaveLength(1);
      expect(rotations[0]?.generation).toBe(2);
    } finally {
      await app.close();
    }
  });
});
