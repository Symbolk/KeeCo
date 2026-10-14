import { describe, expect, test, afterAll } from 'vitest';
import { InMemoryDocumentStore } from '../../packages/document/src/memory.js';
import { type DocumentActor } from '../../packages/document/src/types.js';
import {
  OfficeService,
  ComputeHost,
  sanitizeDiagnosticMessage,
  type AttachmentsPort,
  type ComputeJob,
  type OfficeInvocationContext
} from '@keeco/office';
import { KernelComputeError } from '../../packages/office/src/errors.js';

/**
 * E-05 导出失败与取消：an export that dies is diagnosable, sanitized, and
 * never pretends to complete. The source document stays editable, and a
 * retry after the fault heals exports again under the same content-addressed
 * publication id (no duplicate artifact, no half-published temp file).
 */

const actor: DocumentActor = { tenantId: 'tenant', userId: 'alice' };

const liveServices: OfficeService[] = [];
afterAll(async () => {
  for (const service of liveServices.splice(0)) await service.close();
});

interface FlakyAttachments extends AttachmentsPort {
  published: string[];
  failNext: () => void;
}

function flakyAttachments(): FlakyAttachments {
  const files = new Map<string, { name: string; content: Uint8Array }>();
  const published: string[] = [];
  let failing = false;
  return {
    published,
    failNext() {
      failing = true;
    },
    async read(_actor, id) {
      const file = files.get(id);
      if (!file) throw new Error('office: attachment not found');
      return { name: file.name, content: file.content };
    },
    async publish(_actor, id, name, content) {
      if (failing) {
        failing = false;
        throw new Error('fetch failed: ECONNREFUSED /var/run/keeco/office-attachments.sock');
      }
      // Production port is replay-safe per (owner, id): a repeat publication
      // of the same content-addressed id returns the existing record.
      const existing = files.get(id);
      if (existing) return { id, name: existing.name };
      files.set(id, { name, content });
      published.push(id);
      return { id, name };
    }
  };
}

/** Compute wrapper: lets a test fail or observe the next compute job. */
interface ProbeCompute {
  run(job: ComputeJob, signal?: AbortSignal): Promise<{ document: Uint8Array; metadata: unknown }>;
  failNextWith(error: unknown): void;
  onJob(callback: (job: ComputeJob) => void): void;
}

function probeCompute(): ProbeCompute {
  const host = new ComputeHost();
  let failure: unknown;
  let observer: ((job: ComputeJob) => void) | undefined;
  return {
    failNextWith(error) {
      failure = error;
    },
    onJob(callback) {
      observer = callback;
    },
    async run(job, signal) {
      if (observer) observer(job);
      if (failure !== undefined) {
        const error = failure;
        failure = undefined;
        throw error;
      }
      return host.run(job, signal);
    }
  };
}

function makeService(compute: ProbeCompute, attachments: FlakyAttachments): OfficeService {
  const service = new OfficeService({
    store: new InMemoryDocumentStore(),
    attachments,
    compute: (job, signal) => compute.run(job, signal),
    installationAuthorizer: { authorize: async () => true }
  });
  liveServices.push(service);
  return service;
}

function humanContext(signal?: AbortSignal): OfficeInvocationContext {
  return {
    actor,
    installationId: 'install-1',
    callId: 'call-x',
    turnId: 'turn-x',
    source: 'human',
    ...(signal ? { signal } : {})
  };
}

async function createDeck(service: OfficeService): Promise<{
  documentId: string;
  version: number;
  digest: string;
}> {
  return (await service.invoke(
    actor,
    'create',
    JSON.stringify({ title: '失败路径', theme: 'business' }),
    'create-e05'
  )) as { documentId: string; version: number; digest: string };
}

function exportPdf(documentId: string, version: number): string {
  return JSON.stringify({ documentId, targetVersion: version, targetFormat: 'pdf' });
}

