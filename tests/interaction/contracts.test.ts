import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  ACTION_TEXT_MAX,
  PROTOCOL_MAJOR,
  PROTOCOL_MINOR,
  RECOVERY_BY_ERROR_CODE,
  actionReceiptSchema,
  clientHelloSchema,
  closeReceiptSchema,
  effectiveCapabilities,
  entityIdSchema,
  interactionErrorCodeSchema,
  interactionErrorSchema,
  isObservationCurrent,
  isTransformCurrent,
  messageEnvelopeSchema,
  negotiatedSessionSchema,
  negotiateProtocolVersion,
  observationSchema,
  operationBindingSchema,
  providerCapabilitiesSchema,
  resolveOptionalCapabilities,
  semanticActionSchema,
  type CapabilitySelection,
  type ClientHello,
  type CoordinateTransform,
  type Observation,
  type ProviderCapabilities
} from '@keeco/interaction-contracts';

/**
 * WP02 contract suite: TypeScript Zod schemas, language-independent JSON
 * Schemas and golden fixtures must agree — every valid sample parses on both
 * sides, every invalid sample is rejected on both sides — and the pure
 * negotiation rules hold: unknown majors refused, unknown optional
 * capabilities never auto-enabled, and authorization never varies with
 * `clientKind`.
 */

const fixturesRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../packages/interaction-contracts/fixtures'
);
const schemasRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../packages/interaction-contracts/schemas'
);

function* walkJson(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walkJson(full);
    else if (entry.endsWith('.json')) yield full;
  }
}

const ajv = new Ajv2020({ strict: false });
const jsonSchemas = {
  action: ajv.compile(JSON.parse(readFileSync(join(schemasRoot, 'action.json'), 'utf8'))),
  observation: ajv.compile(JSON.parse(readFileSync(join(schemasRoot, 'observation.json'), 'utf8'))),
  capability: ajv.compile(JSON.parse(readFileSync(join(schemasRoot, 'capability.json'), 'utf8'))),
  message: ajv.compile(JSON.parse(readFileSync(join(schemasRoot, 'message.json'), 'utf8')))
};

/** Category → (zod schemas that must accept/reject, matching ajv schema). */
const categorySchemas: Record<
  string,
  { zod: Array<(value: unknown) => { success: boolean }>; json?: (value: unknown) => boolean }
> = {
  actions: {
    zod: [(value) => semanticActionSchema.safeParse(value)],
    json: jsonSchemas.action
  },
  observations: {
    zod: [(value) => observationSchema.safeParse(value)],
    json: jsonSchemas.observation
  },
  capabilities: {
    zod: [(value) => providerCapabilitiesSchema.safeParse(value)],
    json: jsonSchemas.capability
  },
  negotiation: {
    zod: [
      (value) => clientHelloSchema.safeParse(value),
      (value) => messageEnvelopeSchema.safeParse(value),
      (value) => negotiatedSessionSchema.safeParse(value)
    ],
    json: jsonSchemas.message
  },
  receipts: {
    zod: [
      (value) => actionReceiptSchema.safeParse(value),
      (value) => closeReceiptSchema.safeParse(value),
      (value) => operationBindingSchema.safeParse(value)
    ]
  }
};

for (const [category, schemas] of Object.entries(categorySchemas)) {
  describe(`fixtures: ${category}`, () => {
    const validDir = join(fixturesRoot, category, 'valid');
    const invalidDir = join(fixturesRoot, category, 'invalid');

    it('has valid samples accepted by TS and JSON Schema', () => {
      const files = [...walkJson(validDir)];
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const value = JSON.parse(readFileSync(file, 'utf8'));
        const zodAccepted = schemas.zod.some((parse) => parse(value).success);
        expect(zodAccepted, `zod must accept ${file}`).toBe(true);
        if (schemas.json) expect(schemas.json(value), `json schema must accept ${file}`).toBe(true);
      }
    });

    it('has invalid samples rejected by TS and JSON Schema', () => {
      const files = [...walkJson(invalidDir)];
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const value = JSON.parse(readFileSync(file, 'utf8'));
        const zodRejected = schemas.zod.every((parse) => !parse(value).success);
        expect(zodRejected, `zod must reject ${file}`).toBe(true);
        if (schemas.json)
          expect(schemas.json(value), `json schema must reject ${file}`).toBe(false);
      }
    });
  });
}

