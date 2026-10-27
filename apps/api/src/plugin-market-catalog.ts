import { bundledPluginDocumentation } from './bundled-plugin-documentation.js';
import { PgStandardMarketStore, type StandardMarketStore } from './standard-market-store.js';
import { onlinePluginConfigurationKey } from './plugin-online-configuration.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import {
  StandardPluginError,
  type StandardPluginService,
  type StandardRevision
} from '@keeco/plugin-platform';
import {
  boundStandardPackage,
  boundStandardRevision,
  standardMarketActor,
  standardMarketBinding
} from './plugin-market-standard.js';
import type { StandardMarketSnapshot } from './plugin-market-standard.js';
import type { BundledPluginDocument } from './bundled-plugin-catalog.js';
import { cordisDisplayDocument, type CordisPluginDocument } from './cordis-plugin-catalog.js';
import { projectDisplay } from './plugin-market-display.js';
import {
  reconcileStandardMarketCatalog,
  standardMarketRelease
} from './standard-market-catalog-projection.js';
import {
  allowedQuery,
  assertTenantContext,
  digestOf,
  idempotencyKey,
  isDigest,
  MarketError,
  marketFail,
  marketProblem,
  newId,
  parsePageSize,
  PlainCursor,
  readJsonObjectBody,
  requireString,
  sha256Hex
} from './plugin-market-shared.js';

/**
 * The enterprise catalog group, ported from the legacy pluginmarket
 * enterprise service: the merged listing with the UNSIGNED cursor, the
 * exact (sourceNamespace, packageKey) lookup with found:false semantics,
 * release intake (imports; the enterprise path is fully local, the
 * community-intake path needs the hub adapter and answers the legacy
 * not-configured 503), immutable install plans, the community search /
 * hub-intent unconfigured branches, and the static contracts index.
 */

export interface MarketCatalogOptions {
  pool?: Pool;
  management?: StandardMarketStore;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
  standard?: StandardPluginService | null;
  /** Production plugin inventory: only real Cordis declarations/Fibers. */
  cordis?: (actor: {
    tenantId: string;
    userId: string;
  }) => Promise<readonly CordisPluginDocument[]>;
  bundled?: (actor: {
    tenantId: string;
    userId: string;
  }) => Promise<readonly BundledPluginDocument[]>;
}

/** Old catalog rows can claim installability even though no package binding exists. */
function unboundCatalogDisplay(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const display = value as Record<string, unknown>;
  const release = display['release'];
  const actions = display['actions'];
  return {
    ...display,
    ...(release && typeof release === 'object' && !Array.isArray(release)
      ? { release: { ...release, catalogOnly: true } }
      : {}),
    ...(Array.isArray(actions)
      ? {
          actions: actions.map((value: unknown) => {
            if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
            const action = value as Record<string, unknown>;
            if (action['code'] !== 'install') return action;
            const blockers = Array.isArray(action['blockers'])
              ? action['blockers'].filter((item): item is string => typeof item === 'string')
              : [];
            return {
              ...action,
              executable: false,
              blockers: [...new Set([...blockers, 'standard_package_binding_unavailable'])]
            };
          })
        }
      : {})
  };
}

function installedSibling(
  revision: StandardRevision,
  installations: StandardMarketSnapshot[],
  userId: string
): StandardMarketSnapshot | null {
  return (
    installations.find(
      (item) =>
        item.revision.packageKey === revision.packageKey &&
        (item.installation.scopeKind === 'tenant' ||
          (item.installation.scopeKind === 'user' && item.installation.scopeId === userId)) &&
        item.installation.observedState !== 'tombstoned'
    ) ?? null
  );
}

function installBlockers(
  revision: StandardRevision | null,
  installation: StandardMarketSnapshot | null,
  canInstall: boolean
): string[] {
  if (!revision) return ['standard_package_binding_unavailable'];
  if (installation)
    return [
      installation.revision.packageId === revision.packageId
        ? 'already_installed'
        : 'explicit_upgrade_required'
    ];
  return canInstall ? [] : ['permission_denied'];
}