describe('E-05 export failure and cancellation', () => {
  test('disk-full layout failure is diagnosable, path-scrubbed, and publishes nothing', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const deck = await createDeck(service);

    compute.failNextWith(
      new KernelComputeError(
        'ENOSPC',
        "ENOSPC: no space left on device, write '/var/folders/ab/c12/T/office-export-pdf' EIO 28"
      )
    );
    const failure = await service
      .invokeWithContext(
        humanContext(),
        'export',
        exportPdf(deck.documentId, deck.version),
        'e05-enospc'
      )
      .then(
        () => undefined,
        (error: unknown) => error
      );

    expect(failure).toBeInstanceOf(Error);
    const error = failure as { code: string; message: string; details: Record<string, unknown> };
    expect(error.code).toBe('compute_unavailable');
    expect(error.message).toBe('office: export failed: no space left on the target storage');
    // No machine path on any surface the caller can see.
    expect(error.message).not.toMatch(/\/var|folders|Users/i);
    expect(JSON.stringify(error.details)).not.toMatch(/\/var\/folders|office-export-pdf/);
    expect(error.details).toMatchObject({
      operation: 'export',
      stage: 'layout',
      diagnosis: 'disk_full',
      retryable: true,
      kernelCode: 'ENOSPC'
    });
    // The temp outcome never masqueraded as completion: nothing published.
    expect(attachments.published).toEqual([]);

    // Retry after the fault heals: the same export succeeds, source untouched.
    const retried = (await service.invokeWithContext(
      humanContext(),
      'export',
      exportPdf(deck.documentId, deck.version),
      'e05-enospc-retry'
    )) as { attachmentId: string; version: number; digest: string };
    expect(retried.attachmentId).toBeTruthy();
    expect(retried.version).toBe(deck.version);
    expect(retried.digest).toBe(deck.digest);
    expect(attachments.published).toHaveLength(1);
  });

  test('publish failure leaves no artifact, the source stays editable, retry reuses the id', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const deck = await createDeck(service);

    attachments.failNext();
    const failure = await service
      .invokeWithContext(
        humanContext(),
        'export',
        exportPdf(deck.documentId, deck.version),
        'e05-publish'
      )
      .then(
        () => undefined,
        (error: unknown) => error
      );
    const error = failure as { code: string; message: string; details: Record<string, unknown> };
    expect(error.code).toBe('unavailable');
    expect(error.message).toBe('office: export failed: the attachment store is unreachable');
    expect(JSON.stringify(error.details)).not.toMatch(/\/var\/run/);
    expect(error.details).toMatchObject({
      operation: 'export',
      stage: 'publish',
      diagnosis: 'network',
      retryable: true
    });
    // Nothing was recorded — a temp artifact never counted as a delivery.
    expect(attachments.published).toEqual([]);

    // The source file remains editable at the same version after the failure.
    const edited = (await service.invokeWithContext(
      humanContext(),
      'transact',
      JSON.stringify({
        documentId: deck.documentId,
        baseVersion: deck.version,
        baseDigest: deck.digest,
        commands: [{ type: 'insertSlide', clientRef: 'after-failure', title: '失败后仍可编辑' }]
      }),
      'transact-e05'
    )) as { version: number };
    expect(edited.version).toBe(deck.version + 1);

    // Retry the export against the edited revision: one artifact, one id —
    // the content-addressed publication id makes retries idempotent.
    const first = (await service.invokeWithContext(
      humanContext(),
      'export',
      exportPdf(deck.documentId, edited.version),
      'e05-retry-first'
    )) as { attachmentId: string };
    const again = (await service.invokeWithContext(
      humanContext(),
      'export',
      exportPdf(deck.documentId, edited.version),
      'e05-retry-second'
    )) as { attachmentId: string };
    expect(again.attachmentId).toBe(first.attachmentId);
    expect(attachments.published).toEqual([first.attachmentId]);
  });

  test('an invocation that aborted during layout never publishes (cancel honesty)', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const deck = await createDeck(service);

    const caller = new AbortController();
    compute.onJob(() => caller.abort(new Error('user navigated away')));
    const failure = await service
      .invokeWithContext(
        humanContext(caller.signal),
        'export',
        exportPdf(deck.documentId, deck.version),
        'e05-cancel'
      )
      .then(
        () => undefined,
        (error: unknown) => error
      );
    const error = failure as { code: string; message: string; details: Record<string, unknown> };
    expect(error.code).toBe('compute_unavailable');
    expect(error.message).toBe('office: export cancelled before completion; nothing was published');
    expect(error.details).toMatchObject({
      operation: 'export',
      diagnosis: 'cancelled',
      retryable: true
    });
    expect(attachments.published).toEqual([]);
  });

  test('unsupported conversion keeps its wire code and stays sanitized', async () => {
    const compute = probeCompute();
    const attachments = flakyAttachments();
    const service = makeService(compute, attachments);
    const note = (await service.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'text', title: 'Note' }),
      'create-e05-text'
    )) as { documentId: string };
    const failure = await service
      .invokeWithContext(humanContext(), 'export', exportPdf(note.documentId, 1), 'e05-text')
      .then(
        () => undefined,
        (error: unknown) => error
      );
    const error = failure as { code: string; message: string };
    expect(error.code).toBe('unsupported_feature');
    expect(error.message).not.toMatch(/\/var|Users/i);
    expect(attachments.published).toEqual([]);
  });

  test('sanitizeDiagnosticMessage collapses path-like runs but keeps authored text', () => {
    expect(
      sanitizeDiagnosticMessage("no space left on device, write '/var/folders/ab/T/tmp-1.pdf'")
    ).toBe("no space left on device, write '[path]'");
    expect(
      sanitizeDiagnosticMessage('C:\\Users\\alice\\AppData\\Local\\Temp\\out.pdf is full')
    ).toBe('[path] is full');
    expect(sanitizeDiagnosticMessage('~/Library/Caches/keeco/x')).toBe('[path]');
    expect(sanitizeDiagnosticMessage('Spreadsheet exceeds the PDF page budget (202 > 200).')).toBe(
      'Spreadsheet exceeds the PDF page budget (202 > 200).'
    );
    expect(sanitizeDiagnosticMessage('office: asset a1 is not authorized')).toBe(
      'office: asset a1 is not authorized'
    );
  });
});