describe('identity separation', () => {
  it('accepts only canonical lowercase UUID v7 entity ids', () => {
    expect(entityIdSchema.safeParse('0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81').success).toBe(true);
    expect(entityIdSchema.safeParse('3f2504e0-4f89-41d3-9a0c-0305e82c3301').success).toBe(false);
    expect(entityIdSchema.safeParse('0192F6A1-2B3C-7D4E-9A1B-3C4D5E6F7A81').success).toBe(false);
    expect(entityIdSchema.safeParse('dom:btn-submit').success).toBe(false);
  });

  it('keeps external provider tokens distinct from entity ids', () => {
    // Provider tokens are opaque bounded strings; the point is they can hold
    // shapes entity ids never could and still authorise nothing.
    expect(
      semanticActionSchema.safeParse({
        kind: 'activate',
        target: {
          observationId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
          targetRef: 'tab:0/frame:2/dom:ok',
          revision: 1
        }
      }).success
    ).toBe(true);
  });
});

describe('action bounds and strictness', () => {
  const target = {
    observationId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
    targetRef: 'dom:input-name',
    revision: 12
  };

  it('rejects text beyond the fixed bound', () => {
    const base = { kind: 'set_text', target, mode: 'replace' as const };
    expect(
      semanticActionSchema.safeParse({ ...base, text: 'a'.repeat(ACTION_TEXT_MAX) }).success
    ).toBe(true);
    expect(
      semanticActionSchema.safeParse({ ...base, text: 'a'.repeat(ACTION_TEXT_MAX + 1) }).success
    ).toBe(false);
  });

  it('rejects model self-reported authorization fields', () => {
    const result = semanticActionSchema.safeParse({
      kind: 'activate',
      target,
      accountId: '0192f6a1-2b3c-7d4e-ad9d-a4b5c6d7e8f9',
      leaseId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      fence: 99
    });
    expect(result.success).toBe(false);
  });

  it('rejects coordinate actions without the transform revision they were read from', () => {
    const result = semanticActionSchema.safeParse({
      kind: 'pointer',
      target,
      frameRef: 'frame:v7',
      x: 10,
      y: 10,
      action: 'click'
    });
    expect(result.success).toBe(false);
  });
});

describe('observation freshness', () => {
  const observation: Observation = {
    observationId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
    resourceId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192',
    activationId: '0192f6a1-2b3c-7d4e-ab3d-5e6f7a81923a',
    generation: 1,
    capturedAt: '2026-10-14T09:00:00.000Z',
    revision: 12,
    targetRef: 'tab:0',
    parts: [
      {
        mode: 'dom',
        frameRef: 'frame:main',
        nodes: [{ ref: 'dom:btn', role: 'button', actionable: true }],
        truncated: false
      }
    ],
    truncated: false
  };

  it('treats only the exact current revision as fresh', () => {
    expect(isObservationCurrent(observation, 12)).toBe(true);
    expect(isObservationCurrent(observation, 13)).toBe(false);
    expect(isObservationCurrent(observation, 11)).toBe(false);
  });

  it('invalidates coordinates when the transform changed', () => {
    const transform: CoordinateTransform = {
      transformRevision: 4,
      origin: { x: 0, y: 0 },
      scale: 1,
      rotation: '0',
      capturedWidthPx: 1280,
      capturedHeightPx: 800,
      logicalWidth: 1280,
      logicalHeight: 800
    };
    expect(isTransformCurrent(transform, 4)).toBe(true);
    expect(isTransformCurrent(transform, 5)).toBe(false);
  });
});

