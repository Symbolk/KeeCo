import { createHash } from 'node:crypto';
import type { Context, Plugin } from 'cordis';
import cordisManifest from 'cordis/package.json' with { type: 'json' };
import loaderManifest from '@cordisjs/plugin-loader/package.json' with { type: 'json' };
import { lockProfile, type LockedProfile } from './bundle.js';
import { openComposition, type Composition } from './mount.js';
import type { CompositionArtifactVerifier } from './publication.js';

/** Compiled first-party code registered by the application deployment. */
export interface TrustedPublishedModule {
  readonly name: string;
  readonly version: string;
  readonly digest: string;
  readonly plugin: Plugin;
  /** Exact local deployment package bytes behind this compiled registration. */
  openCode(): AsyncIterable<Uint8Array> | Promise<AsyncIterable<Uint8Array>>;
}

/**
 * Prepare one immutable published profile in a fresh Cordis scope. Retained
 * bytes and the local trusted module declaration must both match every pin;
 * this never imports executable code from an artifact or a remote package.
 */
export async function preparePublishedComposition(
  ctx: Context,
  profile: LockedProfile,
  modules: readonly TrustedPublishedModule[],
  verifyArtifact: CompositionArtifactVerifier
): Promise<{ publicationId: string; composition: Composition }> {
  if (lockProfile(profile, profile.artifacts).publicationId !== profile.publicationId)
    throw new Error('Composition publication failed integrity validation');
  const actualHost: Readonly<Record<string, string>> = {
    cordis: cordisManifest.version,
    '@cordisjs/plugin-loader': loaderManifest.version
  };
  for (const [name, installed] of Object.entries(actualHost)) {
    if (profile.host[name] !== installed)
      throw new Error(
        `Published composition requires ${name}@${profile.host[name] ?? '(missing)'}; host has ${installed}`
      );
  }
  for (const bundle of profile.bundles) {
    for (const [name, required] of Object.entries(bundle.peers)) {
      if (actualHost[name] !== required)
        throw new Error(
          `Published bundle ${bundle.id} requires ${name}@${required}; host has ${actualHost[name] ?? '(missing)'}`
        );
    }
  }
  for (const name of Object.keys(profile.host)) {
    if (!Object.hasOwn(actualHost, name))
      throw new Error(`Published composition host ${name} has no runtime verifier`);
  }
  const registry = new Map<string, TrustedPublishedModule>();
  for (const module of modules) {
    if (registry.has(module.name)) throw new Error(`Duplicate trusted module ${module.name}`);
    registry.set(module.name, module);
  }
  const enabled = profile.entries.filter((entry) => !entry.disabled);
  const pins = new Map(profile.artifacts.map((pin) => [pin.name, pin]));
  for (const entry of enabled) {
    const pin = pins.get(entry.name);
    const module = registry.get(entry.name);
    if (!pin || !module) throw new Error(`Trusted module ${entry.name} is unavailable`);
    if (module.version !== pin.version || module.digest !== pin.digest)
      throw new Error(`Trusted module ${entry.name} does not match the published code pin`);
  }
  for (const name of registry.keys()) {
    if (!pins.has(name)) throw new Error(`Trusted module ${name} is not in this publication`);
  }
  for (const [name, module] of registry) {
    const hash = createHash('sha256');
    for await (const chunk of await module.openCode()) hash.update(chunk);
    if (`sha256:${hash.digest('hex')}` !== pins.get(name)!.digest)
      throw new Error(`Local trusted module ${name} bytes do not match the publication`);
  }
  for (const pin of profile.artifacts) await verifyArtifact(pin);

  const composition = openComposition(ctx, profile.entries);
  try {
    await composition.mountAll(
      enabled.map((entry) => ({
        id: entry.id,
        name: entry.name,
        plugin: registry.get(entry.name)!.plugin
      }))
    );
    if (
      composition
        .snapshot()
        .some(
          (entry) => !profile.entries.find((row) => row.id === entry.id)?.disabled && !entry.active
        )
    )
      throw new Error('Published composition has inactive entries');
    return { publicationId: profile.publicationId, composition };
  } catch (cause) {
    try {
      await composition.dispose();
    } catch (releaseError) {
      throw new AggregateError(
        [cause, releaseError],
        'Published candidate failed and its resources were not fully released',
        { cause: releaseError }
      );
    }
    throw cause;
  }
}
