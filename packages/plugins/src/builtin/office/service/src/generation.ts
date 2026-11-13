import {
  openDocument,
  assertOfficeControlBudget,
  parseZip,
  replaceZipParts,
  writeZip,
  zipFromParts,
  DECK_THEMES,
  OFFICE_THEME_IDS,
  SLIDE_LAYOUTS,
  readPartBytes,
  parseXml,
  directChildren,
  attr,
  applyBytePatches,
  type KernelHost
} from '@keeco/office-kernel';
import { newEntityId } from '@keeco/ids';
import { officePlatform } from './platform.js';

/**
 * Page-by-page generation state (P14-5b), ported from runtime/generation.go.
 * The outline and per-page progress live INSIDE the document package
 * (docProps/keecoGeneration.xml) and therefore inside the Document authority:
 * a restart recovers everything from the committed revision, never from a
 * session map or an in-memory counter.
 */

const GENERATION_PART = 'docProps/keecoGeneration.xml';
const MAX_GENERATION_BYTES = 8 * 1024 * 1024;

export interface GenerationStep {
  key: string;
  label: string;
  detail: string;
  completed: boolean;
  durationMs: number;
}

export interface GenerationPage {
  /** Digest of the accepted page request, for replay after a lost tool receipt. */
  requestDigest?: string;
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
  /** Exact accepted outline request; legacy packages may omit it. */
  outlineDigest?: string;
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
      officePlatform().inflate(entry.compressedData, MAX_GENERATION_BYTES, entry.uncompressedSize)
    );
  else
    throw new GenerationError(
      'commandInvalid',
      'generation part has an unsupported compression method'
    );
  if (raw.byteLength > MAX_GENERATION_BYTES)
    throw new GenerationError('documentInvalid', '生成进度数据超过读取资源预算。');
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
    state.completedPages < 0 ||
    state.completedPages > state.pages.length
  )
    throw new GenerationError('documentInvalid', 'generation part is corrupt');
  return state;
}