describe('version negotiation', () => {
  const local = { major: PROTOCOL_MAJOR, minor: PROTOCOL_MINOR };

  it('refuses unknown majors before any payload is interpreted', () => {
    expect(negotiateProtocolVersion(local, { major: 2, minor: 0 })).toEqual({
      compatible: false,
      reason: 'unsupported_major'
    });
    expect(negotiateProtocolVersion(local, { major: 1, minor: 0 }).compatible).toBe(true);
  });

  it('accepts newer minors as compatible without enabling unknown features', () => {
    expect(negotiateProtocolVersion(local, { major: 1, minor: 3 })).toEqual({
      compatible: true,
      peerMinorNewer: true
    });
    const sameMinor = negotiateProtocolVersion(local, { major: 1, minor: 0 });
    if (!sameMinor.compatible) throw new Error('same major must stay compatible');
    expect(sameMinor.peerMinorNewer).toBe(false);
  });

  it('never auto-enables unknown or ungranted optional capabilities', () => {
    const granted = new Set(['view.live_frames', 'files.receive']);
    expect(
      resolveOptionalCapabilities(
        ['view.live_frames', 'future.unknown_token', 'files.receive'],
        granted
      )
    ).toEqual(['view.live_frames', 'files.receive']);
    expect(resolveOptionalCapabilities(['not.granted.either'], granted)).toEqual([]);
  });
});

describe('authorization is independent of clientKind', () => {
  const provider: ProviderCapabilities = JSON.parse(
    readFileSync(join(fixturesRoot, 'capabilities/valid/provider-playwright.json'), 'utf8')
  );
  const selection: CapabilitySelection = {
    allowedActions: ['activate', 'set_text', 'scroll', 'key']
  };

  const hellos: ClientHello[] = [
    JSON.parse(readFileSync(join(fixturesRoot, 'negotiation/valid/no-mouse-client.json'), 'utf8')),
    JSON.parse(
      readFileSync(join(fixturesRoot, 'negotiation/valid/web-client-no-native-host.json'), 'utf8')
    ),
    {
      protocolVersion: { major: 1, minor: 0 },
      kind: 'request',
      role: 'client',
      clientKind: 'desktop',
      presentation: {
        pointer: true,
        keyboard: true,
        touch: false,
        viewport: { width: 1512, height: 982 },
        rendersImages: true
      },
      issuedAt: '2026-10-14T09:00:00.000Z'
    }
  ];

  it('yields identical effective capabilities for every client kind', () => {
    // `hello` is deliberately ignored: authority computation takes no client facts.
    const results = hellos.map((_hello) => effectiveCapabilities(provider, selection));
    for (const result of results.slice(1)) expect(result).toEqual(results[0]);
    // A touch-only phone did not narrow the remote grant set, and a desktop
    // with a mouse did not widen it.
    expect(results[0]?.actions).toEqual(['activate', 'set_text', 'scroll', 'key']);
  });

  it('derives presentation-only features from grants, not from client kind', () => {
    const granted = new Set(['view.live_frames', 'files.receive', 'input.touch_transform']);
    const perClient = hellos.map((hello) =>
      resolveOptionalCapabilities(hello.wants ?? [], granted)
    );
    // The no-mouse mobile and the web client asked for overlapping granted
    // tokens; what they get is the same intersection — never a kind bonus.
    expect(perClient[0]).toEqual(['view.live_frames', 'input.touch_transform']);
    expect(perClient[1]).toEqual(['view.live_frames', 'files.receive']);
    expect(perClient[2]).toEqual([]);
  });
});

describe('error taxonomy', () => {
  it('maps every code to exactly one canonical recovery action', () => {
    const codes = interactionErrorCodeSchema.options;
    expect(codes.length).toBe(Object.keys(RECOVERY_BY_ERROR_CODE).length);
    for (const code of codes)
      expect(['retry', 'reobserve', 'takeover', 'reconfigure', 'stop']).toContain(
        RECOVERY_BY_ERROR_CODE[code]
      );
  });

  it('rejects mismatched recovery on the same error', () => {
    expect(
      interactionErrorSchema.safeParse({
        code: 'observation_stale',
        message: 'stale',
        recovery: 'stop',
        retryable: false
      }).success
    ).toBe(false);
  });

  it('rejects unknown generic codes', () => {
    expect(
      interactionErrorSchema.safeParse({
        code: 'tool_failed',
        message: 'generic',
        recovery: 'retry',
        retryable: true
      }).success
    ).toBe(false);
  });
});
