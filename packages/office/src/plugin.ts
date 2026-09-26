import { Service, type Context, type Plugin } from 'cordis';
import type { DocumentActor } from '@keeco/document';
import '@keeco/document';
import {
  OfficeService,
  type OfficeInvocationContext,
  type OfficeServiceOptions
} from './service.js';
import { ComputeHost, type ComputeHostOptions } from './worker-host.js';

export interface OfficePluginOptions extends Omit<OfficeServiceOptions, 'compute'> {
  computeOptions?: ComputeHostOptions;
}

declare module 'cordis' {
  interface Context {
    office: OfficeHost;
  }
}

/**
 * Trusted Cordis owner for the Office product service. Document and attachment
 * authorities are borrowed; the bounded compute host and admitted calls belong
 * to this plugin scope. Tenant installations never mount executable code here.
 */
export class OfficeHost extends Service {
  private readonly compute: ComputeHost;
  private readonly service: OfficeService;
  private readonly inFlight = new Set<Promise<unknown>>();
  private closing = false;
  private closePromise: Promise<void> | null = null;
  released = false;

  constructor(ctx: Context, options: OfficePluginOptions) {
    super(ctx, 'office');
    if (!options.store || !options.attachments || !options.installationAuthorizer)
      throw new Error('Office Cordis plugin requires Document, attachments and authorization');
    this.compute = new ComputeHost(options.computeOptions);
    this.service = new OfficeService({
      store: options.store,
      attachments: options.attachments,
      installationAuthorizer: options.installationAuthorizer,
      ...(options.now ? { now: options.now } : {}),
      compute: (job, signal) =>
        this.compute.run<{ document: Uint8Array; metadata: unknown }>(job, signal)
    });
  }

  private enter<T>(work: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('Office Cordis plugin is closed'));
    const operation = Promise.resolve().then(work);
    this.inFlight.add(operation);
    void operation.finally(() => this.inFlight.delete(operation)).catch(() => {});
    return operation;
  }

  invokeWithContext(
    context: OfficeInvocationContext,
    operation: string,
    body: string,
    key: string
  ) {
    return this.enter(() => this.service.invokeWithContext(context, operation, body, key));
  }

  invoke(actor: DocumentActor, operation: string, body: string, key: string) {
    return this.enter(() => this.service.invoke(actor, operation, body, key));
  }

  close(): Promise<void> {
    this.closing = true;
    this.closePromise ??= (async () => {
      // Already admitted calls may still need to enter the compute host after
      // authorization or a Document transaction. Keep it alive until they end.
      await Promise.allSettled([...this.inFlight]);
      await this.compute.dispose();
      this.released = true;
    })();
    return this.closePromise;
  }
}

export function createOfficePlugin(options: OfficePluginOptions): Plugin.Object {
  return {
    name: 'keeco-office',
    apply(ctx) {
      const host = new OfficeHost(ctx, options);
      ctx.effect(() => () => host.close(), 'keeco-office-service');
    }
  };
}

/** Use the Document service from this composition, so loss of it deactivates Office. */
export function createDocumentOfficePlugin(
  options: Omit<OfficePluginOptions, 'store'>
): Plugin.Object {
  return {
    name: 'keeco-office',
    inject: ['document'],
    apply(ctx) {
      const host = new OfficeHost(ctx, { ...options, store: ctx.document.store });
      ctx.effect(() => () => host.close(), 'keeco-office-service');
    }
  };
}
