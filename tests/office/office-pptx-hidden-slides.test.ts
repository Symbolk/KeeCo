import { describe, expect, test, afterAll } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  inspectDocument,
  openDocument,
  parseZip,
  replaceZipParts,
  writeZip
} from '@keeco/office-kernel';
import { createNodeHost } from '@keeco/office-kernel/node-host';
import { pptxEngine } from '../../packages/office/src/formats.js';
import { OoxmlPackage } from '../../packages/office/src/ooxml-package.js';
import { InMemoryDocumentStore } from '../../packages/document/src/memory.js';
import { type DocumentActor } from '../../packages/document/src/types.js';
import {
  OfficeService,
  type AttachmentsPort,
  type OfficeInvocationContext
} from '../../packages/office/src/service.js';
import { ComputeHost } from '../../packages/office/src/worker-host.js';

/**
 * OFFICE-FIX-03 (P0): the OOXML slide-show flag p:sld/@show="0" is parsed as
 * ground truth — the kernel model reports it, inspect carries it, and the
 * PDF print run excludes hidden slides with visible-position ranges, honest
 * counts and explicit errors for the degenerate decks. Fixtures are real
 * packages with the attribute injected the way an external editor would save
 * it, then driven through the engine AND the worker-backed service.
 */

const host = createNodeHost();
const actor: DocumentActor = { tenantId: 'tenant', userId: 'alice' };

const liveServices: OfficeService[] = [];
afterAll(async () => {
  for (const service of liveServices.splice(0)) await service.close();
});

function fourSlideDeck(): Uint8Array {
  const created = pptxEngine.create('隐藏页验证', 'business');
  return pptxEngine.apply(
    created.document,
    [
      { type: 'insertSlide', clientRef: 's2', title: '第二页' },
      { type: 'insertSlide', clientRef: 's3', title: '第三页' },
      { type: 'insertSlide', clientRef: 's4', title: '第四页' }
    ],
    host,
    new Map()
  ).document;
}

/** Marks slides hidden exactly the way a saved-by-an-editor package does:
 *  show="0" on the p:sld root element (default absent = visible). */
function hideSlides(content: Uint8Array, slideNumbers: number[], value = '0'): Uint8Array {
  const encoder = new TextEncoder();
  const replacements: Record<string, Uint8Array> = {};
  for (const number of slideNumbers) {
    const name = `ppt/slides/slide${number}.xml`;
    const text = new TextDecoder().decode(new OoxmlPackage(content).part(name));
    const patched = text.replace('<p:sld ', `<p:sld show="${value}" `);
    if (patched === text) throw new Error(`slide root not patchable in ${name}`);
    replacements[name] = encoder.encode(patched);
  }
  return writeZip(replaceZipParts(parseZip(content), replacements).zip);
}

interface HiddenFlags {
  hidden: boolean[];
  slideIds: string[];
}

function hiddenFlags(content: Uint8Array): HiddenFlags {
  const slides = openDocument(content, host).model.slides;
  return {
    hidden: slides.map((slide) => slide.hidden),
    slideIds: slides.map((slide) => slide.slideId)
  };
}

describe('PPT hidden slides: kernel parse and inspect view (OFFICE-FIX-03)', () => {
  test('show="0" on first/middle/last parses as hidden; absent stays visible', () => {
    const deck = fourSlideDeck();
    expect(hiddenFlags(deck).hidden).toEqual([false, false, false, false]);
    expect(hiddenFlags(hideSlides(deck, [1])).hidden).toEqual([true, false, false, false]);
    expect(hiddenFlags(hideSlides(deck, [2])).hidden).toEqual([false, true, false, false]);
    expect(hiddenFlags(hideSlides(deck, [4])).hidden).toEqual([false, false, false, true]);
    // The OOXML boolean also spells false; the codebase convention accepts
    // both spellings everywhere else (flipH/flipV) and so does show.
    expect(hiddenFlags(hideSlides(deck, [3], 'false')).hidden).toEqual([false, false, true, false]);
  });

  test('inspect reports the hidden flag per slide', () => {
    const deck = hideSlides(fourSlideDeck(), [2]);
    const view = inspectDocument(openDocument(deck, host));
    expect(view.slides.map((slide) => slide.hidden)).toEqual([false, true, false, false]);
    expect(view.slides[1]!.partName).toBe('ppt/slides/slide2.xml');
  });
});

