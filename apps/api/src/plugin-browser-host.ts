import type { Plugin } from '@keeco/cordis';
import type {
  BundleHost,
  StandardActor,
  StandardPluginService,
  StandardResourceContext
} from '@keeco/plugin-platform';
import type { SqliteDatabase } from '@keeco/storage';
import type { Page } from 'playwright';
import { z } from 'zod';
import type { PluginEngineCall } from './plugin-engine-host.js';
import { nativeInvocation } from './cordis-native-services.js';

type BorrowBrowser = <T>(
  call: PluginEngineCall,
  task: (page: unknown, assertCurrent: () => Promise<void>) => Promise<T>
) => Promise<T>;

const readCatalog = z.object({
  tools: z
    .array(
      z.object({
        name: z.string().min(1),
        request: z.strictObject({
          method: z.literal('GET'),
          path: z
            .string()
            .max(2048)
            .regex(
              /^\/(?:[A-Za-z0-9_~-][A-Za-z0-9._~-]*|\{[A-Za-z_]\w*\})(?:\/(?:[A-Za-z0-9_~-][A-Za-z0-9._~-]*|\{[A-Za-z_]\w*\}))*\/?$/
            )
        })
      })
    )
    .min(1)
    .max(256)
});
const readArguments = z.strictObject({
  resourceId: z.string().min(1),
  input: z.record(z.string(), z.union([z.string().min(1).max(2048), z.number()]))
});

function bindPath(template: string, values: z.infer<typeof readArguments>['input']) {
  const used = new Set<string>();
  const path = template.replace(/\{(\w+)\}/g, (_, key: string) => {
    if (!Object.hasOwn(values, key)) throw Error('plugin_browser_parameter_missing');
    used.add(key);
    const value = String(values[key]);
    if (value.split(/[\\/]/).some((part) => part === '.' || part === '..'))
      throw Error('plugin_browser_parameter_invalid');
    return encodeURIComponent(value);
  });
  if (Object.keys(values).some((key) => !used.has(key)))
    throw Error('plugin_browser_parameter_unknown');
  return path;
}

