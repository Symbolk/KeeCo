import { createHash } from 'node:crypto';
import { z } from 'zod';

/** Provider-neutral resource memory. References describe provenance, never grant access. */
export interface MemoryMaterial {
  readonly source: {
    readonly provider: string;
    readonly resourceType: string;
    readonly id: string;
    readonly part: string;
    readonly revision: string;
    readonly digest: string;
  };
  readonly label: string;
  readonly visibility: 'resource' | 'private';
  readonly form: 'original';
  readonly mediaType: 'text/plain';
  readonly text: string;
}

export interface ResourceMemoryRequest {
  readonly runId?: string;
  readonly delegated?: boolean;
  readonly tenantId: string;
  readonly userId: string;
  readonly sessionId: string | null;
  readonly signal?: AbortSignal;
}

export interface ResourceMemoryMaterials {
  readonly format: 'keeco.resource-memory.v1';
  /** This is resource-scoped memory, not independently owned account data. */
  readonly scope: {
    readonly kind: 'resource';
    readonly tenantId: string;
    readonly userId: string;
    readonly sessionId: string | null;
  };
  readonly trust: 'reference';
  readonly materials: readonly MemoryMaterial[];
}

/** Replacements must authorize each read and preserve source versions and original text. */
export interface ResourceMemoryProvider {
  readMaterials(request: ResourceMemoryRequest): Promise<ResourceMemoryMaterials>;
  /** Authorize an already-recorded conversation fact against current resource/audience
   * permissions. Updates do not rewrite chat history or make it active memory.
   * Providers without this port retain exact-source authorization. */
  authorizeHistory?(
    request: ResourceMemoryRequest,
    recorded: ResourceMemoryMaterials | null
  ): Promise<boolean>;
}

export function memoryMaterialDigest(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

const materialsSchema = z.strictObject({
  format: z.literal('keeco.resource-memory.v1'),
  scope: z.strictObject({
    kind: z.literal('resource'),
    tenantId: z.string().min(1),
    userId: z.string().min(1),
    sessionId: z.string().min(1).nullable()
  }),
  trust: z.literal('reference'),
  materials: z.array(
    z.strictObject({
      source: z.strictObject({
        provider: z.string().min(1),
        resourceType: z.string().min(1),
        id: z.string().min(1),
        part: z.string().min(1),
        revision: z.string().min(1),
        digest: z.string().regex(/^sha256:[a-f0-9]{64}$/)
      }),
      label: z.string(),
      visibility: z.enum(['resource', 'private']),
      form: z.literal('original'),
      mediaType: z.literal('text/plain'),
      text: z.string()
    })
  )
});

/** Validate the replacement boundary without silently dropping fields or truncating text. */
export function parseResourceMemoryMaterials(value: unknown): ResourceMemoryMaterials {
  const result = materialsSchema.parse(value);
  const sources = new Set<string>();
  for (const item of result.materials) {
    const { provider, resourceType, id, part } = item.source;
    const key = JSON.stringify([provider, resourceType, id, part]);
    if (sources.has(key) || item.source.digest !== memoryMaterialDigest(item.text))
      throw new Error('memory_material_integrity_invalid');
    sources.add(key);
  }
  return result;
}
