import {
  openDocument,
  parseZip,
  replaceZipParts,
  writeZip,
  zipFromParts,
  type KernelHost
} from '@keeco/office-kernel';
import { documentDigest } from '@keeco/document';
import { inflateRawSync } from 'node:zlib';

/**
 * Page-by-page generation state (P14-5b), ported from runtime/generation.go.
 * The outline and per-page progress live INSIDE the document package
 * (docProps/keecoGeneration.xml) and therefore inside the Document authority:
 * a restart recovers everything from the committed revision, never from a
 * session map or an in-memory counter.
 */

const GENERATION_PART = 'docProps/keecoGeneration.xml';
const MAX_PAGES = 30;

export interface GenerationStep {
  key: string;
  label: string;
  detail: string;
  completed: boolean;
  durationMs: number;
}

export interface GenerationPage {
  title: string;
  purpose: string;
  layout?: string;
  templateSlideId?: string;
  status: 'pending' | 'completed';
  version?: number;
  slideId?: string;
  steps?: GenerationStep[];
}

export interface GenerationState {
  id: string;
  title: string;
  format: string;
  status: 'planned' | 'generating' | 'completed';
  designMode?: 'preserveTemplate' | 'newTheme';
  theme?: string;
  replaceExisting: boolean;
  pages: GenerationPage[];
  completedPages: number;
  started?: boolean;
  sourceSlideIds?: string[];
}

export interface GenerationOutlinePage {
  title: string;
  purpose: string;
  layout?: string;
  templateSlideId?: string;
}

export interface GenerationOutline {
  title: string;
  designMode?: string;
  theme?: string;
  replaceExisting?: boolean;
  pages: GenerationOutlinePage[];
}

export class GenerationError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'GenerationError';
  }
}

export function readGeneration(content: Uint8Array, _host?: KernelHost): GenerationState | null {
  const parsed = parseZip(content);
  const entry = parsed.entries.find((item) => item.name === GENERATION_PART);
  if (!entry) return null;
  let raw: Uint8Array;
  if (entry.compressionMethod === 0) raw = entry.compressedData;
  else if (entry.compressionMethod === 8)
    raw = new Uint8Array(
      inflateRawSync(entry.compressedData, { maxOutputLength: 8 * 1024 * 1024 })
    );
  else
    throw new GenerationError(
      'commandInvalid',
      'generation part has an unsupported compression method'
    );
  const text = new TextDecoder().decode(raw);
  const match = /<keecoGeneration[^>]*>([\s\S]*?)<\/keecoGeneration>/.exec(text);
  if (!match) throw new GenerationError('documentInvalid', 'generation part is corrupt');
  let state: GenerationState;
  try {
    state = JSON.parse(match[1]!) as GenerationState;
  } catch {
    throw new GenerationError('documentInvalid', 'generation part is corrupt');
  }
  if (
    !state ||
    typeof state.id !== 'string' ||
    state.id === '' ||
    !Array.isArray(state.pages) ||
    state.pages.length > MAX_PAGES ||
    state.completedPages < 0 ||
    state.completedPages > state.pages.length
  )
    throw new GenerationError('documentInvalid', 'generation part is corrupt');
  return state;
}

export function writeGeneration(content: Uint8Array, state: GenerationState): Uint8Array {
  const body = `<keecoGeneration xmlns="urn:keeco:office:generation:1">${JSON.stringify(state)}</keecoGeneration>`;
  const part = new TextEncoder().encode(body);
  const parsed =
    content.length === 0 ? { entries: [], comment: new Uint8Array() } : parseZip(content);
  const { zip } = replaceZipParts(parsed, { [GENERATION_PART]: part });
  return writeZip(zip);
}

export function emptyPackage(): Uint8Array {
  return zipFromParts({});
}

export function generationOutlineFromPlan(plan: unknown): GenerationOutline {
  const value = plan as GenerationOutline;
  if (!value || typeof value !== 'object')
    throw new GenerationError('commandInvalid', 'outline must be an object');
  return value;
}

export function validateOutline(outline: GenerationOutline, sourceSlideIds: string[]): void {
  if (
    typeof outline.title !== 'string' ||
    outline.title.trim() === '' ||
    [...outline.title].length > 1024 ||
    !Array.isArray(outline.pages) ||
    outline.pages.length === 0 ||
    outline.pages.length > MAX_PAGES
  )
    throw new GenerationError(
      'commandInvalid',
      'outline title must be 1–1024 characters and 1–30 pages are required'
    );
  if (
    outline.designMode !== undefined &&
    outline.designMode !== 'preserveTemplate' &&
    outline.designMode !== 'newTheme'
  )
    throw new GenerationError(
      'commandInvalid',
      'outline.designMode must be preserveTemplate or newTheme'
    );
  for (const [index, page] of outline.pages.entries()) {
    if (
      typeof page.title !== 'string' ||
      page.title.trim() === '' ||
      [...page.title].length > 64 ||
      typeof page.purpose !== 'string' ||
      page.purpose.trim() === '' ||
      [...page.purpose].length > 2000
    )
      throw new GenerationError(
        'commandInvalid',
        `outline.pages[${index}] needs a title (<=64 chars) and purpose (<=2000 chars)`
      );
    if (outline.designMode === 'preserveTemplate') {
      if (!page.templateSlideId || !sourceSlideIds.includes(page.templateSlideId) || page.layout)
        throw new GenerationError(
          'commandInvalid',
          '沿用模板时，每页必须指定真实模板页，不能重新指定版式。'
        );
    }
  }
}

export function newGenerationState(
  documentId: string,
  key: string,
  outline: GenerationOutline,
  sourceSlideIds: string[]
): GenerationState {
  const id = `generation-${documentDigest(Buffer.from(`${documentId}\u0000${key}`, 'utf8')).slice(0, 32)}`;
  const designMode = outline.designMode === 'newTheme' ? 'newTheme' : 'preserveTemplate';
  const state: GenerationState = {
    id,
    title: outline.title,
    format: 'pptx',
    status: 'planned',
    designMode,
    replaceExisting: outline.replaceExisting === true,
    pages: [],
    completedPages: 0,
    sourceSlideIds: [...sourceSlideIds]
  };
  if (designMode === 'newTheme') {
    state.theme = outline.theme && outline.theme !== '' ? outline.theme : 'business';
  }
  for (const page of outline.pages) {
    state.pages.push({
      title: page.title,
      purpose: page.purpose,
      ...(page.layout !== undefined ? { layout: page.layout } : {}),
      ...(page.templateSlideId !== undefined ? { templateSlideId: page.templateSlideId } : {}),
      status: 'pending'
    });
  }
  return state;
}

/** Initial replacement reuses the whole create cover only once. */
export function initialReplacement(state: GenerationState, index: number): boolean {
  return (
    !state.started &&
    state.completedPages === 0 &&
    index === 0 &&
    state.replaceExisting &&
    state.designMode !== 'preserveTemplate'
  );
}

/** applyCommands surfaces kernel failures; keep the shapes here testable. */
export function kernelApply(
  kernel: typeof import('@keeco/office-kernel'),
  content: Uint8Array,
  commands: unknown[],
  host: KernelHost
): Uint8Array {
  const opened = kernel.openDocument(content, host);
  return kernel.applyCommands(opened, commands as never, host).output;
}

export function parseWithKernel(
  kernel: typeof import('@keeco/office-kernel'),
  content: Uint8Array,
  host: KernelHost
) {
  return kernel.inspectDocument(openDocument(content, host));
}

export function zipFrom(parts: Record<string, Uint8Array>): Uint8Array {
  return zipFromParts(parts);
}