export function writeGeneration(content: Uint8Array, state: GenerationState): Uint8Array {
  const json = JSON.stringify(state).replace(
    /[<>&]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
  const body = `<keecoGeneration xmlns="urn:keeco:office:generation:1">${json}</keecoGeneration>`;
  const part = new TextEncoder().encode(body);
  if (part.byteLength > MAX_GENERATION_BYTES)
    throw new GenerationError('commandInvalid', '生成进度数据超过保存资源预算；文档未保存。');
  const parsed =
    content.length === 0 ? { entries: [], comment: new Uint8Array() } : parseZip(content);
  const replacements: Record<string, Uint8Array> = { [GENERATION_PART]: part };
  const encoder = new TextEncoder();
  const register = (
    name: string,
    empty: string,
    fragment: (root: ReturnType<typeof parseXml>) => string | undefined
  ) => {
    const entry = parsed.entries.find((item) => item.name === name);
    const bytes = entry ? readPartBytes(entry, officePlatform().host) : encoder.encode(empty);
    const root = parseXml(bytes);
    const addition = fragment(root);
    if (!addition) return;
    const open = new TextDecoder().decode(bytes.slice(root.start, root.openEnd));
    replacements[name] = applyBytePatches(bytes, [
      open.endsWith('/>')
        ? {
            start: root.start,
            end: root.end,
            bytes: encoder.encode(`${open.slice(0, -2)}>${addition}</${root.rawName}>`)
          }
        : { start: root.closeStart, end: root.closeStart, bytes: encoder.encode(addition) }
    ]);
  };
  const relNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
  register('_rels/.rels', `<Relationships xmlns="${relNamespace}"></Relationships>`, (root) => {
    const children = directChildren(root, relNamespace, 'Relationship');
    if (
      children.some(
        (node) =>
          attr(node, 'Target') === GENERATION_PART && attr(node, 'TargetMode') !== 'External'
      )
    )
      return;
    const ids = new Set(children.map((node) => attr(node, 'Id')));
    let suffix = 1;
    while (ids.has(`rIdKeecoGeneration${suffix}`)) suffix++;
    return `<Relationship xmlns="${relNamespace}" Id="rIdKeecoGeneration${suffix}" Type="urn:keeco:office:relationships:generation" Target="${GENERATION_PART}"/>`;
  });
  const typesNamespace = 'http://schemas.openxmlformats.org/package/2006/content-types';
  register('[Content_Types].xml', `<Types xmlns="${typesNamespace}"></Types>`, (root) => {
    if (
      directChildren(root, typesNamespace, 'Override').some(
        (node) => attr(node, 'PartName') === `/${GENERATION_PART}`
      )
    )
      return;
    return `<Override xmlns="${typesNamespace}" PartName="/${GENERATION_PART}" ContentType="application/vnd.keeco.office-generation+xml"/>`;
  });
  const { zip } = replaceZipParts(parsed, replacements);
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

export function validateOutline(outline: GenerationOutline, sourceSlideIds?: string[]): void {
  if (
    typeof outline.title !== 'string' ||
    outline.title.trim() === '' ||
    !Array.isArray(outline.pages) ||
    outline.pages.length === 0
  )
    throw new GenerationError(
      'commandInvalid',
      'outline title must be non-empty and pages must be a non-empty array'
    );
  assertOfficeControlBudget(outline);
  if (
    outline.designMode !== undefined &&
    outline.designMode !== 'preserveTemplate' &&
    outline.designMode !== 'newTheme'
  )
    throw new GenerationError(
      'commandInvalid',
      'outline.designMode must be preserveTemplate or newTheme'
    );
  const designMode = outline.designMode ?? 'preserveTemplate';
  if (
    outline.theme !== undefined &&
    !Object.hasOwn(DECK_THEMES, outline.theme) &&
    !(OFFICE_THEME_IDS as readonly string[]).includes(outline.theme)
  )
    throw new GenerationError('commandInvalid', 'outline.theme must name a supported theme');
  if (outline.replaceExisting !== undefined && typeof outline.replaceExisting !== 'boolean')
    throw new GenerationError('commandInvalid', 'outline.replaceExisting must be boolean');
  if (designMode === 'preserveTemplate' && outline.theme !== undefined)
    throw new GenerationError(
      'commandInvalid',
      '新主题必须在 outline.designMode 中明确选择 newTheme；沿用模板不能指定 theme。'
    );
  if (designMode === 'preserveTemplate' && outline.replaceExisting)
    throw new GenerationError(
      'commandInvalid',
      '沿用模板会原位填写现有页面，不能同时 replaceExisting。'
    );
  const targets = new Set<string>();
  for (const [index, page] of outline.pages.entries()) {
    if (
      !page ||
      typeof page !== 'object' ||
      typeof page.title !== 'string' ||
      page.title.trim() === '' ||
      typeof page.purpose !== 'string' ||
      page.purpose.trim() === '' ||
      [...page.purpose].length > 2000
    )
      throw new GenerationError(
        'commandInvalid',
        `outline.pages[${index}] needs a non-empty title and purpose (<=2000 chars)`
      );
    if (page.layout !== undefined && !(SLIDE_LAYOUTS as readonly string[]).includes(page.layout))
      throw new GenerationError(
        'commandInvalid',
        'outline.pages layout must name a supported layout'
      );
    if (designMode === 'preserveTemplate') {
      if (
        !page.templateSlideId ||
        (sourceSlideIds && !sourceSlideIds.includes(page.templateSlideId)) ||
        page.layout
      )
        throw new GenerationError(
          'commandInvalid',
          '默认沿用模板：每页必须指定真实 templateSlideId，不能指定 layout。创建新设计时请明确设置 outline.designMode=newTheme。'
        );
      if (targets.has(page.templateSlideId))
        throw new GenerationError(
          'commandInvalid',
          '每个大纲页面须对应不同的 templateSlideId；需要新增页面时请先复制模板页，再 inspect 获取新页面标识。'
        );
      targets.add(page.templateSlideId);
    }
  }
}

export function newGenerationState(
  outline: GenerationOutline,
  sourceSlideIds: string[]
): GenerationState {
  const id = newEntityId();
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
    state.theme = outline.theme && outline.theme !== '' ? outline.theme : 'briefing';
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
