/**
 * Office Cordis ownership — moved from `@keeco/office`'s plugin entry into the
 * office builtin module. The format engines, the `OfficeService` and the
 * bounded `ComputeHost` stay in `@keeco/office`; the module owns the Cordis
 * service registration (`ctx.office`), the `session.office` session surface
 * and the release path, exactly as the memory/websearch modules do with their
 * engines.
 */

import { Service, type Context, type Plugin } from '@keeco/cordis';
import { DocumentError, type DocumentActor } from '@keeco/document';
import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { OfficeExtractionCache } from './extraction-cache.js';
import '@keeco/document';
import {
  ComputeHost,
  FORMATS,
  OfficeService,
  attachmentTextFromInspection,
  understandingFromInspection,
  type AttachmentTextExtraction,
  type AttachmentUnderstanding,
  type ComputeHostOptions,
  type OfficeFormat,
  type OfficeInvocationContext,
  type OfficeServiceOptions
} from '@keeco/office';

export interface OfficePluginOptions extends Omit<OfficeServiceOptions, 'compute'> {
  computeOptions?: ComputeHostOptions;
}

const TEXT_PARSER_VERSION = 'office-inspect-v2';
function extractionFormat(name: string): OfficeFormat {
  const extension = name.split('.').at(-1)?.toLowerCase();
  if (
    !extension ||
    !Object.hasOwn(FORMATS, extension) ||
    !['pdf', 'docx', 'xlsx', 'pptx'].includes(extension)
  )
    throw new Error('该文件格式暂不支持文本提取。');
  return extension as OfficeFormat;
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
  private readonly extractionMemo = new OfficeExtractionCache();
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
  renderAttachmentPages(
    actor: DocumentActor,
    attachmentId: string,
    range: { fromPage?: number; count?: number } = {},
    signal?: AbortSignal
  ) {
    return this.enter(async () => {
      const attachment = await this.options.attachments.read(actor, attachmentId);
      const contentDigest = `sha256:${createHash('sha256').update(attachment.content).digest('hex')}`;
      const result = await this.compute.run<{
        metadata: {
          pages: Array<{ page: number; width: number; height: number; png: string }>;
          pageCount: number;
          nextPage: number | null;
          coverage: string;
        };
      }>(
        {
          operation: 'render-pages',
          format: 'pdf',
          content: attachment.content,
          target: JSON.stringify(range)
        },
        signal
      );
      const pages = [];
      for (const image of result.metadata.pages) {
        signal?.throwIfAborted();
        // Check source access again before publishing derived material.
        await this.options.attachments.read(actor, attachmentId);
        const bytes = Buffer.from(image.png, 'base64');
        const name = `${attachment.name}.page-${image.page}.png`;
        const published = await this.options.attachments.publish(actor, newEntityId(), name, bytes);
        pages.push({
          page: image.page,
          width: image.width,
          height: image.height,
          attachmentId: published.id,
          name,
          byteSize: bytes.length,
          mimeType: 'image/png',
          digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
        });
      }
      return {
        attachmentId,
        contentDigest,
        pageCount: result.metadata.pageCount,
        nextPage: result.metadata.nextPage,
        coverage: result.metadata.coverage,
        pages
      };
    });
  }

  /** Trusted read-only parser entry, with owner-scoped bytes and the same bounded compute host. */
  understandAttachment(
    actor: DocumentActor,
    attachmentId: string,
    target?: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<AttachmentUnderstanding> {
    return this.enter(async () => {
      const attachment = await this.options.attachments.read(actor, attachmentId);
      const extension = attachment.name.split('.').at(-1)?.toLowerCase();
      if (!extension || !['pdf', 'docx', 'xlsx', 'pptx'].includes(extension))
        throw new Error('Unsupported attachment format');
      const format = extension as OfficeFormat;
      if (target && format !== 'pdf' && format !== 'xlsx')
        throw new Error(
          'Attachment range reads are supported for PDF pages and spreadsheet ranges'
        );
      const result = await this.compute.run<{ metadata: unknown }>(
        {
          operation: 'inspect',
          format,
          content: attachment.content,
          ...(target && format === 'pdf' ? { pdfTarget: JSON.stringify(target) } : {}),
          ...(target && format === 'xlsx' ? { sheetTarget: JSON.stringify(target) } : {})
        },
        signal
      );
      return understandingFromInspection({
        attachmentId,
        name: attachment.name,
        format,
        contentDigest: `sha256:${createHash('sha256').update(attachment.content).digest('hex')}`,
        metadata: result.metadata,
        ...(target ? { target } : {})
      });
    });
  }

  /** Trusted read-only parser entry, with owner-scoped bytes and the same bounded compute host. */
  extractAttachmentText(
    actor: DocumentActor,
    attachmentId: string
  ): Promise<AttachmentTextExtraction> {
    return this.enter(async () => {
      const attachment = await this.options.attachments.read(actor, attachmentId);
      const contentDigest = `sha256:${createHash('sha256').update(attachment.content).digest('hex')}`;
      const format = extractionFormat(attachment.name);
      const memo = this.extractionMemo.get(format, contentDigest, TEXT_PARSER_VERSION);
      if (memo) return memo;
      const cacheId = `parsed_${createHash('sha256')
        .update(
          JSON.stringify([
            actor.tenantId,
            actor.userId,
            attachmentId,
            contentDigest,
            TEXT_PARSER_VERSION
          ])
        )
        .digest('hex')}`;
      // Historical hash aliases are read-only compatibility records. New results
      // stay in this bounded memo; derived artifacts use backend-assigned UUID v7.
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
          parsed.parserVersion === TEXT_PARSER_VERSION &&
          (!/\.xlsx$/i.test(attachment.name) || 'sheets' in parsed) &&
          'contentDigest' in parsed &&
          parsed.contentDigest === contentDigest &&
          'parseDigest' in parsed &&
          parsed.parseDigest === `sha256:${createHash('sha256').update(parsed.text).digest('hex')}`
        ) {
          // Legacy artifacts remain owner-scoped; only actual parser output may
          // populate the shared content cache, never a stored compatibility record.
          return parsed as AttachmentTextExtraction;
        }
        if (/\.xlsx$/i.test(attachment.name))
          return this.parseFileText(attachment.name, attachment.content);
        throw new Error('附件解析缓存与来源不一致。');
      } catch (error) {
        if (!(error instanceof DocumentError) || error.code !== 'document_not_found') throw error;
      }
      return this.parseFileText(attachment.name, attachment.content);
    });
  }

  /** Trusted resource owners supply authorized bytes; this never opens filesystem paths. */
  extractFileText(name: string, content: Uint8Array, signal?: AbortSignal) {
    return this.enter(() => this.parseFileText(name, content, signal));
  }

  private async parseFileText(
    name: string,
    content: Uint8Array,
    signal?: AbortSignal
  ): Promise<AttachmentTextExtraction> {
    signal?.throwIfAborted();
    const format = extractionFormat(name);
    const contentDigest = `sha256:${createHash('sha256').update(content).digest('hex')}`;
    const memo = this.extractionMemo.get(format, contentDigest, TEXT_PARSER_VERSION);
    if (memo) return memo;
    // Pin the bytes used to derive the cache key before yielding to the worker.
    const snapshot = Uint8Array.from(content);
    const result = await this.compute.run<{ metadata: unknown }>(
      {
        operation: 'inspect',
        format,
        content: snapshot
      },
      signal
    );
    const parsed = attachmentTextFromInspection(format, result.metadata);
    signal?.throwIfAborted();
    const extracted: AttachmentTextExtraction = {
      ...parsed,
      parserVersion: TEXT_PARSER_VERSION,
      contentDigest,
      parseDigest: `sha256:${createHash('sha256').update(parsed.text).digest('hex')}`
    };
    this.extractionMemo.remember(format, extracted);
    return extracted;
  }

  close(): Promise<void> {
    this.closing = true;
    this.closePromise ??= (async () => {
      // Already admitted calls may still need to enter the compute host after
      // authorization or a Document transaction. Keep it alive until they end.
      await Promise.allSettled([...this.inFlight]);
      await this.compute.dispose();
      this.extractionMemo.clear();
      this.released = true;
    })();
    return this.closePromise;
  }
}

export function createOfficePlugin(options: OfficePluginOptions): Plugin.Object {
  return {
    name: 'keeco-office',
    session: {
      capabilities: ['session.office'],
      plugin: {
        name: 'office-session',
        inject: ['sessionCapabilities'],
        apply(ctx) {
          const host = ctx.get('sessionCapabilities') as {
            register(
              context: import('@keeco/cordis').Context,
              capabilities: readonly string[]
            ): void;
          };
          host.register(ctx, ['session.office']);
        }
      }
    },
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
    session: {
      capabilities: ['session.office'],
      plugin: {
        name: 'office-session',
        inject: ['sessionCapabilities'],
        apply(ctx) {
          const host = ctx.get('sessionCapabilities') as {
            register(
              context: import('@keeco/cordis').Context,
              capabilities: readonly string[]
            ): void;
          };
          host.register(ctx, ['session.office']);
        }
      }
    },
    inject: ['document'],
    apply(ctx) {
      const host = new OfficeHost(ctx, { ...options, store: ctx.document.store });
      ctx.effect(() => () => host.close(), 'keeco-office-service');
    }
  };
}