function catalogDisplay(
  value: unknown,
  revision: StandardRevision | null,
  installation: StandardMarketSnapshot | null,
  canInstall: boolean
): unknown {
  if (
    revision &&
    (!revision.components.length ||
      revision.components.some(
        (component) => !['mcp-server', 'agent-skill'].includes(component.kind)
      ))
  )
    revision = null;
  if (!revision) {
    const display = unboundCatalogDisplay(value) as Record<string, unknown>;
    if (installation?.revision.components.every((c) => c.kind === 'session-command'))
      return {
        ...display,
        context: {
          ...(display['context'] as object),
          installation: 'installed',
          health: installation.installation.observedState === 'active' ? 'available' : 'unavailable'
        }
      };
    return display;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const display = value as Record<string, unknown>;
  const release = display['release'];
  const actions = display['actions'];
  const context = display['context'];
  const blockers = installBlockers(revision, installation, canInstall);
  return {
    ...display,
    ...(release && typeof release === 'object' && !Array.isArray(release)
      ? { release: { ...release, catalogOnly: false } }
      : {}),
    ...(context && typeof context === 'object' && !Array.isArray(context)
      ? {
          context: {
            ...context,
            installation: installation?.installation.observedState ?? 'not-installed'
          }
        }
      : {}),
    ...(Array.isArray(actions)
      ? {
          actions: actions.map((value: unknown) => {
            if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
            const action = value as Record<string, unknown>;
            return action['code'] === 'install'
              ? {
                  ...action,
                  executable: blockers.length === 0,
                  blockers
                }
              : action;
          })
        }
      : {})
  };
}

async function readableStandardRevisions(
  standard: StandardPluginService | null | undefined,
  actor: { tenantId: string; userId: string },
  canRead: boolean
): Promise<StandardRevision[]> {
  if (!standard || !canRead) return [];
  try {
    return await standard.listRevisions(standardMarketActor(actor));
  } catch (error) {
    if (error instanceof StandardPluginError && error.code === 'unauthorized') return [];
    throw error;
  }
}

export function registerPluginMarketCatalog(
  app: FastifyInstance,
  options: MarketCatalogOptions
): void {
  // Encapsulated scope: MarketError renders the legacy problem envelope here.
  void app.register(async (scope) => {
    scope.setErrorHandler((error, request, reply) => {
      if (error instanceof MarketError) return marketProblem(reply, request, error);
      throw error;
    });
    const { authorize, resolveActor } = options;
    const pool = options.pool!;
    const management = options.management ?? new PgStandardMarketStore(pool);

    const requirePermission = async (
      request: FastifyRequest,
      permission: string
    ): Promise<{ tenantId: string; userId: string }> => {
      const actor = resolveActor(request);
      if (!actor)
        throw new MarketError(
          401,
          'plugin_market_permission_denied',
          'Authentication is required.'
        );
      assertTenantContext(request, actor.tenantId);
      if (!(await authorize(actor, permission))) throw marketFail.denied();
      return actor;
    };

    // ------------------------------------------------------------- catalog list
    scope.get('/api/v1/plugin-market/catalog', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
      if (options.cordis) {
        const query = allowedQuery(request, ['tenantId', 'cursor', 'pageSize']);
        const pageSize = parsePageSize(query['pageSize'], 100);
        const nativeDocuments = await options.cordis(actor);
        const nativePackageIds = new Set(
          nativeDocuments.flatMap((document) =>
            document.managedPackageId ? [document.managedPackageId] : []
          )
        );
        const revisions = await readableStandardRevisions(
          options.standard,
          actor,
          await authorize(actor, 'plugin.read')
        );
        const installations =
          revisions.length && options.standard
            ? await options.standard.listInstallations(standardMarketActor(actor))
            : [];
        const canInstall =
          (await authorize(actor, 'agent.manage')) && (await authorize(actor, 'plugin.manage'));
        const heads = new Map<string, StandardRevision>();
        for (const revision of revisions) {
          const current = heads.get(revision.packageKey);
          if (!current || revision.sequence > current.sequence)
            heads.set(revision.packageKey, revision);
        }
        const documents = [
          ...nativeDocuments
            .filter((document) => document.product.sourceNamespace !== 'agent-plugins')
            .map((document) => ({
              identity: [document.product.sourceNamespace, document.product.packageKey],
              display: cordisDisplayDocument(document)
            })),
          ...[...heads.values()]
            .filter((revision) => !nativePackageIds.has(revision.packageId))
            .sort((a, b) => a.packageKey.localeCompare(b.packageKey))
            .map((revision) => ({
              identity: ['agent-plugins', revision.packageKey, revision.packageId],
              display: catalogDisplay(
                standardMarketRelease(revision).display,
                revision,
                installedSibling(revision, installations, actor.userId),
                canInstall
              )
            }))
        ];
        const cursor = query['cursor'] ? PlainCursor.decode(query['cursor']) : null;
        const offset = cursor?.['offset'] ?? 0;
        const fingerprint = digestOf(documents.map((document) => document.identity));
        if (cursor && (cursor['version'] !== 'cordis-v1' || cursor['fingerprint'] !== fingerprint))
          throw marketFail.cursor();
        if (
          typeof offset !== 'number' ||
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          offset > documents.length
        )
          throw marketFail.cursor();
        const items = documents
          .slice(offset, offset + pageSize)
          .map((document) => document.display);
        const next = offset + items.length;
        return reply.send({
          items,
          ...(next < documents.length
            ? {
                nextCursor: PlainCursor.encode({ version: 'cordis-v1', fingerprint, offset: next })
              }
            : {})
        });
      }
      const canReadStandard = await authorize(actor, 'plugin.read');
      const standardRevisions = await readableStandardRevisions(
        options.standard,
        actor,
        canReadStandard
      );
      await reconcileStandardMarketCatalog(pool, actor.tenantId, standardRevisions);
      const query = allowedQuery(request, ['tenantId', 'cursor', 'pageSize']);
      const pageSize = parsePageSize(query['pageSize'], 100);
      const cursor = query['cursor'] ? PlainCursor.decode(query['cursor']) : null;
      const bundledCatalog = (await options.bundled?.(actor)) ?? [];
      let bundled: readonly BundledPluginDocument[] = [];
      let dbPageSize = pageSize;
      if (!cursor || cursor['version'] === 'bundled-v1') {
        const offset = cursor ? cursor['offset'] : 0;
        if (
          typeof offset !== 'number' ||
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          offset > bundledCatalog.length ||
          (cursor && bundledCatalog.length === 0)
        )
          throw marketFail.cursor();
        bundled = bundledCatalog.slice(offset, offset + pageSize);
        dbPageSize -= bundled.length;
        if (dbPageSize === 0) {
          return reply.send({
            items: bundled,
            nextCursor: PlainCursor.encode({
              version: 'bundled-v1',
              offset: offset + bundled.length
            })
          });
        }
      }
      let afterNamespace = '';
      let afterPackageKey = '';
      if (cursor && cursor['version'] !== 'bundled-v1') {
        if (
          cursor['version'] === 'v2' &&
          typeof cursor['sourceNamespace'] === 'string' &&
          typeof cursor['packageKey'] === 'string'
        ) {
          afterNamespace = cursor['sourceNamespace'];
          afterPackageKey = cursor['packageKey'];
        } else if (cursor['version'] === 'v1' && typeof cursor['after'] === 'string') {
          const separator = cursor['after'].indexOf('\u0000');
          if (separator < 0 || separator !== cursor['after'].lastIndexOf('\u0000'))
            throw marketFail.cursor();
          afterNamespace = cursor['after'].slice(0, separator);
          afterPackageKey = cursor['after'].slice(separator + 1);
        } else {
          throw marketFail.cursor();
        }
        if (
          !afterNamespace ||
          !afterPackageKey ||
          afterNamespace.includes('\u0000') ||
          afterPackageKey.includes('\u0000')
        )
          throw marketFail.cursor();
      }
      const params: unknown[] = [actor.tenantId];
      let where = 'c.tenant_id = $1';
      if (cursor && cursor['version'] !== 'bundled-v1') {
        params.push(afterNamespace, afterPackageKey);
        where += ` AND (c.source_namespace, c.package_key) > ($${params.length - 1}::text, $${params.length}::text)`;
      }
      const result = await pool.query<QueryResultRow>(
        `SELECT c.display, c.source_namespace, c.package_key, r.release_json
         FROM plugin_market_catalog_entries c LEFT JOIN plugin_market_releases r
           ON r.tenant_id=c.tenant_id AND r.source_namespace=c.source_namespace
           AND r.package_key=c.package_key AND r.release_id=c.release_id
           AND r.release_digest=c.release_digest
         WHERE ${where} ORDER BY c.source_namespace, c.package_key LIMIT $${params.length + 1}`,
        [...params, dbPageSize + 1]
      );
      const rows = result.rows;
      const hasNext = rows.length > dbPageSize;
      const page = hasNext ? rows.slice(0, dbPageSize) : rows;
      const last = page.at(-1);
      const revisions = page.some((row) => standardMarketBinding(row['release_json']))
        ? standardRevisions
        : [];
      const installations =
        options.standard && revisions.length > 0
          ? await options.standard.listInstallations(standardMarketActor(actor))
          : [];
      const canInstall =
        (await authorize(actor, 'agent.manage')) && (await authorize(actor, 'plugin.manage'));
      return reply.send({
        items: [
          ...bundled,
          ...page.map((row) => {
            const revision = boundStandardRevision(
              row['release_json'],
              String(row['package_key']),
              revisions
            );
            return catalogDisplay(
              row['display'],
              revision,
              revision ? installedSibling(revision, installations, actor.userId) : null,
              canInstall
            );
          })
        ],
        ...(hasNext && last
          ? {
              nextCursor: PlainCursor.encode({
                version: 'v2',
                sourceNamespace: last['source_namespace'],
                packageKey: last['package_key']
              })
            }
          : {})
      });
    });

    scope.get('/api/v1/plugin-market/catalog/entry', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
      const query = allowedQuery(request, [
        'tenantId',
        'sourceNamespace',
        'packageKey',
        'packageId'
      ]);
      const namespace = requireString(
        query['sourceNamespace'],
        'Catalog entry identity is invalid.'
      );
      const packageKey = requireString(query['packageKey'], 'Catalog entry identity is invalid.');
      if (namespace.length > 128 || packageKey.length > 256) {
        throw marketFail.invalid('Catalog entry identity is invalid.');
      }
      if (options.cordis && namespace !== 'agent-plugins' && !query['packageId']) {
        const document = (await options.cordis(actor)).find(
          (item) =>
            item.product.sourceNamespace === namespace && item.product.packageKey === packageKey
        );
        return reply.send(
          document
            ? {
                found: true,
                document: cordisDisplayDocument(document),
                ...(onlinePluginConfigurationKey(document)
                  ? { onlineConfigurationKey: onlinePluginConfigurationKey(document) }
                  : {}),
                ...(document.documentationFiles || namespace === 'bundled'
                  ? {
                      documentationFiles:
                        document.documentationFiles ?? bundledPluginDocumentation(packageKey)
                    }
                  : {})
              }
            : { found: false }
        );
      }
      const packageId = query['packageId']?.trim() ?? '';
      if (packageId && (namespace !== 'agent-plugins' || packageId.length > 256)) {
        throw marketFail.invalid('Exact standard package identity is invalid.');
      }
      const standardRevisions = await readableStandardRevisions(
        options.standard,
        actor,
        await authorize(actor, 'plugin.read')
      );
      if (namespace === 'agent-plugins' && pool)
        await reconcileStandardMarketCatalog(pool, actor.tenantId, standardRevisions);
      if (namespace === 'agent-plugins') {
        const revision = standardRevisions.find(
          (item) => (!packageId || item.packageId === packageId) && item.packageKey === packageKey
        );
        if (!revision) return reply.send({ found: false });
        const installations = options.standard
          ? await options.standard.listInstallations(standardMarketActor(actor))
          : [];
        const canInstall =
          (await authorize(actor, 'agent.manage')) && (await authorize(actor, 'plugin.manage'));
        return reply.send({
          found: true,
          document: catalogDisplay(
            standardMarketRelease(revision).display,
            revision,
            installedSibling(revision, installations, actor.userId),
            canInstall
          )
        });
      }
      const bundled = (await options.bundled?.(actor))?.find(
        (item) =>
          item.product.sourceNamespace === namespace && item.product.packageKey === packageKey
      );
      if (bundled)
        return reply.send({
          found: true,
          document: bundled,
          documentationFiles: bundledPluginDocumentation(packageKey)
        });
      if (!pool) return reply.send({ found: false });
      const row = // Non-standard shared release intake requires its configured catalog store.
        (
          await pool.query<QueryResultRow>(
            `SELECT c.display, r.release_json FROM plugin_market_catalog_entries c
           LEFT JOIN plugin_market_releases r ON r.tenant_id=c.tenant_id
             AND r.source_namespace=c.source_namespace AND r.package_key=c.package_key
             AND r.release_id=c.release_id AND r.release_digest=c.release_digest
           WHERE c.tenant_id = $1 AND c.source_namespace = $2 AND c.package_key = $3`,
            [actor.tenantId, namespace, packageKey]
          )
        ).rows[0];
      if (!row) return reply.send({ found: false });
      const revision = boundStandardRevision(row['release_json'], packageKey, standardRevisions);
      const installations =
        revision && options.standard
          ? await options.standard.listInstallations(standardMarketActor(actor))
          : [];
      const canInstall =
        (await authorize(actor, 'agent.manage')) && (await authorize(actor, 'plugin.manage'));
      return reply.send({
        found: true,
        document: catalogDisplay(
          row['display'],
          revision,
          revision ? installedSibling(revision, installations, actor.userId) : null,
          canInstall
        )
      });
    });

    // -------------------------------------------------------------- community
    scope.get('/api/v1/plugin-market/community/search', async (request, reply) => {
      await requirePermission(request, 'workspace.access');
      allowedQuery(request, ['q', 'sourceId', 'cursor']);
      // No community hub adapter is composed in this profile: the legacy
      // nil-Community branch answers 200 with sourceStatus "unconfigured".
      return reply.send({ items: [], sourceStatus: 'unconfigured', sources: ['community'] });
    });

    scope.get('/api/v1/plugin-market/hub-intents', async (request, reply) => {
      await requirePermission(request, 'workspace.access');
      const query = allowedQuery(request, ['sourceId', 'releaseId', 'digest']);
      const sourceId = requireString(query['sourceId'], 'Hub intent is invalid.');
      const releaseId = requireString(query['releaseId'], 'Hub intent is invalid.');
      const digest = query['digest'] ?? '';
      if (!isDigest(digest)) throw marketFail.invalid('Hub intent is invalid.');
      return reply.send({
        sourceId,
        releaseId,
        expectedDigest: digest,
        sourceStatus: 'unconfigured'
      });
    });

    // -------------------------------------------------------------- contracts
    const contractDocuments = [
      {
        id: 'harness.model.v1',
        file: 'contracts/harness.model.v1.schema.json',
        kind: 'schema',
        schemaVersion: 'v1',
        title: 'Model harness contract',
        document: {
          type: 'object',
          properties: { contract: { const: 'harness.model.v1' } },
          required: ['contract']
        }
      },
      {
        id: 'harness.agent.v1',
        file: 'contracts/harness.agent.v1.schema.json',
        kind: 'schema',
        schemaVersion: 'v1',
        title: 'Agent harness contract',
        document: {
          type: 'object',
          properties: { contract: { const: 'harness.agent.v1' } },
          required: ['contract']
        }
      },
      {
        id: 'harness.tool.v1',
        file: 'contracts/harness.tool.v1.schema.json',
        kind: 'schema',
        schemaVersion: 'v1',
        title: 'Tool harness contract',
        document: {
          type: 'object',
          properties: { contract: { const: 'harness.tool.v1' } },
          required: ['contract']
        }
      },
      {
        id: 'harness.skill.v1',
        file: 'contracts/harness.skill.v1.schema.json',
        kind: 'schema',
        schemaVersion: 'v1',
        title: 'Skill harness contract',
        document: {
          type: 'object',
          properties: { contract: { const: 'harness.skill.v1' } },
          required: ['contract']
        }
      }
    ];

    scope.get('/api/v1/plugin-market/contracts', async (request, reply) => {
      await requirePermission(request, 'workspace.access');
      allowedQuery(request, []);
      return reply.send({
        schemaVersion: 'v1',
        documents: contractDocuments.map(({ document: _document, ...index }) => index)
      });
    });

    scope.get('/api/v1/plugin-market/contracts/detail', async (request, reply) => {
      await requirePermission(request, 'workspace.access');
      const query = allowedQuery(request, ['id']);
      const id = requireString(query['id'], 'Contract id is required.');
      const found = contractDocuments.find((doc) => doc.id === id || doc.file === id);
      if (!found) throw marketFail.notFound();
      return reply.send(found);
    });

    // ----------------------------------------------------------------- imports
    if (pool)
      scope.post('/api/v1/plugin-market/imports', async (request, reply) => {
        const actor = await requirePermission(request, 'tenant.manage');
        const key = idempotencyKey(request);
        const body = readJsonObjectBody(request);
        const sourceId = typeof body['sourceId'] === 'string' ? body['sourceId'] : '';
        if (sourceId !== '') {
          // Community intake needs the hub adapter; the legacy nil-port branch.
          throw marketFail.notConfigured();
        }
        const release = body['release'];
        if (release === null || typeof release !== 'object' || Array.isArray(release)) {
          throw marketFail.invalid('The release payload is invalid.');
        }
        const releaseRecord = release as Record<string, unknown>;
        if (
          typeof releaseRecord['schemaVersion'] !== 'string' ||
          releaseRecord['schemaVersion'] === ''
        ) {
          throw marketFail.invalid('The release schema version is unknown.');
        }
        const product = releaseRecord['product'];
        if (product === null || typeof product !== 'object') {
          throw marketFail.invalid('The release payload is invalid.');
        }
        const productRecord = product as Record<string, unknown>;
        const namespace =
          typeof body['sourceNamespace'] === 'string' && body['sourceNamespace'] !== ''
            ? body['sourceNamespace']
            : typeof productRecord['sourceNamespace'] === 'string' &&
                productRecord['sourceNamespace'] !== ''
              ? productRecord['sourceNamespace']
              : 'enterprise';
        const packageKey = requireString(
          productRecord['packageKey'],
          'The release payload is invalid.'
        );
        const releaseId =
          typeof body['releaseId'] === 'string' && body['releaseId'] !== ''
            ? body['releaseId']
            : typeof releaseRecord['releaseId'] === 'string' && releaseRecord['releaseId'] !== ''
              ? releaseRecord['releaseId']
              : newId('release');
        const releaseDigest = `sha256:${sha256Hex(JSON.stringify(releaseRecord))}`;
        const admit = body['admit'] === true;
        if (releaseRecord['standardPackage'] !== undefined) {
          if (!standardMarketBinding(releaseRecord))
            throw marketFail.invalid('The standard package binding is invalid.');
          if (
            admit &&
            !(await boundStandardPackage(options.standard, actor, releaseRecord, packageKey))
          )
            throw marketFail.invalid(
              'The standard package binding is not an eligible same-tenant revision.'
            );
        }
        const requestId = newId('import');
        const decision = admit ? 'approved' : 'submitted';
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const inserted = await client.query(
            `INSERT INTO plugin_market_imports
         (tenant_id, idempotency_key, request_id, release_digest, decision, requester, release_json)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
            [
              actor.tenantId,
              key,
              requestId,
              releaseDigest,
              decision,
              `user:${actor.userId}`,
              JSON.stringify(releaseRecord)
            ]
          );
          if (inserted.rowCount === 0) {
            const existing = (
              await client.query<QueryResultRow>(
                `SELECT request_id, release_digest, decision, requester FROM plugin_market_imports
               WHERE tenant_id=$1 AND idempotency_key=$2`,
                [actor.tenantId, key]
              )
            ).rows[0];
            if (
              !existing ||
              existing['release_digest'] !== releaseDigest ||
              existing['requester'] !== `user:${actor.userId}`
            )
              throw marketFail.conflict('The idempotency key was reused for a different request.');
            await client.query('COMMIT');
            return reply.send({
              requestId: existing['request_id'],
              releaseDigest: existing['release_digest'],
              decision: existing['decision']
            });
          }
          if (admit) {
            const savedRelease = await client.query(
              `INSERT INTO plugin_market_releases
           (tenant_id, source_namespace, package_key, release_id, release_digest, release_json, admitted_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (tenant_id, source_namespace, package_key, release_id) DO NOTHING`,
              [
                actor.tenantId,
                namespace,
                packageKey,
                releaseId,
                releaseDigest,
                JSON.stringify(releaseRecord),
                `user:${actor.userId}`
              ]
            );
            if (savedRelease.rowCount === 0) {
              const prior = (
                await client.query<QueryResultRow>(
                  `SELECT release_digest FROM plugin_market_releases
                 WHERE tenant_id=$1 AND source_namespace=$2 AND package_key=$3 AND release_id=$4`,
                  [actor.tenantId, namespace, packageKey, releaseId]
                )
              ).rows[0];
              if (prior?.['release_digest'] !== releaseDigest)
                throw marketFail.conflict('The release id belongs to a different digest.');
            }
            const display = projectDisplay(
              namespace,
              packageKey,
              releaseRecord,
              releaseId,
              releaseDigest
            );
            await client.query(
              `INSERT INTO plugin_market_catalog_entries
             (tenant_id, source_namespace, package_key, release_id, release_digest, version, display, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,now())
             ON CONFLICT (tenant_id, source_namespace, package_key) DO UPDATE SET
               release_id=EXCLUDED.release_id, release_digest=EXCLUDED.release_digest,
               version=EXCLUDED.version, display=EXCLUDED.display, updated_at=now()`,
              [
                actor.tenantId,
                namespace,
                packageKey,
                releaseId,
                releaseDigest,
                String(releaseRecord['version'] ?? '1'),
                JSON.stringify(display)
              ]
            );
          }
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
        return reply.send({ requestId, releaseDigest, decision });
      });

    // -------------------------------------------------------- install previews
    scope.post('/api/v1/plugin-market/install-previews', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const body = readJsonObjectBody(request);
      const namespace = requireString(body['sourceNamespace'], 'Install preview is invalid.');
      const packageKey = requireString(body['packageKey'], 'Install preview is invalid.');
      const releaseDigest = requireString(body['releaseDigest'], 'Install preview is invalid.');
      if (!isDigest(releaseDigest)) throw marketFail.invalid('Install preview is invalid.');
      const entry = await management.release(actor, namespace, packageKey);
      if (!entry) throw marketFail.notFound();
      if (entry['release_digest'] !== releaseDigest) {
        throw new MarketError(
          422,
          'plugin_selection_rejected',
          'The release digest does not match the catalog entry.'
        );
      }
      const revision = await boundStandardPackage(
        options.standard,
        actor,
        entry['release_json'],
        packageKey
      );
      const canInstall = await authorize(actor, 'plugin.manage');
      const installations =
        revision && options.standard
          ? await options.standard.listInstallations(standardMarketActor(actor))
          : [];
      const blockers = installBlockers(
        revision,
        revision ? installedSibling(revision, installations, actor.userId) : null,
        canInstall
      );
      const plan = {
        releaseDigest,
        entry: { sourceNamespace: namespace, packageKey },
        ...(revision
          ? { standardPackage: { packageId: revision.packageId, digest: revision.digest } }
          : {})
      };
      const planDigest = digestOf(plan);
      const planRef = newId('plan');
      const lock = {
        kind: 'plugin',
        sourceNamespace: namespace,
        key: packageKey,
        revision: releaseDigest,
        ...(revision
          ? { standardPackageId: revision.packageId, standardPackageDigest: revision.digest }
          : {})
      };
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      await management.savePlan(actor.tenantId, {
        plan_ref: planRef,
        plan_digest: planDigest,
        release_digest: releaseDigest,
        source_namespace: namespace,
        package_key: packageKey,
        expires_at: expiresAt,
        dependency_locks: [lock]
      });
      return reply.send({
        planRef,
        planDigest,
        releaseDigest,
        expiresAt,
        blockers,
        lockDigest: digestOf([lock]),
        dependencyLocks: [{ ...lock, installOrder: 1 }]
      });
    });
  });
}
