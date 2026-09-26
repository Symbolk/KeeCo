import { createHash } from 'node:crypto';
import { Context, type Plugin } from 'cordis';
import { describe, expect, it } from 'vitest';
import {
  assertUnpublishedComposition,
  compositionArtifactVerifier,
  apiBundle,
  cordisHost,
  InMemoryCompositionPublicationStore,
  lockProfile,
  executionCompositionScope,
  platformBundle,
  preparePublishedComposition,
  resolveProfile,
  workerBundle
} from '@keeco/plugins';

describe('versioned Cordis bundles', () => {
  it('prepares only byte-verified exact trusted modules and keeps old fibers alive', async () => {
    const profile = resolveProfile(
      [
        {
          id: 'published-example',
          version: '1.0.0',
          peers: cordisHost,
          entries: [{ id: 'example', name: '@example/plugin' }]
        }
      ],
      cordisHost
    );
    const firstBytes = Buffer.from('compiled first-party package v1');
    const secondBytes = Buffer.from('compiled first-party package v2');
    const digest = (bytes: Uint8Array) =>
      `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    const pin = {
      name: '@example/plugin',
      version: '1.0.0',
      tenantId: 'tenant',
      artifactId: 'artifact-v1',
      digest: digest(firstBytes)
    };
    const first = lockProfile(profile, [pin]);
    const incompatibleHost = lockProfile(
      resolveProfile(
        [
          {
            id: 'published-example',
            version: '1.0.0',
            peers: { cordis: '5.0.0' },
            entries: [{ id: 'example', name: '@example/plugin' }]
          }
        ],
        { ...cordisHost, cordis: '5.0.0' }
      ),
      [pin]
    );
    const second = lockProfile(profile, [
      { ...pin, version: '2.0.0', artifactId: 'artifact-v2', digest: digest(secondBytes) }
    ]);
    let active = 0;
    const plugin = (): Plugin.Object => ({
      apply(ctx) {
        ctx.effect(() => {
          active += 1;
          return () => {
            active -= 1;
          };
        });
      }
    });
    const root = new Context();
    const firstModule = {
      name: pin.name,
      version: pin.version,
      digest: pin.digest,
      plugin: plugin(),
      openCode: async function* () {
        yield firstBytes;
      }
    };
    const secondModule = {
      name: pin.name,
      version: '2.0.0',
      digest: digest(secondBytes),
      plugin: plugin(),
      openCode: async function* () {
        yield secondBytes;
      }
    };
    await expect(
      preparePublishedComposition(root, incompatibleHost, [firstModule], async () => undefined)
    ).rejects.toThrow('requires cordis@5.0.0');
    await expect(
      preparePublishedComposition(root, first, [secondModule], async () => undefined)
    ).rejects.toThrow('does not match the published code pin');
    await expect(
      preparePublishedComposition(
        root,
        first,
        [{ ...firstModule, openCode: secondModule.openCode }],
        async () => undefined
      )
    ).rejects.toThrow('bytes do not match the publication');
    await expect(
      preparePublishedComposition(root, first, [firstModule], async () => {
        throw new Error('artifact bytes changed');
      })
    ).rejects.toThrow('artifact bytes changed');
    expect(active).toBe(0);
    const old = await preparePublishedComposition(
      root,
      first,
      [firstModule],
      async () => undefined
    );
    await expect(
      preparePublishedComposition(
        root,
        second,
        [
          {
            ...secondModule,
            plugin: {
              apply() {
                throw new Error('candidate activation failed');
              }
            }
          }
        ],
        async () => undefined
      )
    ).rejects.toThrow('candidate activation failed');
    expect(active).toBe(1);
    const candidate = await preparePublishedComposition(
      root,
      second,
      [secondModule],
      async () => undefined
    );
    expect(old.publicationId).toBe(first.publicationId);
    expect(candidate.publicationId).toBe(second.publicationId);
    expect(active).toBe(2);
    await candidate.composition.dispose();
    expect(active).toBe(1);
    await old.composition.dispose();
    expect(active).toBe(0);
  });

  it('verifies retained executable bytes and length before accepting a pin', async () => {
    const bytes = Buffer.from('trusted package');
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    const pin = {
      name: '@example/plugin',
      version: '1.0.0',
      digest,
      tenantId: 'tenant',
      artifactId: 'artifact'
    };
    const source = (content: Uint8Array, recordDigest = digest, sizeBytes = bytes.length) => ({
      async open() {
        return {
          record: { digest: recordDigest, sizeBytes },
          stream: (async function* () {
            yield content;
          })()
        };
      }
    });
    await expect(compositionArtifactVerifier(source(bytes))(pin)).resolves.toBeUndefined();
    await expect(
      compositionArtifactVerifier(source(Buffer.from('altered package')))(pin)
    ).rejects.toThrow('bytes changed');
    await expect(
      compositionArtifactVerifier(source(bytes, digest, bytes.length + 1))(pin)
    ).rejects.toThrow('bytes changed');
    await expect(
      compositionArtifactVerifier(source(bytes, `sha256:${'0'.repeat(64)}`))(pin)
    ).rejects.toThrow('drifted');
  });

  it('refuses static nodes when a durable execution publication appears', async () => {
    const store = new InMemoryCompositionPublicationStore();
    const scope = executionCompositionScope('tenant', 'workspace');
    expect(executionCompositionScope('tenant:a', 'b')).not.toBe(
      executionCompositionScope('tenant', 'a:b')
    );
    await expect(assertUnpublishedComposition(store, scope)).resolves.toBeUndefined();
    const profile = resolveProfile(
      [
        {
          id: 'candidate',
          version: '1.0.0',
          peers: cordisHost,
          entries: [{ id: 'plugin', name: '@example/plugin' }]
        }
      ],
      cordisHost
    );
    const locked = lockProfile(profile, [
      {
        name: '@example/plugin',
        version: '1.0.0',
        digest: `sha256:${'a'.repeat(64)}`,
        tenantId: 'tenant',
        artifactId: 'artifact'
      }
    ]);
    await store.save(locked);
    await store.publish(scope, 0, locked.publicationId, async () => undefined);
    await expect(assertUnpublishedComposition(store, scope)).rejects.toThrow(
      'not prepared on this execution node'
    );
    await expect(
      assertUnpublishedComposition(
        { head: async () => Promise.reject(new Error('database down')) },
        scope
      )
    ).rejects.toThrow('database down');
  });

  it('resolves an ordered profile to one stable configuration revision', () => {
    const first = resolveProfile([platformBundle, apiBundle], cordisHost);
    const again = resolveProfile([platformBundle, apiBundle], cordisHost);
    expect(first.id).toBe(again.id);
    expect(first.id).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(first.entries.map((entry) => entry.id)).toContain('keeco-agent-runs');
    expect(resolveProfile([workerBundle], cordisHost).id).not.toBe(first.id);
    expect(
      resolveProfile([platformBundle, apiBundle], cordisHost, [
        { id: 'keeco-monitor', disabled: true }
      ]).id
    ).not.toBe(first.id);
  });

  it('blocks peer drift, duplicate bundles, and duplicate plugin instances before loading', () => {
    expect(() => resolveProfile([apiBundle], { ...cordisHost, cordis: '4.0.0-rc.9' })).toThrow(
      'requires cordis@4.0.0-rc.10'
    );
    expect(() => resolveProfile([platformBundle, platformBundle], cordisHost)).toThrow(
      'Duplicate composition bundle'
    );
    expect(() => resolveProfile([apiBundle, apiBundle], cordisHost)).toThrow();
    expect(() =>
      resolveProfile(
        [
          platformBundle,
          {
            id: 'collision',
            version: '1.0.0',
            peers: cordisHost,
            entries: [{ id: 'keeco-monitor', name: '@example/monitor' }]
          }
        ],
        cordisHost
      )
    ).toThrow('Duplicate composition id');
  });

  it('uses a canonical digest for equivalent configuration objects', () => {
    const left = resolveProfile(
      [
        {
          id: 'example',
          version: '1.0.0',
          peers: cordisHost,
          entries: [{ id: 'x', name: '@example/x', config: { a: 1, b: 2 } }]
        }
      ],
      cordisHost
    );
    const right = resolveProfile(
      [
        {
          id: 'example',
          version: '1.0.0',
          peers: cordisHost,
          entries: [{ id: 'x', name: '@example/x', config: { b: 2, a: 1 } }]
        }
      ],
      cordisHost
    );
    expect(right.id).toBe(left.id);
    expect(() => {
      (left.entries[0]!.config as { a: number }).a = 3;
    }).toThrow();
  });

  it('locks every enabled module to exact bytes and changes identity when code changes', async () => {
    const profile = resolveProfile(
      [
        {
          id: 'example',
          version: '1.0.0',
          peers: cordisHost,
          entries: [
            { id: 'one', name: '@example/one' },
            { id: 'two', name: '@example/two', disabled: true }
          ]
        }
      ],
      cordisHost
    );
    const pin = {
      name: '@example/one',
      version: '1.0.0',
      digest: `sha256:${'a'.repeat(64)}`,
      tenantId: 'test-tenant',
      artifactId: 'artifact-1'
    };
    expect(() => lockProfile(profile, [])).toThrow('no artifact pin');
    expect(() => lockProfile(profile, [{ ...pin, digest: 'latest' }])).toThrow('invalid digest');
    expect(() => lockProfile(profile, [pin, pin])).toThrow('Duplicate artifact pin');
    const first = lockProfile(profile, [pin]);
    const upgraded = lockProfile(profile, [
      { ...pin, version: '1.0.1', digest: `sha256:${'b'.repeat(64)}`, artifactId: 'artifact-2' }
    ]);
    expect(first.id).toBe(upgraded.id);
    expect(first.publicationId).not.toBe(upgraded.publicationId);

    const store = new InMemoryCompositionPublicationStore();
    const verified = async () => {};
    await store.save(first);
    await store.save(upgraded);
    const altered = structuredClone(first);
    (altered.entries[0] as { id: string }).id = 'different-instance';
    await expect(store.save(altered)).rejects.toThrow('integrity validation');
    expect(await store.publish('api', 0, first.publicationId, verified)).toMatchObject({
      generation: 1,
      publicationId: first.publicationId
    });
    expect(await store.publish('api', 0, upgraded.publicationId, verified)).toBeNull();
    expect(await store.publish('api', 1, upgraded.publicationId, verified)).toMatchObject({
      generation: 2,
      publicationId: upgraded.publicationId
    });
    expect((await store.get(first.publicationId))?.artifacts).toEqual([pin]);
    expect((await store.head('worker')).generation).toBe(0);
  });
});
