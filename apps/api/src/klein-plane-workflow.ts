import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage';
import { readHostBundle, type HostBundle } from './builtin-bundles.js';
import type { PluginEngineCall } from './plugin-engine-host.js';
import type { Page } from 'playwright';
import { z } from 'zod';

type Asset = { path: string; bytes: Uint8Array };
const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const catalogSchema = 'keeco.plane-handoff/1';
const templates = {
  'index.mjs': 'plane-plugin.mjs',
  'skills/use-compiled-plugin/SKILL.md': 'PLANE-SKILL.md',
  'runtime/mcp.mjs': 'plane-transport.mjs',
  'runtime/plane-driver.mjs': 'plane-driver.mjs'
};
export function planeWorkflowTrust(producer: HostBundle) {
  const files = new Map(producer.supply.files.map((f) => [f.path, f.content]));
  const lock = JSON.parse(Buffer.from(files.get('compiler/upstream.lock.json')!).toString());
  const spec = lock.planeWorkflow;
  const hashes = new Map<string, string>();
  for (const [file, hash] of Object.entries(spec.runtimeFiles))
    hashes.set('runtime/' + file, String(hash));
  for (const [file, name] of Object.entries(templates))
    hashes.set(file, sha(files.get('compiler/engine/' + name)!));
  return { spec, commit: lock.runtime.commit, hashes };
}
export function checkPlaneBundle(
  files: readonly Asset[],
  trust: ReturnType<typeof planeWorkflowTrust>
) {
  const catalog = {
    schema: catalogSchema,
    siteVersion: trust.spec.siteVersion,
    operation: 'plane_workflow'
  };
  const byPath = new Map(files.map((f) => [f.path, f.bytes]));
  if (
    !isDeepStrictEqual(
      JSON.parse(Buffer.from(byPath.get('contracts/catalog.json')!).toString()),
      catalog
    )
  )
    throw Error('klein_plane_catalog_changed');
  const provenance = JSON.parse(Buffer.from(byPath.get('provenance.json')!).toString());
  if (
    provenance.schema !== catalogSchema ||
    provenance.runtimeCommit !== trust.commit ||
    !isDeepStrictEqual(provenance.sourceHashes, trust.spec.sourceFiles) ||
    !isDeepStrictEqual(provenance.exports, ['plane_workflow'])
  )
    throw Error('klein_plane_provenance_changed');
  const allowed = new Set([
    ...trust.hashes.keys(),
    'package.json',
    'cordis.patch.yml',
    'contracts/catalog.json',
    'provenance.json'
  ]);
  if (allowed.size !== files.length || files.some((f) => !allowed.has(f.path)))
    throw Error('klein_plane_assets_changed');
  for (const [file, expected] of trust.hashes) {
    const bytes = byPath.get(file);
    if (!bytes || sha(bytes) !== expected) throw Error('klein_plane_asset_changed');
  }
  return catalog;
}

const fields = z.strictObject({
  name: z.string().min(1).max(255).optional(),
  identifier: z
    .string()
    .regex(/^[A-Z0-9]{1,10}$/)
    .optional(),
  description: z.string().max(2000).optional(),
  start_date: z.iso.date().optional(),
  end_date: z.iso.date().optional()
});
const request = z.strictObject({
  stage: z.enum(['project', 'issue', 'cycle', 'resume']),
  query: z.string().trim().min(1).max(10000).optional(),
  fields: fields.optional(),
  manual: z.boolean().optional(),
  resourceId: z.string().optional()
});
type Snapshot = {
  status: string;
  next?: string;
  steps: { id: string; label: string; status: string }[];
  records: Record<string, { id: string; name: string }>;
  gaps?: { question: string }[];
};
type Driver = {
  dispose(): Promise<void>;
  advance(
    args: z.infer<typeof request> & { callId: string },
    check: () => Promise<void>
  ): Promise<Snapshot>;
};
type Start = (
  page: Page,
  directory: string,
  query: string,
  check: () => Promise<void>
) => Promise<Driver>;

