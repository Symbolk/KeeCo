import { Service, type Context, type Plugin } from '@keeco/cordis';
import { DocumentError, type DocumentActor } from '@keeco/document';
import { createHash } from 'node:crypto';
import '@keeco/document';
import {
  OfficeService,
  type OfficeInvocationContext,
  type OfficeServiceOptions
} from './service.js';
import { ComputeHost, type ComputeHostOptions } from './worker-host.js';
import { FORMATS, type OfficeFormat } from './formats.js';
import { attachmentTextFromInspection, type AttachmentTextExtraction } from './attachment-text.js';

export interface OfficePluginOptions extends Omit<OfficeServiceOptions, 'compute'> {
  computeOptions?: ComputeHostOptions;
}

declare module '@keeco/cordis' {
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

  constructor(
    ctx: Context,
    private readonly options: OfficePluginOptions
  ) {
    super(ctx, 'office');
    if (!options.store || !options.attachments || !options.installationAuthorizer)
      throw new Error('Office Cordis plugin requires Document, attachments and authorization');
    this.compute = new ComputeHost(options.computeOptions);
    this.service = new OfficeService({
      store: options.store,
      attachments: options.attachments,
      installationAuthorizer: options.installationAuthorizer,
      ...(options.onHumanVersionCommitted
        ? { onHumanVersionCommitted: options.onHumanVersionCommitted }
        : {}),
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

  /** Trusted read-only parser entry, with owner-scoped bytes and the same bounded compute host. */
  extractAttachmentText(
    actor: DocumentActor,
    attachmentId: string
  ): Promise<AttachmentTextExtraction> {
    return this.enter(async () => {
      const attachment = await this.options.attachments.read(actor, attachmentId);
      const contentDigest = `sha256:${createHash('sha256').update(attachment.content).digest('hex')}`;
      const cacheId = `parsed_${createHash('sha256')
        .update(
          JSON.stringify([
            actor.tenantId,
            actor.userId,
            attachmentId,
            contentDigest,
            'office-inspect-v1'
          ])
        )
        .digest('hex')}`;
      try {
        const cached = await this.options.attachments.read(actor, cacheId);
        const parsed: unknown = JSON.parse(new TextDecoder().decode(cached.content));
        if (
          parsed &&
          typeof parsed === 'object' &&
          'text' in parsed &&
          typeof parsed.text === 'string' &&
          'truncated' in parsed &&
          typeof parsed.truncated === 'boolean' &&
          'parserVersion' in parsed &&
          parsed.parserVersion === 'office-inspect-v1' &&
          'contentDigest' in parsed &&
          parsed.contentDigest === contentDigest &&
          'parseDigest' in parsed &&
          parsed.parseDigest === `sha256:${createHash('sha256').update(parsed.text).digest('hex')}`
        )
          return parsed as AttachmentTextExtraction;
        throw new Error('附件解析缓存与来源不一致。');
      } catch (error) {
        if (!(error instanceof DocumentError) || error.code !== 'document_not_found') throw error;
      }
      const extension = attachment.name.split('.').at(-1)?.toLowerCase();
      const format =
        extension && Object.hasOwn(FORMATS, extension) ? (extension as OfficeFormat) : null;
      if (!format || !['pdf', 'docx', 'xlsx', 'pptx'].includes(format))
        throw new Error('该附件格式暂不支持文本提取。');
      const result = await this.compute.run<{ metadata: unknown }>({
        operation: 'inspect',
        format,
        content: attachment.content
      });
      const parsed = attachmentTextFromInspection(format, result.metadata);
      const extracted: AttachmentTextExtraction = {
        ...parsed,
        parserVersion: 'office-inspect-v1',
        contentDigest,
        parseDigest: `sha256:${createHash('sha256').update(parsed.text).digest('hex')}`
      };
      await this.options.attachments.publish(
        actor,
        cacheId,
        `${attachment.name}.parsed.json`,
        new TextEncoder().encode(JSON.stringify(extracted))
      );
      return extracted;
    });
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
