import {
  registerCommunityPluginCatalog,
  type ResolveCommunity
} from './community-plugin-catalog.js';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  PackageStore,
  acquirePluginPackage,
  fetchPackageBytes,
  portablePackageFiles,
  readInstalledPackage,
  readPackageTar,
  type PackageAcquisitionOptions,
  type RuntimeHostPeer
} from '@keeco/harness';
import {
  parseDshMarketIndex,
  dshInstallSource,
  verifyDshBundleSource,
  toBundlePackageSupply
} from '@keeco/imports';
import { pluginPackageNameSchema, UnsupportedManifestPluginDeclaration } from '@keeco/contracts';
import { buildPluginTarget, pluginTargetDigest } from '@keeco/plugins/compatibility/dsh';
import { SafeWebTransport, type ACLPolicy } from '@keeco/websearch';
import {
  StandardPluginError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';

const sourceUrl = z
  .string()
  .url()
  .max(4096)
  .refine((value) => {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  });
const indexInput = z.strictObject({ indexUrl: sourceUrl });
const installInput = indexInput.extend({
  name: pluginPackageNameSchema,
  version: z.string().min(1).max(128),
  idempotencyKey: z.string().min(1).max(160),
  expectedHeadDigest: z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .nullable()
    .default(null),
  allowedOrigins: z.array(sourceUrl).max(16).default([])
});

/** Public indexes are data. Every byte request uses the existing DNS-pinned host egress transport. */
export class PluginMarketAcquisition {
  constructor(
    private readonly options: {
      service: StandardPluginService;
      hostPeers: readonly Pick<RuntimeHostPeer, 'name' | 'version'>[];
      transport: Pick<SafeWebTransport, 'request'>;
      policy?(actor: StandardActor): Promise<ACLPolicy>;
    }
  ) {}

  private optionsFor(
    actor: StandardActor,
    root: string,
    allowed: Set<string>
  ): PackageAcquisitionOptions {
    const authorizeUrl = (url: URL) => allowed.has(url.origin);
    const options: PackageAcquisitionOptions = {
      store: new PackageStore(join(root, 'content')),
      temporaryRoot: join(root, 'tmp'),
      approval: {
        kind: 'approved-archive',
        approvedBy: actor.subjectId,
        approvedAt: new Date().toISOString()
      },
      hostPeers: Object.fromEntries(
        this.options.hostPeers.map((peer) => [peer.name, peer.version])
      ),
      authorizeUrl,
      maxTotalBytes: 64 * 1024 * 1024,
      maxArchiveBytes: 32 * 1024 * 1024,
      request: async ({ url, maxBytes, signal }) => {
        const response = await this.options.transport.request({
          url: url.href,
          tenantId: actor.tenantId,
          signal,
          limit: maxBytes,
          purpose: 'fetch',
          allowTruncation: false,
          manualRedirects: true,
          authorizeUrl: (value) => {
            if (!authorizeUrl(new URL(value))) throw new Error('Package origin is not approved');
          },
          policy: () =>
            this.options.policy?.(actor) ??
            Promise.resolve({ internetBlacklist: [], internalWhitelist: [] })
        });
        await response.revalidate();
        await this.options.service.assertAction(actor, 'import');
        return {
          status: response.statusCode,
          ...(response.location !== undefined ? { location: response.location } : {}),
          bytes: response.body
        };
      }
    };
    return {
      ...options,
      gitEntries: async (source) => {
        // The archive API preserves the exact Git commit while retaining the same pinned egress path.
        const url = new URL(source.url);
        const match = /^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.pathname);
        if (url.hostname !== 'github.com' || !match)
          throw new Error('This Git host needs an archive transport adapter');
        const archiveUrl = new URL(
          `https://codeload.github.com/${match[1]}/${match[2]}/tar.gz/${source.commit}`
        );
        const entries = await readPackageTar(
          await fetchPackageBytes(archiveUrl, options, 32 * 1024 * 1024),
          false,
          64 * 1024 * 1024
        );
        const roots = new Set(entries.map((entry) => entry.path.split('/')[0]));
        if (roots.size !== 1) throw new Error('Git archive has multiple roots');
        const prefix = `${[...roots][0]}/${source.path ? `${source.path}/` : ''}`;
        return entries
          .filter((entry) => entry.path.startsWith(prefix) && entry.path.length > prefix.length)
          .map((entry) => ({ ...entry, path: entry.path.slice(prefix.length) }));
      }
    };
  }

  async index(actor: StandardActor, indexUrl: string) {
    await this.options.service.assertAction(actor, 'import');
    sourceUrl.parse(indexUrl);
    const root = await mkdtemp(join(tmpdir(), 'keeco-market-index-'));
    try {
      const options = this.optionsFor(actor, root, new Set([new URL(indexUrl).origin]));
      return parseDshMarketIndex(
        JSON.parse(
          (await fetchPackageBytes(new URL(indexUrl), options, 4 * 1024 * 1024)).toString('utf8')
        ),
        indexUrl
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  async import(actor: StandardActor, value: z.input<typeof installInput>) {
    const input = installInput.parse(value);
    const index = await this.index(actor, input.indexUrl);
    const plugin = index.plugins.find((row) => row.name === input.name);
    if (!plugin) throw new StandardPluginError('not_found', 'Market plugin was not found');
    const source = dshInstallSource(plugin, input.version);
    const root = await mkdtemp(join(tmpdir(), 'keeco-market-acquisition-'));
    try {
      const origins = new Set([
        new URL(input.indexUrl).origin,
        ...input.allowedOrigins.map((url) => new URL(url).origin)
      ]);
      if (source.source.type === 'npm')
        origins.add(new URL(source.source.registry ?? 'https://registry.npmjs.org/').origin);
      else {
        origins.add(new URL(source.source.url).origin);
        if (new URL(source.source.url).hostname === 'github.com')
          origins.add('https://codeload.github.com');
      }
      const options = this.optionsFor(actor, root, origins);
      // Raw DSH sources may declare their kernel as a dependency. It is never downloaded or loaded.
      const raw = await acquirePluginPackage(source, { ...options, sourceOnly: true });
      const rawFiles = await readInstalledPackage(raw.root);
      const manifest = JSON.parse(
        Buffer.from(rawFiles.find((file) => file.path === 'package.json')!.content).toString('utf8')
      );
      const native = verifyDshBundleSource(source, manifest).format === 'keeco';
      const name = native
        ? source.name
        : `@keeco-adapted/dsh-${createHash('sha256').update(source.name).digest('hex').slice(0, 24)}`;
      const digest = native ? pluginTargetDigest(rawFiles) : null;
      const target = digest
        ? { files: rawFiles, sourceDigest: digest, targetDigest: digest, findings: [] }
        : buildPluginTarget({
            files: rawFiles,
            target: 'keeco',
            name,
            version: source.version
          });
      if (!target.targetDigest)
        return {
          status: 'unsupported' as const,
          source,
          findings: target.findings,
          sourceDigest: target.sourceDigest
        };
      const acquired = await acquirePluginPackage(
        { ...source, name },
        {
          ...options,
          rootEntries: target.files.map((file) => ({
            path: file.path,
            bytes: file.content,
            size: file.content.byteLength,
            kind: 'file' as const
          }))
        }
      );
      const supply = toBundlePackageSupply(await portablePackageFiles(acquired));
      const revision = await this.options.service.importPackage(
        actor,
        supply,
        input.idempotencyKey,
        input.expectedHeadDigest
      );
      return {
        status: 'imported' as const,
        revision,
        source,
        sourceDigest: target.sourceDigest,
        targetDigest: target.targetDigest,
        findings: target.findings,
        buildScripts: raw.buildScripts,
        skippedOptional: acquired.skippedOptional,
        executable: false
      };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}

export function registerPluginMarketRoutes(
  app: FastifyInstance,
  options: {
    community?: ResolveCommunity | undefined;
    service: StandardPluginService;
    resolveActor(request: FastifyRequest): Promise<StandardActor | null> | StandardActor | null;
    hostPeers: readonly Pick<RuntimeHostPeer, 'name' | 'version'>[];
  }
) {
  const transport = new SafeWebTransport();
  registerCommunityPluginCatalog(app, options.community ?? (async () => null));
  const market = new PluginMarketAcquisition({ ...options, transport });
  app.addHook('onClose', () => transport.close());
  for (const action of ['index', 'imports'] as const)
    app.post(`/api/v1/plugins/markets/dsh/${action}`, async (request, reply) => {
      const actor = await options.resolveActor(request);
      if (!actor) return reply.code(401).send({ error: { code: 'unauthenticated' } });
      try {
        if (action === 'index')
          return await market.index(actor, indexInput.parse(request.body).indexUrl);
        return await market.import(actor, installInput.parse(request.body));
      } catch (cause) {
        if (
          cause instanceof UnsupportedManifestPluginDeclaration ||
          (cause instanceof StandardPluginError &&
            (cause.reason === 'manifest_plugin_declaration_unsupported' ||
              cause.reason === 'bundle_contract_required'))
        )
          return reply.code(400).send({ error: { code: 'invalid_package', reason: cause.reason } });
        if (cause instanceof StandardPluginError)
          return reply
            .code(cause.code === 'unauthorized' ? 403 : 409)
            .send({ error: { code: cause.code } });
        return reply.code(400).send({
          error: {
            code: cause instanceof z.ZodError ? 'invalid_request' : 'market_acquisition_failed'
          }
        });
      }
    });
  return market;
}