export class PlaneWorkflowHost {
  private readonly sessions = new Map<string, { driver: Driver; page: Page }>();
  private readonly pending = new Map<
    string,
    {
      tenantId: string;
      subjectId: string;
      resourceId: string;
      sessionId: string;
      installationId: string;
      controlVersion: number;
      fence: number;
    }
  >();
  handback(tenantId: string, subjectId: string, resourceId: string, fence: number) {
    for (const row of this.pending.values())
      if (
        row.tenantId === tenantId &&
        row.subjectId === subjectId &&
        row.resourceId === resourceId &&
        fence > row.fence
      )
        return {
          sessionId: row.sessionId,
          installationId: row.installationId,
          controlVersion: row.controlVersion
        };
  }
  private readonly busy = new Set<string>();
  constructor(
    private readonly db: SqliteDatabase,
    private readonly directory: string
  ) {}
  async initialize() {
    await this.db.migrate('klein-plane-workflows', 1, [
      {
        sql: 'CREATE TABLE klein_plane_workflows (scope TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, query_digest TEXT NOT NULL, status TEXT NOT NULL, snapshot TEXT, waiting_fence INTEGER)'
      }
    ]);
  }
  async mount(files: readonly Asset[]) {
    const trust = planeWorkflowTrust(await readHostBundle('klein'));
    checkPlaneBundle(files, trust);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const path = await mkdtemp(join(this.directory, 'assets-'));
    const owned = new Set<string>();
    try {
      for (const f of files.filter((f) => f.path.startsWith('runtime/'))) {
        const target = join(path, f.path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, f.bytes, { flag: 'wx', mode: 0o600 });
      }
      // Resolve the host's reviewed Ajv dependency, including in packaged desktop deployments.
      await mkdir(join(path, 'node_modules/ajv'), { recursive: true });
      await writeFile(
        join(path, 'node_modules/ajv/index.js'),
        'module.exports = require(' +
          JSON.stringify(createRequire(import.meta.url).resolve('ajv')) +
          ')'
      );
      const start: Start = (
        await import(pathToFileURL(join(path, 'runtime/plane-driver.mjs')).href)
      ).openPlaneWorkflow;
      return {
        run: async (call: PluginEngineCall, page: Page, check: () => Promise<void>) => {
          const args = request.parse(call.arguments),
            bind = call.browserBinding,
            session = call.invocation.sessionId;
          if (!bind || !session) throw Error('plane_workflow_binding_required');
          const scope = sha(
            JSON.stringify([
              call.invocation.principal.tenantId,
              call.invocation.principal.subjectId,
              call.installationId,
              call.invocation.tool?.plugin?.packageDigest,
              session,
              bind.resourceId
            ])
          );
          if (this.busy.has(scope)) throw Error('plane_workflow_busy');
          this.busy.add(scope);
          try {
            const row = (
              await this.db.query('SELECT * FROM klein_plane_workflows WHERE scope=?', [scope])
            ).rows[0];
            const current = this.sessions.get(scope);
            const queryDigest = args.query ? sha(args.query) : null;
            if (
              row?.status === 'completed' &&
              (args.stage !== 'project' || queryDigest === row.query_digest)
            )
              return JSON.parse(String(row.snapshot));
            if (row && row.status !== 'completed' && !current)
              return {
                status: 'needs_review',
                message: '工作流已中断。请在原网页核对已保存记录。',
                previous: row.snapshot ? JSON.parse(String(row.snapshot)) : null
              };
            let active = current;
            if (!active) {
              if (args.stage !== 'project' || !args.query)
                throw Error('请从 project 阶段开始，并提供用户的原始要求。');
              const workflowId = newEntityId();
              await this.db.query(
                "INSERT INTO klein_plane_workflows(scope,workflow_id,query_digest,status) VALUES(?,?,?,?) ON CONFLICT(scope) DO UPDATE SET workflow_id=excluded.workflow_id,query_digest=excluded.query_digest,status=excluded.status,snapshot=NULL,waiting_fence=NULL WHERE klein_plane_workflows.status='completed'",
                [scope, workflowId, queryDigest, 'running']
              );
              const claimed = (
                await this.db.query('SELECT workflow_id FROM klein_plane_workflows WHERE scope=?', [
                  scope
                ])
              ).rows[0];
              if (claimed?.workflow_id !== workflowId) throw Error('plane_workflow_busy');
              try {
                active = {
                  driver: await start(page, join(this.directory, workflowId), args.query, check),
                  page
                };
              } catch (error) {
                // No workflow command can submit a form before start returns.
                await this.db.query(
                  'DELETE FROM klein_plane_workflows WHERE scope=? AND workflow_id=?',
                  [scope, workflowId]
                );
                throw error;
              }
              this.sessions.set(scope, active);
              owned.add(scope);
            }
            if (active.page !== page) throw Error('plane_workflow_page_changed');
            if (
              row?.status === 'waiting_user' &&
              (args.stage !== 'resume' || bind.fence <= Number(row.waiting_fence))
            )
              return JSON.parse(String(row.snapshot));
            const state = await active.driver.advance(
              { ...args, callId: call.invocation.callId },
              check
            );
            const result = { ...state, resourceId: bind.resourceId };
            await this.db.query(
              'UPDATE klein_plane_workflows SET status=?,snapshot=?,waiting_fence=? WHERE scope=?',
              [
                state.status,
                JSON.stringify(result),
                state.status === 'waiting_user' ? bind.fence : null,
                scope
              ]
            );
            if (state.status === 'waiting_user' && call.invocation.tool?.plugin)
              this.pending.set(scope, {
                tenantId: call.invocation.principal.tenantId,
                subjectId: call.invocation.principal.subjectId,
                sessionId: session,
                installationId: call.installationId,
                controlVersion: call.invocation.tool.plugin.installationControlVersion,
                resourceId: bind.resourceId,
                fence: bind.fence
              });
            else this.pending.delete(scope);
            if (state.status === 'completed') {
              await active.driver.dispose();
              this.sessions.delete(scope);
              this.pending.delete(scope);
              owned.delete(scope);
            }
            return result;
          } catch (error) {
            const active = this.sessions.get(scope);
            if (active) {
              await active.driver.dispose();
              this.sessions.delete(scope);
              this.pending.delete(scope);
              owned.delete(scope);
            }
            throw error;
          } finally {
            this.busy.delete(scope);
          }
        },
        dispose: async () => {
          for (const key of owned) {
            await this.sessions.get(key)?.driver.dispose();
            this.sessions.delete(key);
            this.pending.delete(key);
          }
          await rm(path, { recursive: true, force: true });
        }
      };
    } catch (error) {
      await rm(path, { recursive: true, force: true });
      throw error;
    }
  }
}