/** A desktop host port. The approved Bundle declares its routes, and the admitted Run chooses the operation and tab. */
export class PluginBrowserHost {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly service: () => StandardPluginService,
    private readonly borrow: BorrowBrowser
  ) {}

  async initialize() {
    await this.db.migrate('plugin-browser-origins', 1, [
      {
        sql: `CREATE TABLE plugin_browser_origins (
      tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, installation_id TEXT NOT NULL,
      digest TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY(tenant_id,user_id,installation_id,digest))`
      }
    ]);
  }

  private async boundOrigin(key: string[]) {
    const result = await this.db.query(
      'SELECT origin FROM plugin_browser_origins WHERE tenant_id=? AND user_id=? AND installation_id=? AND digest=?',
      key
    );
    return result.rows[0]?.origin;
  }

  /** A local installation may restrict all its reads to the website chosen at install time. */
  async bindOrigin(actor: StandardActor, installationId: string, digest: string, origin: string) {
    const url = new URL(origin);
    if (!['https:', 'http:'].includes(url.protocol) || url.origin !== origin)
      throw Error('plugin_browser_origin_invalid');
    const key = [actor.tenantId, actor.subjectId, installationId, digest];
    await this.db.query(
      'INSERT INTO plugin_browser_origins VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING',
      [...key, origin]
    );
    if ((await this.boundOrigin(key)) !== origin) throw Error('plugin_browser_origin_changed');
  }

  /** Host services consume only the operation and arguments sealed for this installation. */
  async withAdmittedPage<T>(
    context: StandardResourceContext,
    publicationId: string,
    readOnly: (operation: string) => boolean,
    work: (call: PluginEngineCall, page: Page, check: () => Promise<void>) => Promise<T>
  ): Promise<T> {
    const scope = nativeInvocation.getStore();
    const pin = scope?.invocation.tool;
    const operation = scope?.operation;
    if (
      !scope ||
      !operation ||
      !pin?.plugin ||
      scope.installationId !== context.installationId ||
      scope.publicationId !== publicationId ||
      pin.plugin.packageDigest !== context.revisionDigest ||
      !pin.operations.includes(operation.name) ||
      scope.invocation.principal.subjectId !== context.actor.subjectId ||
      scope.invocation.principal.tenantId !== context.actor.tenantId
    )
      throw Error('plugin_browser_admission_required');
    const signal = AbortSignal.any([scope.signal, AbortSignal.timeout(90000)]);
    const assertCurrent = async () => {
      signal.throwIfAborted();
      const service = this.service();
      const current = await service.authorizeComponent(
        context.actor,
        context.installationId,
        context.component.id,
        pin.plugin!.installationControlVersion,
        context.revisionDigest
      );
      if (
        current.acquisitionKey !== context.acquisitionKey ||
        !(await service.codeApproved(current))
      )
        throw Error('plugin_browser_authorization_changed');
    };
    await assertCurrent();
    const origin = await this.boundOrigin([
      context.actor.tenantId,
      context.actor.subjectId,
      context.installationId,
      context.revisionDigest
    ]);
    const call: PluginEngineCall = {
      executableId: context.component.name,
      installationId: context.installationId,
      invocation: scope.invocation,
      toolName: operation.name,
      arguments: z.record(z.string(), z.unknown()).parse(JSON.parse(operation.argumentsJson)),
      signal,
      assertCurrent,
      readOnlyBrowser: readOnly(operation.name)
    };
    return this.borrow(call, async (borrowed, check) => {
      const page = borrowed as Page;
      const target = new URL(page.url());
      if (!['https:', 'http:'].includes(target.protocol) || (origin && origin !== target.origin))
        throw Error('plugin_browser_origin_changed');
      await check();
      const value = await work(call, page, check);
      await check();
      if (new URL(page.url()).origin !== target.origin)
        throw Error('plugin_browser_origin_changed');
      return value;
    });
  }

  services(
    context: StandardResourceContext,
    request: Parameters<BundleHost['mount']>[0],
    bytes?: Uint8Array
  ): Plugin[] {
    if (!bytes) return [];
    const { tools } = readCatalog.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    );
    const routes = new Map(tools.map((tool) => [tool.name, tool.request.path]));
    if (routes.size !== tools.length) throw Error('plugin_browser_duplicate_operation');
    const read = () =>
      this.withAdmittedPage(
        context,
        request.publicationId,
        () => true,
        async (call, page) => {
          const template = routes.get(call.toolName);
          if (!template) throw Error('plugin_browser_operation_undeclared');
          const args = readArguments.parse(call.arguments);
          const path = bindPath(template, args.input);
          const target = new URL(page.url());
          const value = await page.evaluate(
            async (request) => {
              if (location.origin !== request.origin) throw Error('plugin_browser_origin_changed');
              const response = await fetch(new URL(request.path, request.origin), {
                method: 'GET',
                credentials: 'same-origin',
                mode: 'same-origin',
                redirect: 'error',
                headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
                signal: AbortSignal.timeout(30000)
              });
              if (!response.ok) throw Error('plugin_browser_http_' + response.status);
              const stream = response.body?.getReader();
              if (!stream) return { data: null };
              const decoder = new TextDecoder();
              let size = 0,
                json = '';
              for (;;) {
                const chunk = await stream.read();
                if (chunk.done) break;
                size += chunk.value.byteLength;
                if (size > 4 * 1024 * 1024) {
                  await stream.cancel();
                  throw Error('plugin_browser_response_limit');
                }
                json += decoder.decode(chunk.value, { stream: true });
              }
              json += decoder.decode();
              try {
                return { data: json.length ? JSON.parse(json) : null };
              } catch {
                const type = response.headers.get('content-type') ?? '';
                if (!type || type.startsWith('text/') || type.includes('xml'))
                  return { data: json };
                throw Error('plugin_browser_invalid_response');
              }
            },
            { origin: target.origin, path }
          );
          return value;
        }
      );
    return [
      {
        name: 'session-browser-reads',
        provide: ['sessionBrowser'],
        apply(ctx) {
          ctx.provide('sessionBrowser', { read });
        }
      }
    ];
  }
}