describe('PPT hidden slides: PDF print run (OFFICE-FIX-03)', () => {
  test('a middle-hidden deck exports 3 pages that are exactly the visible slides', async () => {
    const deck = hideSlides(fourSlideDeck(), [2]);
    const before = Uint8Array.from(deck);
    const result = await pptxEngine.renderPdf(deck);
    // Read-only: the source package bytes are untouched (原件摘要不变).
    expect(deck).toEqual(before);
    const meta = result.metadata['pdf'] as {
      pageCount: number;
      hiddenSlides: number;
      pages: Array<{ slideId: string }>;
    };
    expect(meta.pageCount).toBe(3);
    expect(meta.hiddenSlides).toBe(1);
    const flags = hiddenFlags(deck);
    const visibleIds = flags.slideIds.filter((_, index) => !flags.hidden[index]);
    expect(meta.pages.map((page) => page.slideId)).toEqual(visibleIds);
    // Real PDF: 3 pages, each a rasterized slide image.
    const loading = getDocument({ data: result.document.slice(), verbosity: 0 });
    const pdf = (await loading.promise) as PDFDocumentProxy;
    expect(pdf.numPages).toBe(3);
    await loading.destroy();
  });

  test('a first-hidden deck maps visible-position ranges onto real slides', async () => {
    const deck = hideSlides(fourSlideDeck(), [1]);
    const flags = hiddenFlags(deck);
    const visibleIds = flags.slideIds.filter((_, index) => !flags.hidden[index]);
    // Visible positions 2–3 are original slides 3 and 4.
    const result = await pptxEngine.renderPdf(deck, { pageRange: { from: 2, to: 3 } });
    const meta = result.metadata['pdf'] as {
      pageCount: number;
      hiddenSlides: number;
      pages: Array<{ slideId: string }>;
      pdfOptions: { pageRange: { from: number; to: number; total: number } };
    };
    expect(meta.pageCount).toBe(2);
    expect(meta.hiddenSlides).toBe(1);
    expect(meta.pages.map((page) => page.slideId)).toEqual(visibleIds.slice(1, 3));
    expect(meta.pdfOptions.pageRange).toEqual({ from: 2, to: 3, total: 3 });
  });

  test('an all-hidden deck is an explicit error with no fake artifact', async () => {
    const deck = hideSlides(fourSlideDeck(), [1, 2, 3, 4]);
    await expect(pptxEngine.renderPdf(deck)).rejects.toMatchObject({
      code: 'packageInvalid',
      message: 'Presentation has no visible slides.'
    });
  });

  test('a range beyond the visible count names the real visible total', async () => {
    const deck = hideSlides(fourSlideDeck(), [1]);
    await expect(
      pptxEngine.renderPdf(deck, { pageRange: { from: 4, to: 4 } })
    ).rejects.toMatchObject({
      code: 'operationInvalid',
      message: "office: slide range 4–4 exceeds the presentation's 3 visible slides"
    });
  });
});

describe('PPT hidden slides: worker-backed service round trip (OFFICE-FIX-03)', () => {
  function makeService(): {
    service: OfficeService;
    attachments: AttachmentsPort & { published: Map<string, Uint8Array> };
  } {
    const files = new Map<string, { name: string; content: Uint8Array }>();
    const published = new Map<string, Uint8Array>();
    const attachments = {
      published,
      async read(_actor: DocumentActor, id: string) {
        const file = files.get(id);
        if (!file) throw new Error('office: attachment not found');
        return { name: file.name, content: file.content };
      },
      async publish(_actor: DocumentActor, id: string, name: string, content: Uint8Array) {
        files.set(id, { name, content });
        return { id, name };
      }
    };
    const computeHost = new ComputeHost();
    const service = new OfficeService({
      store: new InMemoryDocumentStore(),
      attachments,
      compute: (job, signal) => computeHost.run(job, signal),
      installationAuthorizer: { authorize: async () => true }
    });
    liveServices.push(service);
    return { service, attachments };
  }

  const context = (callId: string): OfficeInvocationContext => ({
    actor,
    installationId: 'install-1',
    callId,
    turnId: `turn-${callId}`,
    source: 'human'
  });

  test('import → inspect → PDF download excludes the hidden slide end to end', async () => {
    const { service, attachments } = makeService();
    const deck = hideSlides(fourSlideDeck(), [2]);
    await attachments.publish(actor, 'att-hidden', '隐藏页验证.pptx', deck);
    const opened = (await service.invokeWithContext(
      context('open'),
      'open',
      JSON.stringify({ attachmentId: 'att-hidden' }),
      'fix03-open'
    )) as { documentId: string; version: number; digest: string };
    const inspected = (await service.invokeWithContext(
      context('inspect'),
      'inspect',
      JSON.stringify({ documentId: opened.documentId }),
      ''
    )) as { version: number; metadata: { slides: Array<{ hidden: boolean; slideId: string }> } };
    expect(inspected.metadata.slides.map((slide) => slide.hidden)).toEqual([
      false,
      true,
      false,
      false
    ]);
    const exported = (await service.invokeWithContext(
      context('export'),
      'export',
      JSON.stringify({ documentId: opened.documentId, targetFormat: 'pdf' }),
      'fix03-export'
    )) as {
      attachmentId: string;
      pdf: {
        pageCount: number;
        hiddenSlides: number;
        pages: Array<{ slideId: string }>;
      };
    };
    expect(exported.pdf.pageCount).toBe(3);
    expect(exported.pdf.hiddenSlides).toBe(1);
    const visibleIds = inspected.metadata.slides
      .filter((slide) => !slide.hidden)
      .map((slide) => slide.slideId);
    expect(exported.pdf.pages.map((page) => page.slideId)).toEqual(visibleIds);
    // The download is a real PDF the viewer can open (外部查看器打开的代理).
    const file = await attachments.read(actor, exported.attachmentId);
    expect(file.name).toBe('隐藏页验证.pdf');
    expect(file.content[0]).toBe(0x25); // %PDF
    // Read-only export: the document head is unchanged, no new version.
    const after = (await service.invokeWithContext(
      context('inspect2'),
      'inspect',
      JSON.stringify({ documentId: opened.documentId }),
      ''
    )) as { version: number; digest: string };
    expect(after.version).toBe(opened.version);
    expect(after.digest).toBe(opened.digest);
  });

  test('an all-hidden deck refuses the service PDF export and publishes nothing', async () => {
    const { service, attachments } = makeService();
    const deck = hideSlides(fourSlideDeck(), [1, 2, 3, 4]);
    await attachments.publish(actor, 'att-all-hidden', '全隐藏.pptx', deck);
    const opened = (await service.invokeWithContext(
      context('open'),
      'open',
      JSON.stringify({ attachmentId: 'att-all-hidden' }),
      'fix03-open-all'
    )) as { documentId: string };
    await expect(
      service.invokeWithContext(
        context('export'),
        'export',
        JSON.stringify({ documentId: opened.documentId, targetFormat: 'pdf' }),
        'fix03-export-all'
      )
    ).rejects.toMatchObject({ code: 'document_invalid' });
    expect(attachments.published.size).toBe(0);
  });
});
