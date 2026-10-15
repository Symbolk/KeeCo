import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import {
  OfficeError,
  applyBytePatches,
  attr,
  directChildren,
  escapeXmlText,
  parseXml,
  walkElements,
  zipFromParts,
  type XmlElement
} from '@keeco/office-kernel';
import { OoxmlPackage } from './ooxml-package.js';
import { validateImage } from './images.js';
import { renderDocxPdf } from './docx-pdf.js';

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const WORD14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
const DC = 'http://purl.org/dc/elements/1.1/';
const WORD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DRAWING_WORDPROCESSING =
  'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const DRAWING_MAIN = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const DRAWING_PICTURE = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const STYLES_REL = `${WORD_REL}/styles`;

interface DocxResult {
  document: Uint8Array;
  metadata: Record<string, unknown>;
}

function child(parent: XmlElement, name: string): XmlElement | undefined {
  return directChildren(parent, WORD, name)[0];
}

function attribute(element: XmlElement, name: string): string {
  return attr(element, name, WORD) ?? '';
}

function nodeText(element: XmlElement): string {
  let value = '';
  for (const node of element.children) {
    if (node.kind === 'text') value += node.text;
    else if (node.kind === 'element') value += nodeText(node);
  }
  return value;
}

function wordText(element: XmlElement): string {
  if (element.ns === WORD) {
    if (element.localName === 't') return nodeText(element);
    if (element.localName === 'tab') return '\t';
    if (element.localName === 'br' || element.localName === 'cr') return '\n';
  }
  let value = '';
  for (const node of element.children) if (node.kind === 'element') value += wordText(node);
  return value;
}

/** A run whose element children are only simple text containers: safe to
 * rebuild byte-identically when a range edit splits it. */
function simpleWordRun(run: XmlElement): boolean {
  for (const part of run.children) {
    if (part.kind !== 'element') continue;
    if (part.ns !== WORD || !['rPr', 't', 'tab', 'br'].includes(part.localName)) return false;
    if (part.localName === 'br' && !['', 'textWrapping'].includes(attribute(part, 'type')))
      return false;
  }
  return true;
}

function editableParagraph(paragraph: XmlElement): boolean {
  for (const node of paragraph.children) {
    if (node.kind !== 'element') continue;
    if (node.ns !== WORD) return false;
    if (['pPr', 'bookmarkStart', 'bookmarkEnd'].includes(node.localName)) continue;
    if (node.localName !== 'r') return false;
    if (!simpleWordRun(node)) return false;
  }
  return true;
}

/** Like editableParagraph, but tolerates hyperlink wrappers whose inner runs
 * are themselves simple: inserting and removing links works on paragraphs
 * that plain text editing refuses (a text edit would drop the link). */
function linkEditableParagraph(paragraph: XmlElement): boolean {
  for (const node of paragraph.children) {
    if (node.kind !== 'element') continue;
    if (node.ns !== WORD) return false;
    if (['pPr', 'bookmarkStart', 'bookmarkEnd'].includes(node.localName)) continue;
    if (node.localName === 'r') {
      if (!simpleWordRun(node)) return false;
      continue;
    }
    if (node.localName !== 'hyperlink') return false;
    for (const part of node.children) {
      if (part.kind !== 'element') continue;
      if (part.ns !== WORD || part.localName !== 'r' || !simpleWordRun(part)) return false;
    }
  }
  return true;
}

function paragraphsUnder(element: XmlElement): XmlElement[] {
  const found: XmlElement[] = [];
  walkElements(element, (node) => {
    if (node.ns === WORD && node.localName === 'p') found.push(node);
  });
  return found;
}

function paragraphIDs(
  root: XmlElement,
  body: XmlElement,
  documentPart: Uint8Array
): Map<XmlElement, string> {
  const paragraphs = paragraphsUnder(body);
  const used = new Set<string>();
  for (const paragraph of paragraphs) {
    const id = (attr(paragraph, 'paraId', WORD14) ?? '').toUpperCase();
    if (/^[0-9A-F]{8}$/.test(id) && id !== '00000000') used.add(id);
  }
  const ids = new Map<XmlElement, string>();
  const seen = new Set<string>();
  const allocated = root.attrs.some((item) => item.rawName === 'xmlns:w14');
  const seed = createHash('sha256').update(documentPart).digest('hex');
  for (const [index, paragraph] of paragraphs.entries()) {
    let id = (attr(paragraph, 'paraId', WORD14) ?? '').toUpperCase();
    if (!/^[0-9A-F]{8}$/.test(id) || id === '00000000' || seen.has(id)) {
      for (let attempt = 0; ; attempt += 1) {
        id = allocated
          ? createHash('sha256')
              .update(`${seed}:${index}:${attempt}`)
              .digest('hex')
              .slice(0, 8)
              .toUpperCase()
          : (index + attempt + 1).toString(16).padStart(8, '0').toUpperCase();
        if (id !== '00000000' && !used.has(id)) break;
      }
      used.add(id);
    }
    seen.add(id);
    ids.set(paragraph, `p${Number.parseInt(id, 16)}`);
  }
  return ids;
}

function runFormat(run: XmlElement): Record<string, unknown> {
  const props = child(run, 'rPr');
  if (!props) return {};
  const format: Record<string, unknown> = {};
  for (const [key, name] of [
    ['bold', 'b'],
    ['italic', 'i'],
    ['underline', 'u']
  ] as const) {
    const element = child(props, name);
    if (element) format[key] = !['0', 'false', 'off', 'none'].includes(attribute(element, 'val'));
  }
  const size = child(props, 'sz');
  if (size) {
    const halfPoints = Number(attribute(size, 'val'));
    if (Number.isFinite(halfPoints)) format['fontSizePt'] = halfPoints / 2;
  }
  const color = child(props, 'color');
  if (color && /^[0-9a-fA-F]{6}$/.test(attribute(color, 'val')))
    format['textColor'] = `#${attribute(color, 'val')}`;
  const fonts = child(props, 'rFonts');
  if (fonts) {
    if (attribute(fonts, 'ascii')) format['fontLatin'] = attribute(fonts, 'ascii');
    if (attribute(fonts, 'eastAsia')) format['fontEa'] = attribute(fonts, 'eastAsia');
  }
  return format;
}

function paragraphFormat(properties: XmlElement | undefined): Record<string, unknown> {
  if (!properties) return {};
  const format: Record<string, unknown> = {};
  const alignment = child(properties, 'jc');
  if (alignment) {
    const value = attribute(alignment, 'val');
    if (value) format['align'] = value === 'both' ? 'justify' : value;
  }
  const spacing = child(properties, 'spacing');
  if (spacing) {
    const line = Number(attribute(spacing, 'line'));
    const before = Number(attribute(spacing, 'before'));
    const after = Number(attribute(spacing, 'after'));
    if (Number.isFinite(line) && line > 0) format['lineSpacingPercent'] = (line / 240) * 100;
    if (Number.isFinite(before) && attribute(spacing, 'before') !== '')
      format['spaceBeforePt'] = before / 20;
    if (Number.isFinite(after) && attribute(spacing, 'after') !== '')
      format['spaceAfterPt'] = after / 20;
  }
  const indent = child(properties, 'ind');
  if (indent) {
    const chars = Number(attribute(indent, 'firstLineChars'));
    if (Number.isFinite(chars) && attribute(indent, 'firstLineChars') !== '')
      format['firstLineChars'] = chars / 100;
    const left = Number(attribute(indent, 'leftChars'));
    if (Number.isFinite(left) && attribute(indent, 'leftChars') !== '')
      format['indentLeftChars'] = left / 100;
  }
  const outline = child(properties, 'outlineLvl');
  if (outline) {
    const level = Number(attribute(outline, 'val'));
    if (Number.isInteger(level) && level >= 0 && level <= 9) format['outlineLevel'] = level;
  }
  return format;
}

function stylePart(archive: OoxmlPackage): string | undefined {
  let part = 'word/styles.xml';
  if (archive.has('word/_rels/document.xml.rels')) {
    const relations = parseXml(archive.part('word/_rels/document.xml.rels'));
    for (const relation of directChildren(relations, PACKAGE_REL, 'Relationship')) {
      const type = attr(relation, 'Type') ?? '';
      if (!type.endsWith('/styles') || attr(relation, 'TargetMode') === 'External') continue;
      const target = attr(relation, 'Target') ?? '';
      if (target === '' || target.includes('\\')) continue;
      const resolved = target.startsWith('/')
        ? posix.normalize(target.slice(1))
        : posix.normalize(posix.join('word', target));
      if (resolved === '..' || resolved.startsWith('../')) continue;
      part = resolved;
      break;
    }
  }
  return archive.has(part) ? part : undefined;
}

function numberingPart(archive: OoxmlPackage): string | undefined {
  let part = 'word/numbering.xml';
  if (archive.has('word/_rels/document.xml.rels')) {
    const relations = parseXml(archive.part('word/_rels/document.xml.rels'));
    for (const relation of directChildren(relations, PACKAGE_REL, 'Relationship')) {
      const type = attr(relation, 'Type') ?? '';
      if (!type.endsWith('/numbering') || attr(relation, 'TargetMode') === 'External') continue;
      const target = attr(relation, 'Target') ?? '';
      if (target === '' || target.includes('\\')) continue;
      const resolved = target.startsWith('/')
        ? posix.normalize(target.slice(1))
        : posix.normalize(posix.join('word', target));
      if (resolved === '..' || resolved.startsWith('../')) continue;
      part = resolved;
      break;
    }
  }
  return archive.has(part) ? part : undefined;
}

function styleViews(
  archive: OoxmlPackage,
  blocks: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const part = stylePart(archive);
  if (!part) return [];
  const root = parseXml(archive.part(part));
  if (root.ns !== WORD || root.localName !== 'styles') return [];
  const definitions = new Map<string, XmlElement>();
  let defaultID = 'Normal';
  for (const style of directChildren(root, WORD, 'style')) {
    if (attribute(style, 'type') !== 'paragraph') continue;
    const id = attribute(style, 'styleId');
    if (!id) continue;
    definitions.set(id, style);
    if (attribute(style, 'default') === '1') defaultID = id;
  }
  const properties = (element: XmlElement): Record<string, unknown> => {
    return { ...paragraphFormat(child(element, 'pPr')), ...runFormat(element) };
  };
  const defaults: Record<string, unknown> = {};
  const docDefaults = child(root, 'docDefaults');
  if (docDefaults) {
    for (const group of docDefaults.children)
      if (group.kind === 'element') Object.assign(defaults, properties(group));
  }
  const resolve = (id: string, seen = new Set<string>()): Record<string, unknown> => {
    const definition = definitions.get(id);
    if (!definition || seen.has(id) || seen.size > 64) return { ...defaults };
    seen.add(id);
    const base = child(definition, 'basedOn');
    const inherited = base ? resolve(attribute(base, 'val'), seen) : { ...defaults };
    return { ...inherited, ...properties(definition) };
  };
  const catalog = [...definitions].map(([id, style]) => ({
    id,
    name: attribute(child(style, 'name') ?? style, 'val') || id,
    format: resolve(id),
    default: id === defaultID
  }));
  for (const block of blocks) {
    if (block['type'] === 'table') continue;
    const id = (block['style'] as string) || defaultID;
    block['style'] = id;
    block['format'] = { ...resolve(id), ...(block['format'] as Record<string, unknown>) };
    const level = (block['format'] as Record<string, unknown>)['outlineLevel'];
    if (level !== undefined) block['outlineLevel'] = level;
  }
  return catalog;
}

function paragraphView(
  paragraph: XmlElement,
  id: string,
  type: 'paragraph' | 'cell',
  linkUrls?: Map<XmlElement, string>,
  imageMedia?: Map<string, string>
): Record<string, unknown> {
  const text = wordText(paragraph);
  const props = child(paragraph, 'pPr');
  const style = props ? child(props, 'pStyle') : undefined;
  const runs = directChildren(paragraph, WORD, 'r')
    .map((run) => ({ text: wordText(run), format: runFormat(run) }))
    .filter((run) => run.text !== '');
  const firstRun = directChildren(paragraph, WORD, 'r')[0];
  const editable = editableParagraph(paragraph);
  const format = { ...paragraphFormat(props), ...(firstRun ? runFormat(firstRun) : {}) };
  const pageBreak = props ? child(props, 'pageBreakBefore') : undefined;
  const numbering = props ? child(props, 'numPr') : undefined;
  const numIdRef = numbering ? child(numbering, 'numId') : undefined;
  const levelRef = numbering ? child(numbering, 'ilvl') : undefined;
  const numId = numIdRef ? Number(attribute(numIdRef, 'val')) : NaN;
  const level = levelRef ? Number(attribute(levelRef, 'val')) : 0;
  // Scalar offsets, same semantics as setRunStyle ranges; a paragraph that
  // carries links is not plain-text editable, so offsets always address the
  // committed text.
  const links = linkedRangesOf(paragraph).map((range) => ({
    start: range.start,
    count: range.count,
    url: linkUrls ? (linkUrls.get(range.hyperlink) ?? '') : ''
  }));
  const images = inlineImagesOf(paragraph, imageMedia);
  return {
    blockId: id,
    type,
    text,
    style: style ? attribute(style, 'val') : '',
    editable,
    truncated: false,
    format,
    ...(format['outlineLevel'] === undefined ? {} : { outlineLevel: format['outlineLevel'] }),
    ...(pageBreak
      ? { pageBreakBefore: !['0', 'false', 'off'].includes(attribute(pageBreak, 'val')) }
      : {}),
    ...(Number.isInteger(numId) && numId > 0
      ? {
          numbering: {
            numId,
            level: Number.isInteger(level) && level >= 0 && level <= 8 ? level : 0
          }
        }
      : {}),
    ...(links.length > 0 ? { links } : {}),
    ...(images.length > 0 ? { images } : {}),
    ...(editable ? { runs } : {})
  };
}

/** Maps relationship ids of Type=image to their media part targets. */
function imageMediaMap(archive: OoxmlPackage): Map<string, string> {
  const map = new Map<string, string>();
  if (!archive.has('word/_rels/document.xml.rels')) return map;
  const relations = parseXml(archive.part('word/_rels/document.xml.rels'));
  if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships') return map;
  for (const relation of directChildren(relations, PACKAGE_REL, 'Relationship')) {
    const id = attr(relation, 'Id');
    if (id && attr(relation, 'Type') === IMAGE_REL_TYPE) {
      const target = attr(relation, 'Target') ?? '';
      map.set(id, posix.normalize(`word/${target}`));
    }
  }
  return map;
}

/** Inline pictures carried by a paragraph: extent (EMU), the docPr name and
 * the media part behind r:embed. Such paragraphs are never plain-text
 * editable (the drawing run fails simpleWordRun), so this is reading data. */
function inlineImagesOf(
  paragraph: XmlElement,
  imageMedia?: Map<string, string>
): Array<{ name: string; widthEmu: number; heightEmu: number; media: string }> {
  const images: Array<{ name: string; widthEmu: number; heightEmu: number; media: string }> = [];
  walkElements(paragraph, (node) => {
    if (node.ns !== DRAWING_WORDPROCESSING || node.localName !== 'inline') return;
    const extent = directChildren(node, DRAWING_WORDPROCESSING, 'extent')[0];
    const docPr = directChildren(node, DRAWING_WORDPROCESSING, 'docPr')[0];
    if (!extent || !docPr) return;
    const width = Number(attr(extent, 'cx'));
    const height = Number(attr(extent, 'cy'));
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return;
    let media = '';
    walkElements(node, (inner) => {
      if (media || inner.ns !== DRAWING_MAIN || inner.localName !== 'blip') return;
      const embed = attr(inner, 'embed', WORD_REL);
      if (embed && imageMedia) media = imageMedia.get(embed) ?? '';
    });
    images.push({
      name: attr(docPr, 'name') ?? '',
      widthEmu: width,
      heightEmu: height,
      media
    });
  });
  return images;
}

/** Word numbers list paragraphs through numbering.xml: paragraphs sharing a
 * numId form one continuous sequence, even across non-list paragraphs. The
 * view resolves each numId to bullet/decimal via its abstract definition and
 * assigns the running number; unknown formats are left unmarked. Each level
 * numbers separately, and returning to a shallower level restarts the deeper
 * counters, matching Word's multilevel sequences. */
function applyListViews(archive: OoxmlPackage, blocks: Array<Record<string, unknown>>): void {
  const part = numberingPart(archive);
  if (!part) return;
  const root = parseXml(archive.part(part));
  if (root.ns !== WORD || root.localName !== 'numbering') return;
  const abstractLevels = new Map<number, Map<number, { format: string; text: string }>>();
  for (const node of directChildren(root, WORD, 'abstractNum')) {
    const abstractId = Number(attribute(node, 'abstractNumId'));
    if (!Number.isInteger(abstractId)) continue;
    const levels = new Map<number, { format: string; text: string }>();
    for (const level of directChildren(node, WORD, 'lvl')) {
      const ilvl = Number(attribute(level, 'ilvl'));
      const format = level ? child(level, 'numFmt') : undefined;
      const value = format ? attribute(format, 'val') : undefined;
      const text = level ? child(level, 'lvlText') : undefined;
      if (Number.isInteger(ilvl) && value)
        levels.set(ilvl, { format: value, text: text ? (attribute(text, 'val') ?? '') : '' });
    }
    if (levels.size > 0) abstractLevels.set(abstractId, levels);
  }
  const kinds = new Map<number, 'bullet' | 'decimal'>();
  const numAbstract = new Map<number, number>();
  for (const node of directChildren(root, WORD, 'num')) {
    const numId = Number(attribute(node, 'numId'));
    const reference = child(node, 'abstractNumId');
    const abstractId = reference ? Number(attribute(reference, 'val')) : NaN;
    const levelZero = Number.isInteger(abstractId)
      ? abstractLevels.get(abstractId)?.get(0)
      : undefined;
    if (
      Number.isInteger(numId) &&
      Number.isInteger(abstractId) &&
      (levelZero?.format === 'bullet' || levelZero?.format === 'decimal')
    ) {
      kinds.set(numId, levelZero.format);
      numAbstract.set(numId, abstractId);
    }
  }
  if (kinds.size === 0) return;
  const counters = new Map<string, number>();
  for (const block of blocks) {
    const numbering = block['numbering'] as { numId: number; level: number } | undefined;
    if (!numbering) continue;
    delete block['numbering'];
    const kind = kinds.get(numbering.numId);
    if (!kind) continue;
    const count = (counters.get(`${numbering.numId}:${numbering.level}`) ?? 0) + 1;
    counters.set(`${numbering.numId}:${numbering.level}`, count);
    for (let deeper = numbering.level + 1; deeper <= 8; deeper += 1)
      counters.delete(`${numbering.numId}:${deeper}`);
    const definition = abstractLevels.get(numAbstract.get(numbering.numId) ?? NaN);
    const levelText = definition?.get(numbering.level)?.text ?? '';
    const marker =
      kind === 'bullet'
        ? levelText !== '' && !levelText.includes('%')
          ? levelText
          : '•'
        : `${count}.`;
    block['list'] =
      kind === 'bullet'
        ? { kind, marker, level: numbering.level }
        : { kind, marker, number: count, level: numbering.level };
  }
}

function pageLayout(body: XmlElement): Record<string, unknown> {
  const view: Record<string, unknown> = {
    pageSize: 'A4',
    orientation: 'portrait',
    widthPt: 595.3,
    heightPt: 841.9,
    marginTopPt: 72,
    marginBottomPt: 72,
    marginLeftPt: 90,
    marginRightPt: 90
  };
  const section = child(body, 'sectPr');
  if (!section) return view;
  const size = child(section, 'pgSz');
  if (size) {
    const width = Number(attribute(size, 'w'));
    const height = Number(attribute(size, 'h'));
    if (width > 0 && height > 0) {
      view['widthPt'] = width / 20;
      view['heightPt'] = height / 20;
      if (width > height) view['orientation'] = 'landscape';
      if (Math.min(width, height) === 12_240 && Math.max(width, height) === 15_840)
        view['pageSize'] = 'Letter';
      else if (Math.min(width, height) !== 11_906 || Math.max(width, height) !== 16_838)
        view['pageSize'] = 'custom';
    }
  }
  const margins = child(section, 'pgMar');
  if (margins) {
    for (const [key, name] of [
      ['marginTopPt', 'top'],
      ['marginBottomPt', 'bottom'],
      ['marginLeftPt', 'left'],
      ['marginRightPt', 'right']
    ] as const) {
      const value = Number(attribute(margins, name));
      if (Number.isFinite(value) && attribute(margins, name) !== '') view[key] = value / 20;
    }
  }
  return view;
}

function paragraphXml(text: string, style: string, index: number): string {
  const properties = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  const run =
    text === '' ? '' : `<w:r><w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r>`;
  return `<w:p w14:paraId="${index.toString(16).padStart(8, '0').toUpperCase()}">${properties}${run}</w:p>`;
}

function starterParagraphs(title: string, template: string): Array<[string, string]> {
  const paragraphs: Array<[string, string]> = [['Title', title]];
  if (template === 'report') {
    for (const heading of ['一、背景与目标', '二、主要进展', '三、风险与问题', '四、下一步计划']) {
      paragraphs.push(['Heading1', heading], ['', '']);
    }
  } else if (template === 'minutes') {
    paragraphs.push(['Normal', '会议时间：'], ['Normal', '会议地点：'], ['Normal', '参会人员：']);
    for (const heading of ['一、议题与讨论', '二、决议事项', '三、行动项与责任人']) {
      paragraphs.push(['Heading1', heading], ['', '']);
    }
  }
  return paragraphs;
}

function starterStyles(): string {
  const names = ['Normal', 'Title', 'Heading1', 'Heading2', 'Heading3'];
  const halfPoints: Record<string, number> = {
    Normal: 21,
    Title: 56,
    Heading1: 40,
    Heading2: 32,
    Heading3: 28
  };
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${WORD}">` +
    names
      .map(
        (name) =>
          `<w:style w:type="paragraph" w:styleId="${name}"${name === 'Normal' ? ' w:default="1"' : ''}>` +
          `<w:name w:val="${name}"/>${name === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}` +
          `<w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160"/>` +
          (name.startsWith('Heading')
            ? `<w:outlineLvl w:val="${Number(name.slice(-1)) - 1}"/>`
            : '') +
          `</w:pPr><w:rPr><w:sz w:val="${halfPoints[name]}"/>` +
          (name === 'Normal' ? '<w:rFonts w:eastAsia="宋体"/>' : '<w:b w:val="1"/>') +
          '</w:rPr></w:style>'
      )
      .join('') +
    '</w:styles>'
  );
}

function builtInStyle(name: string, prefix: string): string {
  const element = (local: string): string => xmlName(prefix, local);
  if (name === 'Hyperlink')
    return (
      `<${element('style')} w:type="character" w:styleId="Hyperlink">` +
      `<${element('name')} w:val="Hyperlink"/><${element('uiPriority')} w:val="99"/>` +
      `<${element('rPr')}><${element('color')} w:val="0563C1"/>` +
      `<${element('u')} w:val="single"/></${element('rPr')}>` +
      `</${element('style')}>`
    );
  const sizes: Record<string, number> = {
    Normal: 21,
    Title: 56,
    Heading1: 40,
    Heading2: 32,
    Heading3: 28,
    Heading4: 26,
    Heading5: 24,
    Heading6: 22,
    Quote: 24,
    ListParagraph: 24,
    Caption: 20
  };
  const size = sizes[name];
  if (!size) throw new OfficeError('operationInvalid', `Word style ${name} is not defined.`);
  const heading = /^Heading[1-6]$/.test(name);
  const outline = heading
    ? `<${element('outlineLvl')} w:val="${Number(name.slice(-1)) - 1}"/>`
    : '';
  const indent =
    name === 'ListParagraph' || name === 'Quote'
      ? `<${element('ind')} w:left="720"${name === 'Quote' ? ' w:right="720"' : ''}/>`
      : '';
  const fonts = name === 'Normal' ? `<${element('rFonts')} w:eastAsia="宋体"/>` : '';
  const bold =
    name !== 'Normal' && name !== 'ListParagraph' && name !== 'Caption'
      ? `<${element('b')} w:val="1"/>`
      : '';
  const italic = name === 'Quote' ? `<${element('i')} w:val="1"/>` : '';
  const color = name === 'Normal' ? '000000' : name === 'Quote' ? '5E7288' : '';
  return (
    `<${element('style')} w:type="paragraph" w:styleId="${name}"${name === 'Normal' ? ' w:default="1"' : ''}>` +
    `<${element('name')} w:val="${name}"/>` +
    (name === 'Normal' ? '' : `<${element('basedOn')} w:val="Normal"/>`) +
    `<${element('next')} w:val="Normal"/><${element('qFormat')}/>` +
    `<${element('pPr')}><${element('spacing')} w:after="160"/>${indent}${outline}</${element('pPr')}>` +
    `<${element('rPr')}>${fonts}${bold}${italic}` +
    (color ? `<${element('color')} w:val="${color}"/>` : '') +
    `<${element('sz')} w:val="${size}"/><${element('szCs')} w:val="${size}"/></${element('rPr')}>` +
    `</${element('style')}>`
  );
}

function appendXmlChild(part: Uint8Array, root: XmlElement, markup: string): Uint8Array {
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (part[root.openEnd - 2] === 47)
    return applyBytePatches(part, [
      {
        start: root.openEnd - 2,
        end: root.openEnd,
        bytes: encode(`>${markup}</${root.rawName}>`)
      }
    ]);
  return applyBytePatches(part, [
    { start: root.closeStart, end: root.closeStart, bytes: encode(markup) }
  ]);
}

function ensureDocxStyles(content: Uint8Array, requested: string[]): Uint8Array {
  if (requested.length === 0) return content;
  const archive = new OoxmlPackage(content);
  let partName = 'word/styles.xml';
  let relationFound = false;
  let relationsPart: Uint8Array | undefined;
  if (archive.has('word/_rels/document.xml.rels')) {
    relationsPart = archive.part('word/_rels/document.xml.rels');
    const relations = parseXml(relationsPart);
    if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships')
      throw new OfficeError('packageInvalid', 'Word relationships are invalid.');
    for (const relation of directChildren(relations, PACKAGE_REL, 'Relationship')) {
      if (attr(relation, 'Type') !== STYLES_REL) continue;
      const target = attr(relation, 'Target') ?? '';
      if (
        relationFound ||
        attr(relation, 'TargetMode') === 'External' ||
        target === '' ||
        /[\\:?#]/.test(target)
      )
        throw new OfficeError('packageInvalid', 'Word styles relationship is unsafe.');
      relationFound = true;
      partName = target.startsWith('/')
        ? posix.normalize(target.slice(1))
        : posix.normalize(posix.join('word', target));
      if (partName === '..' || partName.startsWith('../') || !archive.has(partName))
        throw new OfficeError('packageInvalid', 'Word styles part is missing or unsafe.');
    }
  }
  let stylesPart: Uint8Array;
  if (archive.has(partName)) {
    stylesPart = archive.part(partName);
    let root = parseXml(stylesPart);
    if (root.ns !== WORD || root.localName !== 'styles')
      throw new OfficeError('packageInvalid', 'Word styles root is invalid.');
    const namespace = root.attrs.find((item) => item.rawName === 'xmlns:w');
    if (namespace && namespace.value !== WORD)
      throw new OfficeError('packageInvalid', 'Word style namespace is invalid.');
    if (!namespace) {
      const offset = insertionOffset(stylesPart, root);
      stylesPart = applyBytePatches(stylesPart, [
        {
          start: offset,
          end: offset,
          bytes: new TextEncoder().encode(` xmlns:w="${WORD}"`)
        }
      ]);
      root = parseXml(stylesPart);
    }
    const existing = new Set(
      directChildren(root, WORD, 'style').map((style) => attribute(style, 'styleId'))
    );
    const missing = new Set(requested.filter((name) => !existing.has(name)));
    if (missing.size > 0 && !existing.has('Normal')) missing.add('Normal');
    if (missing.size > 0) {
      const definitions = [...missing]
        .sort((left, right) =>
          left === 'Normal' ? -1 : right === 'Normal' ? 1 : left.localeCompare(right)
        )
        .map((name) => builtInStyle(name, root.prefix))
        .join('');
      stylesPart = appendXmlChild(stylesPart, root, definitions);
    }
  } else {
    const names = new Set([...requested, 'Normal']);
    const definitions = [...names]
      .sort((left, right) =>
        left === 'Normal' ? -1 : right === 'Normal' ? 1 : left.localeCompare(right)
      )
      .map((name) => builtInStyle(name, 'w'))
      .join('');
    stylesPart = new TextEncoder().encode(`<w:styles xmlns:w="${WORD}">${definitions}</w:styles>`);
  }
  if (!archive.has('[Content_Types].xml'))
    throw new OfficeError('packageInvalid', 'Word content types part is missing.');
  let typesPart = archive.part('[Content_Types].xml');
  const types = parseXml(typesPart);
  if (types.ns !== CONTENT_TYPES || types.localName !== 'Types')
    throw new OfficeError('packageInvalid', 'Word content types root is invalid.');
  const hasOverride = directChildren(types, CONTENT_TYPES, 'Override').some(
    (override) => attr(override, 'PartName') === `/${partName}`
  );
  if (!hasOverride)
    typesPart = appendXmlChild(
      typesPart,
      types,
      `<${xmlName(types.prefix, 'Override')} PartName="/${partName}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>`
    );
  if (!relationsPart)
    relationsPart = new TextEncoder().encode(`<Relationships xmlns="${PACKAGE_REL}"/>`);
  if (!relationFound) {
    const relations = parseXml(relationsPart);
    const used = new Set(
      directChildren(relations, PACKAGE_REL, 'Relationship').map((relation) => attr(relation, 'Id'))
    );
    let index = 1;
    while (used.has(`rIdOfficeStyles${index}`)) index += 1;
    relationsPart = appendXmlChild(
      relationsPart,
      relations,
      `<${xmlName(relations.prefix, 'Relationship')} Id="rIdOfficeStyles${index}" Type="${STYLES_REL}" Target="${posix.relative('word', partName)}"/>`
    );
  }
  return archive.replaceParts({
    [partName]: stylesPart,
    '[Content_Types].xml': typesPart,
    'word/_rels/document.xml.rels': relationsPart
  });
}

interface NumberingIds {
  bullet: number;
  decimal: number;
}

const NUMBERING_REL = `${WORD_REL}/numbering`;
const NUMBERING_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';

/** Bullet glyphs cycle through Word's default multilevel set. */
const BULLET_LEVEL_TEXT = ['•', '◦', '▪'];

/** Deepest level referenced by this transaction's list commands of one kind;
 * -1 when the kind is not written at all. */
function listWants(commands: WordCommand[], kind: 'bullet' | 'decimal'): number {
  let max = -1;
  for (const command of commands) {
    if (command.type === 'setParagraphList' && command.list === kind)
      max = Math.max(max, command.level ?? 0);
  }
  return max;
}

/** Ensures word/numbering.xml defines one shared decimal and one shared
 * bullet sequence (paragraphs sharing a numId number continuously, as in
 * Word) and returns the numIds to reference. Definitions cover all nine
 * levels (ilvl 0–8) with per-level indents so multilevel writes reference a
 * fully-defined sequence. An existing sequence of the wanted kind is reused
 * only when it defines every requested level — imported level-0-only
 * definitions stay untouched and a fresh full definition is allocated
 * instead; other formats are never modified. */
function ensureDocxNumbering(
  content: Uint8Array,
  wants: { bullet: number; decimal: number }
): { content: Uint8Array; ids: NumberingIds } {
  if (wants.bullet < 0 && wants.decimal < 0) return { content, ids: { bullet: 0, decimal: 0 } };
  const encoder = new TextEncoder();
  const partName = numberingPart(new OoxmlPackage(content)) ?? 'word/numbering.xml';
  const archive = new OoxmlPackage(content);
  const exists = archive.has(partName);
  let numberingPartBytes = exists
    ? archive.part(partName)
    : encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${WORD}"></w:numbering>`
      );
  const root = parseXml(numberingPartBytes);
  if (root.ns !== WORD || root.localName !== 'numbering')
    throw new OfficeError('packageInvalid', 'Word numbering part root is invalid.');
  const abstractFormat = new Map<number, string>();
  const coveredLevels = new Map<number, Set<number>>();
  const usedAbstract = new Set<number>();
  for (const node of directChildren(root, WORD, 'abstractNum')) {
    const abstractId = Number(attribute(node, 'abstractNumId'));
    const levels = directChildren(node, WORD, 'lvl');
    const levelZero = levels.find((entry) => attribute(entry, 'ilvl') === '0');
    const format = levelZero ? child(levelZero, 'numFmt') : undefined;
    const value = format ? attribute(format, 'val') : undefined;
    if (!Number.isInteger(abstractId)) continue;
    usedAbstract.add(abstractId);
    if (value === 'bullet' || value === 'decimal') {
      abstractFormat.set(abstractId, value);
      coveredLevels.set(
        abstractId,
        new Set(levels.map((entry) => Number(attribute(entry, 'ilvl'))).filter(Number.isInteger))
      );
    }
  }
  const abstractOfNum = new Map<number, number>();
  const usedNum = new Set<number>();
  for (const node of directChildren(root, WORD, 'num')) {
    const numId = Number(attribute(node, 'numId'));
    const reference = child(node, 'abstractNumId');
    const abstractId = reference ? Number(attribute(reference, 'val')) : NaN;
    if (!Number.isInteger(numId)) continue;
    usedNum.add(numId);
    if (Number.isInteger(abstractId)) abstractOfNum.set(numId, abstractId);
  }
  const ids: NumberingIds = { bullet: 0, decimal: 0 };
  let append = '';
  for (const kind of ['decimal', 'bullet'] as const) {
    const maxLevel = wants[kind];
    if (maxLevel < 0) continue;
    const existing = [...abstractOfNum.entries()].find(([, abstractId]) => {
      if (abstractFormat.get(abstractId) !== kind) return false;
      const covered = coveredLevels.get(abstractId);
      // Reuse only sequences that define every level this write references.
      for (let level = 0; level <= maxLevel; level += 1) if (!covered?.has(level)) return false;
      return true;
    });
    if (existing) {
      ids[kind] = existing[0];
      continue;
    }
    let abstractId = 1;
    while (usedAbstract.has(abstractId)) abstractId += 1;
    usedAbstract.add(abstractId);
    let numId = 1;
    while (usedNum.has(numId)) numId += 1;
    usedNum.add(numId);
    let levelsMarkup = '';
    for (let level = 0; level <= 8; level += 1) {
      levelsMarkup +=
        `<w:lvl w:ilvl="${level}"><w:start w:val="1"/>` +
        `<w:numFmt w:val="${kind}"/>` +
        `<w:lvlText w:val="${
          kind === 'decimal' ? `%${level + 1}.` : BULLET_LEVEL_TEXT[level % 3]!
        }"/>` +
        '<w:lvlJc w:val="left"/>' +
        `<w:pPr><w:ind w:left="${(level + 1) * 720}" w:hanging="360"/></w:pPr>` +
        '</w:lvl>';
    }
    append +=
      `<w:abstractNum w:abstractNumId="${abstractId}">` +
      levelsMarkup +
      '</w:abstractNum>' +
      `<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstractId}"/></w:num>`;
    ids[kind] = numId;
  }
  if (append) numberingPartBytes = appendXmlChild(numberingPartBytes, root, append);
  if (exists && !append) return { content, ids };
  let typesPart = archive.has('[Content_Types].xml')
    ? archive.part('[Content_Types].xml')
    : encoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '</Types>'
      );
  const types = parseXml(typesPart);
  if (types.ns !== CONTENT_TYPES || types.localName !== 'Types')
    throw new OfficeError('packageInvalid', 'Word content types root is invalid.');
  if (
    !directChildren(types, CONTENT_TYPES, 'Override').some(
      (override) => attr(override, 'PartName') === `/${partName}`
    )
  )
    typesPart = appendXmlChild(
      typesPart,
      types,
      `<${xmlName(types.prefix, 'Override')} PartName="/${partName}" ContentType="${NUMBERING_CONTENT_TYPE}"/>`
    );
  let relationsPart = archive.has('word/_rels/document.xml.rels')
    ? archive.part('word/_rels/document.xml.rels')
    : encoder.encode(`<Relationships xmlns="${PACKAGE_REL}"/>`);
  const relations = parseXml(relationsPart);
  if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships')
    throw new OfficeError('packageInvalid', 'Word relationships are invalid.');
  const target = posix.relative('word', partName);
  if (
    !directChildren(relations, PACKAGE_REL, 'Relationship').some(
      (relation) => attr(relation, 'Type') === NUMBERING_REL && attr(relation, 'Target') === target
    )
  )
    relationsPart = appendXmlChild(
      relationsPart,
      relations,
      `<${xmlName(relations.prefix, 'Relationship')} Id="rIdOfficeNumbering1" Type="${NUMBERING_REL}" Target="${target}"/>`
    );
  return {
    content: archive.replaceParts({
      [partName]: numberingPartBytes,
      '[Content_Types].xml': typesPart,
      'word/_rels/document.xml.rels': relationsPart
    }),
    ids
  };
}

const HYPERLINK_REL_TYPE = `${WORD_REL}/hyperlink`;

/** Adds one external hyperlink relationship per requested URL to the
 * document rels part, allocating fresh rIdOfficeLinkN ids that skip every
 * existing id. Returns the updated package plus the id for each URL, in
 * request order. URLs were scheme-checked before this point; escapeXmlText
 * keeps them attribute-safe (& in query strings becomes &amp;). */
function ensureHyperlinkRels(
  content: Uint8Array,
  urls: string[]
): { content: Uint8Array; ids: string[] } {
  if (urls.length === 0) return { content, ids: [] };
  const encoder = new TextEncoder();
  const archive = new OoxmlPackage(content);
  let relationsPart = archive.has('word/_rels/document.xml.rels')
    ? archive.part('word/_rels/document.xml.rels')
    : encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PACKAGE_REL}"/>`
      );
  const relations = parseXml(relationsPart);
  if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships')
    throw new OfficeError('packageInvalid', 'Word relationships are invalid.');
  const usedIds = new Set(
    directChildren(relations, PACKAGE_REL, 'Relationship')
      .map((relation) => attr(relation, 'Id'))
      .filter((id): id is string => typeof id === 'string')
  );
  const ids: string[] = [];
  let append = '';
  for (const url of urls) {
    let serial = 1;
    let id = `rIdOfficeLink${serial}`;
    while (usedIds.has(id)) {
      serial += 1;
      id = `rIdOfficeLink${serial}`;
    }
    usedIds.add(id);
    ids.push(id);
    append +=
      `<${xmlName(relations.prefix, 'Relationship')} Id="${id}" Type="${HYPERLINK_REL_TYPE}" ` +
      `Target="${escapeXmlText(url)}" TargetMode="External"/>`;
  }
  if (append) relationsPart = appendXmlChild(relationsPart, relations, append);
  return {
    content: archive.replaceParts({ 'word/_rels/document.xml.rels': relationsPart }),
    ids
  };
}

/** Maps each hyperlink element in the document part to its external target,
 * resolved through the document rels part. Walks the SAME parsed root the
 * block views use — the map is keyed by element identity. Hyperlinks without
 * a usable external relationship are not mapped and render as plain text. */
function hyperlinkUrlMap(archive: OoxmlPackage, root: XmlElement): Map<XmlElement, string> {
  const map = new Map<XmlElement, string>();
  if (!archive.has('word/_rels/document.xml.rels')) return map;
  const relations = parseXml(archive.part('word/_rels/document.xml.rels'));
  if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships') return map;
  const targets = new Map<string, string>();
  for (const relation of directChildren(relations, PACKAGE_REL, 'Relationship')) {
    const id = attr(relation, 'Id');
    if (
      id &&
      attr(relation, 'Type') === HYPERLINK_REL_TYPE &&
      attr(relation, 'TargetMode') === 'External'
    )
      targets.set(id, attr(relation, 'Target') ?? '');
  }
  if (targets.size === 0) return map;
  walkElements(root, (node) => {
    if (node.ns === WORD && node.localName === 'hyperlink') {
      const id = attr(node, 'id', WORD_REL);
      const url = id ? targets.get(id) : undefined;
      if (url !== undefined) map.set(node, url);
    }
  });
  return map;
}

const IMAGE_REL_TYPE = `${WORD_REL}/image`;
const HEADER_REL_TYPE = `${WORD_REL}/header`;
const FOOTER_REL_TYPE = `${WORD_REL}/footer`;
const PAGE_DECORATION_CONTENT_TYPES: Record<'header' | 'footer', string> = {
  header: 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml',
  footer: 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml'
};
const SETTINGS_REL_TYPE = `${WORD_REL}/settings`;
const SETTINGS_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml';

export interface PageDecorationSpec {
  text?: string;
  align?: 'left' | 'center' | 'right';
  pageNumbers?: boolean;
}

export interface PageDecorationCommand {
  type: 'setPageDecorations';
  header?: PageDecorationSpec | null;
  footer?: PageDecorationSpec | null;
  /** First-page header/footer (w:type="first"); rendered on page 1 only
   *  while differentFirstPage is on. */
  firstHeader?: PageDecorationSpec | null;
  firstFooter?: PageDecorationSpec | null;
  /** Even-page header/footer (w:type="even"); rendered on even-numbered
   *  pages only while evenAndOddHeaders is on. */
  evenHeader?: PageDecorationSpec | null;
  evenFooter?: PageDecorationSpec | null;
  /** <w:titlePg/> in sectPr: page 1 uses the first references (blank when
   *  absent) instead of the default ones. */
  differentFirstPage?: boolean;
  /** <w:evenAndOddHeaders/> in settings.xml: even-numbered pages use the
   *  even references (blank when absent) instead of the default ones. */
  evenAndOddHeaders?: boolean;
}

/** Builds the standalone header/footer part for one decoration spec. The
 * paragraph carries the literal text first and Word's simple PAGE field
 * after it; an all-empty spec yields an empty paragraph so a reference can
 * exist without content. */
function pageDecorationPart(kind: 'header' | 'footer', spec: PageDecorationSpec): Uint8Array {
  const root = kind === 'header' ? 'hdr' : 'ftr';
  const runs: string[] = [];
  if (spec.text !== undefined && spec.text !== '')
    runs.push(`<w:r><w:t xml:space="preserve">${escapeXmlText(spec.text)}</w:t></w:r>`);
  if (spec.pageNumbers)
    runs.push('<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>');
  const properties = spec.align !== undefined ? `<w:pPr><w:jc w:val="${spec.align}"/></w:pPr>` : '';
  return new TextEncoder().encode(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:${root} xmlns:w="${WORD}" xmlns:r="${WORD_REL}">` +
      `<w:p>${properties}${runs.join('')}</w:p>` +
      `</w:${root}>`
  );
}

type DecorationVariant = 'default' | 'first' | 'even';

/** Resolves the part a headerReference/footerReference of one variant
 *  (default | first | even) points at, through the document rels. Returns
 *  null when no such reference or no usable relationship exists. */
function decorationPartOf(
  archive: OoxmlPackage,
  section: XmlElement,
  kind: 'header' | 'footer',
  variant: DecorationVariant = 'default'
): { part: string; refElement: XmlElement } | null {
  const reference = directChildren(
    section,
    WORD,
    kind === 'header' ? 'headerReference' : 'footerReference'
  ).find((node) => attr(node, 'type', WORD) === variant);
  if (!reference) return null;
  const relId = attr(reference, 'id', WORD_REL);
  if (!relId || !archive.has('word/_rels/document.xml.rels')) return null;
  const relations = parseXml(archive.part('word/_rels/document.xml.rels'));
  if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships') return null;
  const relation = directChildren(relations, PACKAGE_REL, 'Relationship').find(
    (node) => attr(node, 'Id') === relId
  );
  const target = relation ? attr(relation, 'Target') : undefined;
  if (!target) return null;
  const part = target.startsWith('/') ? target.slice(1) : posix.join('word', target);
  return archive.has(part) ? { part, refElement: reference } : null;
}

/** Parses document.xml and returns the body-level sectPr, creating the A4
 *  skeleton (pgSz + pgMar) when the document has none. Offsets in the
 *  returned section refer to the returned part. */
function ensureSection(documentPart: Uint8Array): { part: Uint8Array; section: XmlElement } {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const existing = child(body, 'sectPr');
  if (existing) return { part: documentPart, section: existing };
  const sectionName = xmlName(body.prefix, 'sectPr');
  const withSection = insertAt(
    documentPart,
    body,
    undefined,
    `<${sectionName}><w:pgSz w:w="11906" w:h="16838"/>` +
      '<w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/></w:sectPr>'
  );
  const section = child(child(parseXml(withSection), 'body')!, 'sectPr');
  if (!section) throw new OfficeError('packageInvalid', 'Word document has no section.');
  return { part: withSection, section };
}

/** CT_SectPr places titlePg after cols/vAlign and before these elements, so a
 *  new titlePg inserts before the first of them (or at the section close). */
const AFTER_TITLE_PG = [
  'textDirection',
  'bidi',
  'rtlGutter',
  'docGrid',
  'printerSettings',
  'sectPrChange'
] as const;

/** Toggles <w:titlePg/> in sectPr: with it, page 1 renders the first
 *  header/footer references instead of the default ones (blank when no first
 *  reference exists — Word semantics, content is never invented). */
function applyDifferentFirstPage(content: Uint8Array, enabled: boolean): Uint8Array {
  const archive = new OoxmlPackage(content);
  const ensured = ensureSection(archive.part('word/document.xml'));
  const { section } = ensured;
  const encoder = new TextEncoder();
  const existing = directChildren(section, WORD, 'titlePg')[0];
  if (enabled === Boolean(existing)) return content;
  if (!enabled) {
    const stripped = applyBytePatches(ensured.part, [
      { start: existing!.start, end: existing!.end, bytes: new Uint8Array(0) }
    ]);
    return archive.replace('word/document.xml', stripped);
  }
  const later = AFTER_TITLE_PG.map((name) => directChildren(section, WORD, name)[0])
    .filter((node): node is XmlElement => node !== undefined)
    .sort((left, right) => left.start - right.start)[0];
  const position = later ? later.start : section.closeStart;
  const withTitle = applyBytePatches(ensured.part, [
    {
      start: position,
      end: position,
      bytes: encoder.encode(`<${xmlName(section.prefix, 'titlePg')}/>`)
    }
  ]);
  return archive.replace('word/document.xml', withTitle);
}

/** Resolves the settings part through the document rels (Word's own layout),
 *  falling back to the conventional part name when a minimal producer wrote
 *  the part without a relationship. Returns null when the package has none. */
function settingsPartOf(archive: OoxmlPackage): string | null {
  if (archive.has('word/_rels/document.xml.rels')) {
    const relations = parseXml(archive.part('word/_rels/document.xml.rels'));
    if (relations.ns === PACKAGE_REL && relations.localName === 'Relationships') {
      const relation = directChildren(relations, PACKAGE_REL, 'Relationship').find(
        (node) => attr(node, 'Type') === SETTINGS_REL_TYPE
      );
      const target = relation ? attr(relation, 'Target') : undefined;
      if (target) {
        const part = target.startsWith('/') ? target.slice(1) : posix.join('word', target);
        if (archive.has(part)) return part;
      }
    }
  }
  return archive.has('word/settings.xml') ? 'word/settings.xml' : null;
}

/** CT_Settings places evenAndOddHeaders after defaultTableStyle and before
 *  these elements, so a new toggle inserts before the first of them (or at
 *  the settings close). */
const AFTER_EVEN_ODD = [
  'bookFoldRevPrinting',
  'bookFoldPrinting',
  'bookFoldPrintingSheets',
  'drawingGridHorizontalSpacing',
  'drawingGridVerticalSpacing',
  'displayHorizontalDrawingGridEvery',
  'displayVerticalDrawingGridEvery',
  'doNotUseMarginsForDrawingGridOrigin',
  'drawingGridHorizontalOrigin',
  'drawingGridVerticalOrigin',
  'doNotShadeFormData',
  'noPunctuationKerning',
  'characterSpacingControl',
  'printTwoOnOne',
  'strictFirstAndLastChars',
  'noLineBreaksAfter',
  'noLineBreaksBefore',
  'savePreviewPicture',
  'doNotValidateAgainstSchema',
  'saveInvalidXml',
  'ignoreMixedContent',
  'alwaysShowPlaceholderText',
  'doNotDemarcateInvalidXml',
  'saveXmlDataOnly',
  'useXSLTWhenSaving',
  'saveThroughXslt',
  'showXMLTags',
  'alwaysMergeEmptyNamespace',
  'updateFields',
  'hdrShapeDefaults',
  'footnotePr',
  'endnotePr',
  'compat',
  'rsids',
  'themeFontLang',
  'clrSchemeMapping',
  'doNotIncludeSubdocsInStats',
  'doNotAutoCompressPictures',
  'forceUpgrade',
  'captions',
  'readModeInkLockDown',
  'smartTagType',
  'decimalSymbol',
  'listSeparator'
] as const;

/** Toggles <w:evenAndOddHeaders/> in settings.xml — a document-level switch,
 *  unlike the section-level titlePg. With it, even-numbered pages render the
 *  even header/footer references instead of the default ones (blank when no
 *  even reference exists). Turning it off keeps every even part and
 *  reference. A package without settings.xml lazily gains the part plus its
 *  relationship and Content-Types override. */
function applyEvenAndOddHeaders(content: Uint8Array, enabled: boolean): Uint8Array {
  const encoder = new TextEncoder();
  const archive = new OoxmlPackage(content);
  const settingsPartName = settingsPartOf(archive);
  if (!settingsPartName) {
    if (!enabled) return content;
    let relationsPart = archive.has('word/_rels/document.xml.rels')
      ? archive.part('word/_rels/document.xml.rels')
      : encoder.encode(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PACKAGE_REL}"/>`
        );
    const relations = parseXml(relationsPart);
    if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships')
      throw new OfficeError('packageInvalid', 'Word relationships are invalid.');
    const usedIds = new Set(
      directChildren(relations, PACKAGE_REL, 'Relationship')
        .map((relation) => attr(relation, 'Id'))
        .filter((id): id is string => typeof id === 'string')
    );
    let idSerial = 1;
    let relId = `rIdOfficeSettings${idSerial}`;
    while (usedIds.has(relId)) {
      idSerial += 1;
      relId = `rIdOfficeSettings${idSerial}`;
    }
    relationsPart = appendXmlChild(
      relationsPart,
      relations,
      `<${xmlName(relations.prefix, 'Relationship')} Id="${relId}" ` +
        `Type="${SETTINGS_REL_TYPE}" Target="settings.xml"/>`
    );
    let typesPart = archive.has('[Content_Types].xml')
      ? archive.part('[Content_Types].xml')
      : encoder.encode(
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
            '<Default Extension="xml" ContentType="application/xml"/>' +
            '</Types>'
        );
    const types = parseXml(typesPart);
    if (types.ns !== CONTENT_TYPES || types.localName !== 'Types')
      throw new OfficeError('packageInvalid', 'Word content types root is invalid.');
    if (
      !directChildren(types, CONTENT_TYPES, 'Override').some(
        (entry) => attr(entry, 'PartName') === '/word/settings.xml'
      )
    )
      typesPart = appendXmlChild(
        typesPart,
        types,
        `<${xmlName(types.prefix, 'Override')} PartName="/word/settings.xml" ` +
          `ContentType="${SETTINGS_CONTENT_TYPE}"/>`
      );
    return archive.replaceParts({
      'word/settings.xml': encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<w:settings xmlns:w="${WORD}"><w:evenAndOddHeaders/></w:settings>`
      ),
      'word/_rels/document.xml.rels': relationsPart,
      '[Content_Types].xml': typesPart
    });
  }
  const settingsRoot = parseXml(archive.part(settingsPartName));
  if (settingsRoot.ns !== WORD || settingsRoot.localName !== 'settings')
    throw new OfficeError('packageInvalid', 'Word settings part is invalid.');
  const existing = directChildren(settingsRoot, WORD, 'evenAndOddHeaders')[0];
  if (enabled === Boolean(existing)) return content;
  if (!enabled) {
    const stripped = applyBytePatches(archive.part(settingsPartName), [
      { start: existing!.start, end: existing!.end, bytes: new Uint8Array(0) }
    ]);
    return archive.replace(settingsPartName, stripped);
  }
  const later = AFTER_EVEN_ODD.map((name) => directChildren(settingsRoot, WORD, name)[0])
    .filter((node): node is XmlElement => node !== undefined)
    .sort((left, right) => left.start - right.start)[0];
  const position = later ? later.start : settingsRoot.closeStart;
  const withToggle = applyBytePatches(archive.part(settingsPartName), [
    {
      start: position,
      end: position,
      bytes: encoder.encode(`<${xmlName(settingsRoot.prefix, 'evenAndOddHeaders')}/>`)
    }
  ]);
  return archive.replace(settingsPartName, withToggle);
}

/** One setPageDecorations application over the whole package: rewriting an
 * existing reference of the same variant replaces its part in place (stable
 * identity); null removes the reference and leaves the part as harmless
 * orphan; a new reference lazily allocates part + relationship +
 * Content-Types override and must be the first sectPr child (CT_SectPr
 * order). */
function applyPageDecoration(
  content: Uint8Array,
  kind: 'header' | 'footer',
  spec: PageDecorationSpec | null,
  variant: DecorationVariant = 'default'
): Uint8Array {
  const encoder = new TextEncoder();
  const archive = new OoxmlPackage(content);
  let documentPart = archive.part('word/document.xml');
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const section = child(body, 'sectPr');
  const existing = section ? decorationPartOf(archive, section, kind, variant) : null;
  if (spec === null) {
    if (!existing) return content;
    documentPart = applyBytePatches(documentPart, [
      { start: existing.refElement.start, end: existing.refElement.end, bytes: new Uint8Array(0) }
    ]);
    return archive.replace('word/document.xml', documentPart);
  }
  if (existing) return archive.replace(existing.part, pageDecorationPart(kind, spec));
  if (!section) documentPart = ensureSection(documentPart).part;
  const serials = archive
    .names()
    .map((name) =>
      name.match(new RegExp(`^word/(?:${kind === 'header' ? 'header' : 'footer'})(\\d+)\\.xml$`))
    )
    .filter((match): match is RegExpMatchArray => match !== null)
    .map((match) => Number(match[1]));
  let serial = 1;
  while (serials.includes(serial)) serial += 1;
  const partName = `word/${kind === 'header' ? 'header' : 'footer'}${serial}.xml`;
  let relationsPart = archive.has('word/_rels/document.xml.rels')
    ? archive.part('word/_rels/document.xml.rels')
    : encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PACKAGE_REL}"/>`
      );
  const relations = parseXml(relationsPart);
  if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships')
    throw new OfficeError('packageInvalid', 'Word relationships are invalid.');
  const usedIds = new Set(
    directChildren(relations, PACKAGE_REL, 'Relationship')
      .map((relation) => attr(relation, 'Id'))
      .filter((id): id is string => typeof id === 'string')
  );
  let idSerial = 1;
  let relId = `rIdOffice${kind === 'header' ? 'Header' : 'Footer'}${idSerial}`;
  while (usedIds.has(relId)) {
    idSerial += 1;
    relId = `rIdOffice${kind === 'header' ? 'Header' : 'Footer'}${idSerial}`;
  }
  usedIds.add(relId);
  relationsPart = appendXmlChild(
    relationsPart,
    relations,
    `<${xmlName(relations.prefix, 'Relationship')} Id="${relId}" ` +
      `Type="${kind === 'header' ? HEADER_REL_TYPE : FOOTER_REL_TYPE}" ` +
      `Target="${posix.relative('word', partName)}"/>`
  );
  let typesPart = archive.has('[Content_Types].xml')
    ? archive.part('[Content_Types].xml')
    : encoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '</Types>'
      );
  const types = parseXml(typesPart);
  if (types.ns !== CONTENT_TYPES || types.localName !== 'Types')
    throw new OfficeError('packageInvalid', 'Word content types root is invalid.');
  if (
    !directChildren(types, CONTENT_TYPES, 'Override').some(
      (entry) => attr(entry, 'PartName') === `/${partName}`
    )
  )
    typesPart = appendXmlChild(
      typesPart,
      types,
      `<${xmlName(types.prefix, 'Override')} PartName="/${partName}" ` +
        `ContentType="${PAGE_DECORATION_CONTENT_TYPES[kind]}"/>`
    );
  const namespaced = relationshipPrefix(documentPart, parseXml(documentPart));
  // The xmlns:r declaration shifts every offset after the root start tag, so
  // the insertion point must come from a fresh parse of the patched part.
  const shifted = child(child(parseXml(namespaced.part), 'body')!, 'sectPr');
  if (!shifted) throw new OfficeError('packageInvalid', 'Word document has no section.');
  const referenceName = xmlName(
    shifted.prefix,
    kind === 'header' ? 'headerReference' : 'footerReference'
  );
  const withReference = applyBytePatches(namespaced.part, [
    {
      start: shifted.openEnd,
      end: shifted.openEnd,
      bytes: encoder.encode(
        `<${referenceName} ${namespaced.prefix}:id="${relId}" w:type="${variant}"/>`
      )
    }
  ]);
  return archive.replaceParts({
    'word/document.xml': withReference,
    'word/_rels/document.xml.rels': relationsPart,
    '[Content_Types].xml': typesPart,
    [partName]: pageDecorationPart(kind, spec)
  });
}

function applyPageDecorations(
  content: Uint8Array,
  commands: Array<Extract<PageDecorationCommand, { type: 'setPageDecorations' }>>
): Uint8Array {
  let updated = content;
  for (const command of commands) {
    // Both toggles first: every later step re-parses the part, so a switch
    // only needs to land before its readers.
    if (command.differentFirstPage !== undefined)
      updated = applyDifferentFirstPage(updated, command.differentFirstPage);
    if (command.evenAndOddHeaders !== undefined)
      updated = applyEvenAndOddHeaders(updated, command.evenAndOddHeaders);
    for (const kind of ['header', 'footer'] as const) {
      const spec = command[kind];
      if (spec !== undefined) updated = applyPageDecoration(updated, kind, spec);
    }
    for (const kind of ['header', 'footer'] as const) {
      const spec = kind === 'header' ? command.firstHeader : command.firstFooter;
      if (spec !== undefined) updated = applyPageDecoration(updated, kind, spec, 'first');
    }
    for (const kind of ['header', 'footer'] as const) {
      const spec = kind === 'header' ? command.evenHeader : command.evenFooter;
      if (spec !== undefined) updated = applyPageDecoration(updated, kind, spec, 'even');
    }
  }
  return updated;
}

type PageDecorationView = {
  header: Record<string, unknown> | null;
  footer: Record<string, unknown> | null;
  firstHeader: Record<string, unknown> | null;
  firstFooter: Record<string, unknown> | null;
  evenHeader: Record<string, unknown> | null;
  evenFooter: Record<string, unknown> | null;
  differentFirstPage: boolean;
  evenAndOddHeaders: boolean;
};

/** Reads the header/footer state back for inspect: literal text excludes
 * the run a PAGE field caches, pageNumbers is true when any simple PAGE
 * field exists, align falls back to 'left'. firstHeader/firstFooter expose
 * the w:type="first" references and differentFirstPage the <w:titlePg/>
 * switch that activates them on page 1; evenHeader/evenFooter expose the
 * w:type="even" references and evenAndOddHeaders the settings.xml switch
 * that activates them on even-numbered pages. */
function pageDecorations(archive: OoxmlPackage, body: XmlElement): PageDecorationView {
  const section = child(body, 'sectPr');
  const view: Record<string, unknown> = {
    header: null,
    footer: null,
    firstHeader: null,
    firstFooter: null,
    evenHeader: null,
    evenFooter: null,
    differentFirstPage: false,
    evenAndOddHeaders: false
  };
  const settingsPartName = settingsPartOf(archive);
  if (settingsPartName) {
    const settingsRoot = parseXml(archive.part(settingsPartName));
    if (settingsRoot.ns === WORD && settingsRoot.localName === 'settings')
      view['evenAndOddHeaders'] =
        directChildren(settingsRoot, WORD, 'evenAndOddHeaders').length > 0;
  }
  if (!section) return view as PageDecorationView;
  view['differentFirstPage'] = directChildren(section, WORD, 'titlePg').length > 0;
  const variantKeys: Record<DecorationVariant, string> = {
    default: '',
    first: 'first',
    even: 'even'
  };
  for (const variant of ['default', 'first', 'even'] as const) {
    for (const kind of ['header', 'footer'] as const) {
      const resolved = decorationPartOf(archive, section, kind, variant);
      if (!resolved) continue;
      const root = parseXml(archive.part(resolved.part));
      if (root.ns !== WORD || (root.localName !== 'hdr' && root.localName !== 'ftr')) continue;
      const paragraph = directChildren(root, WORD, 'p')[0];
      if (!paragraph) continue;
      let text = '';
      let pageNumbers = false;
      for (const node of paragraph.children) {
        if (node.kind !== 'element' || node.ns !== WORD) continue;
        if (node.localName === 'r') text += wordText(node);
        else if (
          node.localName === 'fldSimple' &&
          (attr(node, 'instr', WORD) ?? '').includes('PAGE')
        )
          pageNumbers = true;
      }
      const properties = child(paragraph, 'pPr');
      const justification = properties ? child(properties, 'jc') : undefined;
      const align = justification ? attribute(justification, 'val') : undefined;
      const variantPrefix = variantKeys[variant];
      view[
        variantPrefix === '' ? kind : `${variantPrefix}${kind === 'header' ? 'Header' : 'Footer'}`
      ] = {
        text,
        align: align === 'center' || align === 'right' ? align : 'left',
        pageNumbers
      };
    }
  }
  return view as PageDecorationView;
}

const IMAGE_CONTENT_TYPES: Record<'png' | 'jpeg', string> = {
  png: 'image/png',
  jpeg: 'image/jpeg'
};

export interface WordImagePart {
  relId: string;
  media: string;
  format: 'png' | 'jpeg';
  bytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}

/** Resolves one media part per insertImage command: bytes come only from the
 * invocation-authorized assets map (the service already re-validated them in
 * the compute worker; the decode here is what sizes the drawing), each image
 * gets a fresh word/media/imageN part, a fresh rIdOfficeImageN relationship
 * and — when missing — a Content-Types Default for its extension. */
function ensureImageParts(
  content: Uint8Array,
  commands: InsertImageCommand[],
  assets: Map<string, Uint8Array> | undefined
): { content: Uint8Array; entries: WordImagePart[] } {
  if (commands.length === 0) return { content, entries: [] };
  const encoder = new TextEncoder();
  const archive = new OoxmlPackage(content);
  const entries: WordImagePart[] = [];
  const replacements: Record<string, Uint8Array> = {};
  let relationsPart = archive.has('word/_rels/document.xml.rels')
    ? archive.part('word/_rels/document.xml.rels')
    : encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PACKAGE_REL}"/>`
      );
  const relations = parseXml(relationsPart);
  if (relations.ns !== PACKAGE_REL || relations.localName !== 'Relationships')
    throw new OfficeError('packageInvalid', 'Word relationships are invalid.');
  const usedIds = new Set(
    directChildren(relations, PACKAGE_REL, 'Relationship')
      .map((relation) => attr(relation, 'Id'))
      .filter((id): id is string => typeof id === 'string')
  );
  const existing = new Set(archive.names());
  const extensions = new Set(
    archive
      .names()
      .map((name) => name.split('.').pop()?.toLowerCase() ?? '')
      .filter((extension) => extension === 'png' || extension === 'jpeg' || extension === 'jpg')
  );
  let relationsAppend = '';
  for (const command of commands) {
    const bytes = assets?.get(command.assetId);
    if (!bytes)
      throw new OfficeError(
        'permissionDenied',
        'Word image asset is not authorized for this invocation.'
      );
    let verdict: { format: 'png' | 'jpeg'; width: number; height: number };
    try {
      verdict = validateImage(bytes);
    } catch (error) {
      throw new OfficeError(
        'unsupportedFeature',
        `Word image asset is not a decodable PNG/JPEG: ${(error as Error).message}`
      );
    }
    let serial = 1;
    let media = `word/media/image${serial}.${verdict.format}`;
    while (existing.has(media)) {
      serial += 1;
      media = `word/media/image${serial}.${verdict.format}`;
    }
    existing.add(media);
    let idSerial = 1;
    let relId = `rIdOfficeImage${idSerial}`;
    while (usedIds.has(relId)) {
      idSerial += 1;
      relId = `rIdOfficeImage${idSerial}`;
    }
    usedIds.add(relId);
    extensions.add(verdict.format);
    replacements[media] = bytes;
    relationsAppend += `<${xmlName(relations.prefix, 'Relationship')} Id="${relId}" Type="${IMAGE_REL_TYPE}" Target="${posix.relative('word', media)}"/>`;
    entries.push({
      relId,
      media,
      format: verdict.format,
      bytes,
      widthPx: verdict.width,
      heightPx: verdict.height
    });
  }
  if (relationsAppend) relationsPart = appendXmlChild(relationsPart, relations, relationsAppend);
  let typesPart = archive.has('[Content_Types].xml')
    ? archive.part('[Content_Types].xml')
    : encoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '</Types>'
      );
  const types = parseXml(typesPart);
  if (types.ns !== CONTENT_TYPES || types.localName !== 'Types')
    throw new OfficeError('packageInvalid', 'Word content types root is invalid.');
  let typesAppend = '';
  for (const format of ['png', 'jpeg'] as const) {
    if (!extensions.has(format)) continue;
    if (
      directChildren(types, CONTENT_TYPES, 'Default').some(
        (entry) => (attr(entry, 'Extension') ?? '').toLowerCase() === format
      )
    )
      continue;
    typesAppend += `<${xmlName(types.prefix, 'Default')} Extension="${format}" ContentType="${IMAGE_CONTENT_TYPES[format]}"/>`;
  }
  if (typesAppend) typesPart = appendXmlChild(typesPart, types, typesAppend);
  replacements['[Content_Types].xml'] = typesPart;
  replacements['word/_rels/document.xml.rels'] = relationsPart;
  return { content: archive.replaceParts(replacements), entries };
}

/** Sets or clears the numPr reference that makes a paragraph a list member.
 * numPr is a container element, so it is replaced or removed as a whole. */
function applyParagraphList(
  documentPart: Uint8Array,
  command: ParagraphListCommand,
  ids: NumberingIds
): Uint8Array {
  const { paragraph } = paragraphById(documentPart, command.blockId);
  if (!editableParagraph(paragraph))
    throw new OfficeError('unsupportedFeature', 'Paragraph has fields, links or embedded objects.');
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const props = child(paragraph, 'pPr');
  const numPr = props ? child(props, 'numPr') : undefined;
  const prefix = (numPr ?? props ?? paragraph).prefix;
  const markup =
    command.list === 'none'
      ? ''
      : `<${xmlName(prefix, 'numPr')}><${xmlName(prefix, 'ilvl')} w:val="${command.level ?? 0}"/>` +
        `<${xmlName(prefix, 'numId')} w:val="${
          command.list === 'decimal' ? ids.decimal : ids.bullet
        }"/></${xmlName(prefix, 'numPr')}>`;
  if (numPr) {
    if (!markup)
      return applyBytePatches(documentPart, [
        { start: numPr.start, end: numPr.end, bytes: encode('') }
      ]);
    return applyBytePatches(documentPart, [
      { start: numPr.start, end: numPr.end, bytes: encode(markup) }
    ]);
  }
  if (!markup) return documentPart;
  if (props) {
    const rank = PARAGRAPH_PROPERTY_ORDER.indexOf('numPr');
    const next = props.children
      .filter((node): node is XmlElement => node.kind === 'element' && node.ns === WORD)
      .find((node) => PARAGRAPH_PROPERTY_ORDER.indexOf(node.localName) > rank);
    const offset = next ? next.start : props.closeStart;
    return applyBytePatches(documentPart, [{ start: offset, end: offset, bytes: encode(markup) }]);
  }
  const container = xmlName(paragraph.prefix, 'pPr');
  if (documentPart[paragraph.openEnd - 2] === 47)
    return applyBytePatches(documentPart, [
      {
        start: paragraph.openEnd - 2,
        end: paragraph.openEnd,
        bytes: encode(`><${container}>${markup}</${container}></${paragraph.rawName}>`)
      }
    ]);
  return applyBytePatches(documentPart, [
    {
      start: paragraph.openEnd,
      end: paragraph.openEnd,
      bytes: encode(`<${container}>${markup}</${container}>`)
    }
  ]);
}

function packDocx(title: string, template: string, blank = false): Uint8Array {
  const encoder = new TextEncoder();
  const starting: Array<[string, string]> = blank
    ? [['Normal', '']]
    : starterParagraphs(title, template);
  const paragraphs = starting
    .map(([style, text], index) => paragraphXml(text, style, index + 1))
    .join('');
  const document =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${WORD}" xmlns:w14="${WORD14}"><w:body>${paragraphs}` +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/></w:sectPr>' +
    '</w:body></w:document>';
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '</Types>';
  const rootRelations =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="${PACKAGE_REL}">` +
    `<Relationship Id="rId1" Type="${WORD_REL}/officeDocument" Target="word/document.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>';
  const documentRelations =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="${PACKAGE_REL}">` +
    `<Relationship Id="rIdOfficeStyles1" Type="${WORD_REL}/styles" Target="styles.xml"/>` +
    '</Relationships>';
  const core =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"' +
    ` xmlns:dc="${DC}"><dc:title>${escapeXmlText(title)}</dc:title></cp:coreProperties>`;
  return zipFromParts({
    '[Content_Types].xml': encoder.encode(contentTypes),
    '_rels/.rels': encoder.encode(rootRelations),
    'docProps/core.xml': encoder.encode(core),
    'word/document.xml': encoder.encode(document),
    'word/styles.xml': encoder.encode(starterStyles()),
    'word/_rels/document.xml.rels': encoder.encode(documentRelations)
  });
}

function validWordText(text: string): boolean {
  if ([...text].length > 65_536) return false;
  for (const symbol of text) {
    const code = symbol.codePointAt(0)!;
    if (
      (code < 32 && code !== 9 && code !== 10) ||
      (code >= 0xd800 && code <= 0xdfff) ||
      code === 0xfffe ||
      code === 0xffff
    )
      return false;
  }
  return true;
}

interface TextCommand {
  type: 'setTextBody' | 'replaceTextRange';
  blockId: string;
  text: string;
  start?: number;
  count?: number;
}

interface BulkCommand {
  type: 'replaceAllText';
  find: string;
  replacement: string;
  expectedMatches: number;
  blockIds?: string[];
}

interface InsertParagraphCommand {
  type: 'insertParagraph';
  afterBlockId?: string;
  style?: string;
  text: string;
}

interface DeleteParagraphCommand {
  type: 'deleteParagraph';
  blockId: string;
}

interface InsertTableCommand {
  type: 'insertTable';
  afterBlockId?: string;
  rows: number;
  columns: number;
}

type TableStructureCommand =
  | { type: 'insertTableRow'; tableId: string; atRow?: number }
  | { type: 'deleteTableRow'; tableId: string; row: number }
  | { type: 'insertTableColumn'; tableId: string; atColumn?: number }
  | { type: 'deleteTableColumn'; tableId: string; column: number };

type TableSizingCommand =
  | { type: 'setColumnWidth'; tableId: string; column: number; widthDxa: number }
  | { type: 'setRowHeight'; tableId: string; row: number; heightDxa: number };

type TableMergeCommand =
  | {
      type: 'mergeTableCells';
      tableId: string;
      fromRow: number;
      fromColumn: number;
      toRow: number;
      toColumn: number;
    }
  | { type: 'splitTableCell'; tableId: string; row: number; column: number };

type HyperlinkCommand =
  | {
      type: 'insertHyperlink';
      blockId: string;
      start: number;
      count: number;
      url: string;
    }
  | { type: 'removeHyperlink'; blockId: string; start: number };

interface InsertImageCommand {
  type: 'insertImage';
  assetId: string;
  afterBlockId?: string;
  name?: string;
  widthPt?: number;
  heightPt?: number;
}

interface ParagraphListCommand {
  type: 'setParagraphList';
  blockId: string;
  list: 'none' | 'bullet' | 'decimal';
  /** Word list level (ilvl) 0–8; defaults to 0 and is rejected with 'none'. */
  level?: number;
}

interface PageLayoutCommand {
  type: 'setPageLayout';
  pageLayout: {
    pageSize?: 'A4' | 'Letter';
    orientation?: 'portrait' | 'landscape';
    marginTopPt?: number;
    marginBottomPt?: number;
    marginLeftPt?: number;
    marginRightPt?: number;
  };
}

interface RunStyleFields {
  fontLatin?: string;
  fontEa?: string;
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  textColor?: string;
}

interface ParagraphStyleCommand extends RunStyleFields {
  type: 'setParagraphStyle';
  blockId: string;
  style?: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  lineSpacingPercent?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  firstLineChars?: number;
  indentLeftChars?: number;
  pageBreakBefore?: boolean;
}

interface RunStyleCommand extends RunStyleFields {
  type: 'setRunStyle';
  blockId: string;
  start?: number;
  count?: number;
}

type WordCommand =
  | TextCommand
  | BulkCommand
  | InsertParagraphCommand
  | DeleteParagraphCommand
  | InsertTableCommand
  | TableStructureCommand
  | TableSizingCommand
  | TableMergeCommand
  | HyperlinkCommand
  | InsertImageCommand
  | PageLayoutCommand
  | PageDecorationCommand
  | ParagraphStyleCommand
  | RunStyleCommand
  | ParagraphListCommand;

function validParagraphId(value: unknown): value is string {
  return typeof value === 'string' && /^p[1-9]\d{0,9}$/.test(value);
}

/** Only http(s)/mailto targets are accepted, so no other scheme can be
 * smuggled into an exported document (javascript:, data:, file:, vbscript:
 * and unknown schemes are rejected before the rels part is written). http(s)
 * needs a non-empty host, mailto a non-empty address; the value also has to
 * survive a double-quoted XML attribute unchanged. */
function validHyperlinkUrl(url: string): boolean {
  if (/^https?:\/\//i.test(url)) {
    if (!/^https?:\/\/[^/\s]/i.test(url)) return false;
  } else if (!/^mailto:[^\s]/i.test(url)) return false;
  const symbols = [...url];
  if (symbols.length < 1 || symbols.length > 500) return false;
  return symbols.every((symbol) => {
    const code = symbol.codePointAt(0)!;
    return code >= 0x20 && code !== 0x7f && !'"<>'.includes(symbol);
  });
}

const RUN_STYLE_FIELDS = [
  'fontLatin',
  'fontEa',
  'fontSizePt',
  'bold',
  'italic',
  'underline',
  'textColor'
] as const;

function validRunStyleFields(command: Record<string, unknown>): boolean {
  if (!RUN_STYLE_FIELDS.some((field) => command[field] !== undefined)) return false;
  for (const field of ['fontLatin', 'fontEa']) {
    const value = command[field];
    if (
      value !== undefined &&
      (typeof value !== 'string' || !/^[^"'<>\r\n\t]{1,64}$/u.test(value) || !validWordText(value))
    )
      return false;
  }
  for (const field of ['bold', 'italic', 'underline'])
    if (command[field] !== undefined && typeof command[field] !== 'boolean') return false;
  const size = command['fontSizePt'];
  if (
    size !== undefined &&
    (typeof size !== 'number' ||
      !Number.isFinite(size) ||
      size < 1 ||
      size > 400 ||
      !Number.isInteger(size * 2))
  )
    return false;
  const color = command['textColor'];
  return color === undefined || (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color));
}

function textCommands(raw: unknown): WordCommand[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100)
    throw new OfficeError('operationInvalid', 'Word commands must be a bounded array.');
  const parsed: WordCommand[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item))
      throw new OfficeError('operationInvalid', 'Word command is invalid.');
    const command = item as Record<string, unknown>;
    if (command['type'] === 'replaceAllText') {
      const blockIds = command['blockIds'];
      if (
        Object.keys(command).some(
          (key) => !['type', 'find', 'replacement', 'expectedMatches', 'blockIds'].includes(key)
        ) ||
        typeof command['find'] !== 'string' ||
        command['find'] === '' ||
        [...command['find']].length > 256 ||
        !validWordText(command['find']) ||
        typeof command['replacement'] !== 'string' ||
        !validWordText(command['replacement']) ||
        !Number.isInteger(command['expectedMatches']) ||
        (command['expectedMatches'] as number) < 1 ||
        (command['expectedMatches'] as number) > 10_000 ||
        (blockIds !== undefined &&
          (!Array.isArray(blockIds) ||
            blockIds.length > 1_000 ||
            blockIds.some((id) => typeof id !== 'string' || !/^p[1-9]\d{0,9}$/.test(id)) ||
            new Set(blockIds).size !== blockIds.length))
      )
        throw new OfficeError('operationInvalid', 'Word bulk replacement has invalid fields.');
      parsed.push(command as unknown as BulkCommand);
      continue;
    }
    if (command['type'] === 'insertParagraph') {
      if (
        Object.keys(command).some(
          (key) => !['type', 'afterBlockId', 'style', 'text'].includes(key)
        ) ||
        (command['afterBlockId'] !== undefined &&
          command['afterBlockId'] !== '' &&
          !validParagraphId(command['afterBlockId'])) ||
        (command['style'] !== undefined &&
          (typeof command['style'] !== 'string' ||
            command['style'] === '' ||
            [...command['style']].length > 120 ||
            !validWordText(command['style']))) ||
        typeof command['text'] !== 'string' ||
        !validWordText(command['text'])
      )
        throw new OfficeError('operationInvalid', 'Word paragraph insertion is invalid.');
      parsed.push(command as unknown as InsertParagraphCommand);
      continue;
    }
    if (command['type'] === 'deleteParagraph') {
      if (
        Object.keys(command).some((key) => !['type', 'blockId'].includes(key)) ||
        !validParagraphId(command['blockId'])
      )
        throw new OfficeError('operationInvalid', 'Word paragraph deletion is invalid.');
      parsed.push(command as unknown as DeleteParagraphCommand);
      continue;
    }
    if (command['type'] === 'insertTable') {
      if (
        Object.keys(command).some(
          (key) => !['type', 'afterBlockId', 'rows', 'columns'].includes(key)
        ) ||
        (command['afterBlockId'] !== undefined &&
          command['afterBlockId'] !== '' &&
          !validParagraphId(command['afterBlockId'])) ||
        !Number.isInteger(command['rows']) ||
        !Number.isInteger(command['columns']) ||
        (command['rows'] as number) < 1 ||
        (command['rows'] as number) > 20 ||
        (command['columns'] as number) < 1 ||
        (command['columns'] as number) > 10
      )
        throw new OfficeError('operationInvalid', 'Word table size or anchor is invalid.');
      parsed.push(command as unknown as InsertTableCommand);
      continue;
    }
    if (
      command['type'] === 'insertTableRow' ||
      command['type'] === 'deleteTableRow' ||
      command['type'] === 'insertTableColumn' ||
      command['type'] === 'deleteTableColumn'
    ) {
      const positional =
        command['type'] === 'insertTableRow'
          ? 'atRow'
          : command['type'] === 'deleteTableRow'
            ? 'row'
            : command['type'] === 'insertTableColumn'
              ? 'atColumn'
              : 'column';
      const bounds = positional === 'atRow' || positional === 'row' ? 1000 : 100;
      if (
        Object.keys(command).some((key) => !['type', 'tableId', positional].includes(key)) ||
        !/^t[1-9]\d{0,9}$/.test(String(command['tableId'])) ||
        (command[positional] !== undefined &&
          (!Number.isInteger(command[positional]) ||
            (command[positional] as number) < 0 ||
            (command[positional] as number) > bounds)) ||
        ((positional === 'row' || positional === 'column') && command[positional] === undefined)
      )
        throw new OfficeError('operationInvalid', 'Word table structure edit is invalid.');
      parsed.push(command as unknown as TableStructureCommand);
      continue;
    }
    if (command['type'] === 'setColumnWidth' || command['type'] === 'setRowHeight') {
      const positional = command['type'] === 'setColumnWidth' ? 'column' : 'row';
      const size = command['type'] === 'setColumnWidth' ? 'widthDxa' : 'heightDxa';
      if (
        Object.keys(command).some((key) => !['type', 'tableId', positional, size].includes(key)) ||
        !/^t[1-9]\d{0,9}$/.test(String(command['tableId'])) ||
        !Number.isInteger(command[positional]) ||
        (command[positional] as number) < 0 ||
        (command[positional] as number) > (positional === 'column' ? 100 : 1000) ||
        !Number.isInteger(command[size]) ||
        (command[size] as number) < 100 ||
        (command[size] as number) > 31680
      )
        throw new OfficeError('operationInvalid', 'Word table sizing edit is invalid.');
      parsed.push(command as unknown as TableSizingCommand);
      continue;
    }
    if (command['type'] === 'mergeTableCells' || command['type'] === 'splitTableCell') {
      const bounds =
        command['type'] === 'mergeTableCells'
          ? ['fromRow', 'fromColumn', 'toRow', 'toColumn']
          : ['row', 'column'];
      if (
        Object.keys(command).some((key) => !['type', 'tableId', ...bounds].includes(key)) ||
        !/^t[1-9]\d{0,9}$/.test(String(command['tableId'])) ||
        bounds.some(
          (key) =>
            !Number.isInteger(command[key]) ||
            (command[key] as number) < 0 ||
            (command[key] as number) > (key.endsWith('Row') ? 1000 : 100)
        ) ||
        (command['type'] === 'mergeTableCells' &&
          ((command['fromRow'] as number) > (command['toRow'] as number) ||
            (command['fromColumn'] as number) > (command['toColumn'] as number)))
      )
        throw new OfficeError('operationInvalid', 'Word table merge edit is invalid.');
      parsed.push(command as unknown as TableMergeCommand);
      continue;
    }
    if (command['type'] === 'insertHyperlink') {
      if (
        Object.keys(command).some(
          (key) => !['type', 'blockId', 'start', 'count', 'url'].includes(key)
        ) ||
        !validParagraphId(command['blockId']) ||
        !Number.isInteger(command['start']) ||
        !Number.isInteger(command['count']) ||
        (command['start'] as number) < 0 ||
        (command['count'] as number) < 1 ||
        typeof command['url'] !== 'string' ||
        !validHyperlinkUrl(command['url'])
      )
        throw new OfficeError('operationInvalid', 'Word hyperlink command is invalid.');
      parsed.push(command as unknown as HyperlinkCommand);
      continue;
    }
    if (command['type'] === 'removeHyperlink') {
      if (
        Object.keys(command).some((key) => !['type', 'blockId', 'start'].includes(key)) ||
        !validParagraphId(command['blockId']) ||
        !Number.isInteger(command['start']) ||
        (command['start'] as number) < 0
      )
        throw new OfficeError('operationInvalid', 'Word hyperlink command is invalid.');
      parsed.push(command as unknown as HyperlinkCommand);
      continue;
    }
    if (command['type'] === 'insertImage') {
      const assetId = command['assetId'];
      const widthPt = command['widthPt'];
      const heightPt = command['heightPt'];
      if (
        Object.keys(command).some(
          (key) => !['type', 'assetId', 'afterBlockId', 'name', 'widthPt', 'heightPt'].includes(key)
        ) ||
        (command['afterBlockId'] !== undefined &&
          command['afterBlockId'] !== '' &&
          !validParagraphId(command['afterBlockId'])) ||
        typeof assetId !== 'string' ||
        assetId === '' ||
        [...assetId].length > 200 ||
        [...assetId].some((symbol) => symbol.codePointAt(0)! < 0x20 || symbol === '\u007f') ||
        (command['name'] !== undefined &&
          (typeof command['name'] !== 'string' ||
            [...command['name']].length > 120 ||
            command['name'] === '' ||
            [...command['name']].some(
              (symbol) => symbol.codePointAt(0)! < 0x20 || symbol === '\u007f'
            ) ||
            command['name'].includes('"'))) ||
        (widthPt === undefined) !== (heightPt === undefined) ||
        (widthPt !== undefined &&
          (!Number.isFinite(widthPt) ||
            (widthPt as number) <= 0 ||
            (widthPt as number) > 1584 ||
            !Number.isFinite(heightPt as number) ||
            (heightPt as number) <= 0 ||
            (heightPt as number) > 1584))
      )
        throw new OfficeError('operationInvalid', 'Word image insertion is invalid.');
      parsed.push(command as unknown as InsertImageCommand);
      continue;
    }
    if (command['type'] === 'setParagraphList') {
      const level = command['level'];
      if (
        Object.keys(command).some((key) => !['type', 'blockId', 'list', 'level'].includes(key)) ||
        !validParagraphId(command['blockId']) ||
        !['none', 'bullet', 'decimal'].includes(command['list'] as string) ||
        (level !== undefined &&
          (!Number.isInteger(level) ||
            (level as number) < 0 ||
            (level as number) > 8 ||
            command['list'] === 'none'))
      )
        throw new OfficeError('operationInvalid', 'Word paragraph list is invalid.');
      parsed.push(command as unknown as ParagraphListCommand);
      continue;
    }
    if (command['type'] === 'setPageLayout') {
      const layout = command['pageLayout'];
      if (
        Object.keys(command).some((key) => !['type', 'pageLayout'].includes(key)) ||
        typeof layout !== 'object' ||
        layout === null ||
        Array.isArray(layout)
      )
        throw new OfficeError('operationInvalid', 'Word page layout is invalid.');
      const fields = layout as Record<string, unknown>;
      if (
        Object.keys(fields).some(
          (key) =>
            ![
              'pageSize',
              'orientation',
              'marginTopPt',
              'marginBottomPt',
              'marginLeftPt',
              'marginRightPt'
            ].includes(key)
        ) ||
        (fields['pageSize'] !== undefined &&
          fields['pageSize'] !== 'A4' &&
          fields['pageSize'] !== 'Letter') ||
        (fields['orientation'] !== undefined &&
          fields['orientation'] !== 'portrait' &&
          fields['orientation'] !== 'landscape') ||
        ['marginTopPt', 'marginBottomPt', 'marginLeftPt', 'marginRightPt'].some(
          (key) =>
            fields[key] !== undefined &&
            (typeof fields[key] !== 'number' ||
              !Number.isFinite(fields[key]) ||
              (fields[key] as number) < 0 ||
              (fields[key] as number) > 288)
        )
      )
        throw new OfficeError('operationInvalid', 'Word page layout values are invalid.');
      parsed.push(command as unknown as PageLayoutCommand);
      continue;
    }
    if (command['type'] === 'setPageDecorations') {
      const validSpec = (spec: unknown): boolean => {
        if (spec === null) return true;
        if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) return false;
        const fields = spec as Record<string, unknown>;
        return (
          Object.keys(fields).every((key) => ['text', 'align', 'pageNumbers'].includes(key)) &&
          ['text', 'align', 'pageNumbers'].some((key) => fields[key] !== undefined) &&
          (fields['text'] === undefined ||
            (typeof fields['text'] === 'string' &&
              [...fields['text']].length <= 200 &&
              validWordText(fields['text']))) &&
          (fields['align'] === undefined ||
            ['left', 'center', 'right'].includes(fields['align'] as string)) &&
          (fields['pageNumbers'] === undefined || typeof fields['pageNumbers'] === 'boolean')
        );
      };
      if (
        Object.keys(command).some(
          (key) =>
            ![
              'type',
              'header',
              'footer',
              'firstHeader',
              'firstFooter',
              'evenHeader',
              'evenFooter',
              'differentFirstPage',
              'evenAndOddHeaders'
            ].includes(key)
        ) ||
        (command['header'] === undefined &&
          command['footer'] === undefined &&
          command['firstHeader'] === undefined &&
          command['firstFooter'] === undefined &&
          command['evenHeader'] === undefined &&
          command['evenFooter'] === undefined &&
          command['differentFirstPage'] === undefined &&
          command['evenAndOddHeaders'] === undefined) ||
        (command['header'] !== undefined && !validSpec(command['header'])) ||
        (command['footer'] !== undefined && !validSpec(command['footer'])) ||
        (command['firstHeader'] !== undefined && !validSpec(command['firstHeader'])) ||
        (command['firstFooter'] !== undefined && !validSpec(command['firstFooter'])) ||
        (command['evenHeader'] !== undefined && !validSpec(command['evenHeader'])) ||
        (command['evenFooter'] !== undefined && !validSpec(command['evenFooter'])) ||
        (command['differentFirstPage'] !== undefined &&
          typeof command['differentFirstPage'] !== 'boolean') ||
        (command['evenAndOddHeaders'] !== undefined &&
          typeof command['evenAndOddHeaders'] !== 'boolean')
      )
        throw new OfficeError('operationInvalid', 'Word page decoration is invalid.');
      parsed.push(command as unknown as PageDecorationCommand);
      continue;
    }
    if (command['type'] === 'setParagraphStyle' || command['type'] === 'setRunStyle') {
      const paragraph = command['type'] === 'setParagraphStyle';
      const extra = paragraph
        ? [
            'style',
            'align',
            'lineSpacingPercent',
            'spaceBeforePt',
            'spaceAfterPt',
            'firstLineChars',
            'indentLeftChars',
            'pageBreakBefore'
          ]
        : ['start', 'count', 'fontLatin', 'fontEa'];
      const allowed = paragraph
        ? [
            'type',
            'blockId',
            ...RUN_STYLE_FIELDS.filter((field) => !['fontLatin', 'fontEa'].includes(field)),
            ...extra
          ]
        : ['type', 'blockId', ...RUN_STYLE_FIELDS, 'start', 'count'];
      if (
        Object.keys(command).some((key) => !allowed.includes(key)) ||
        !validParagraphId(command['blockId'])
      )
        throw new OfficeError('operationInvalid', 'Word formatting command is invalid.');
      if (paragraph) {
        const style = command['style'];
        const align = command['align'];
        if (
          (style !== undefined &&
            (typeof style !== 'string' ||
              style === '' ||
              [...style].length > 120 ||
              !validWordText(style))) ||
          (align !== undefined &&
            !['left', 'center', 'right', 'justify'].includes(align as string)) ||
          (command['lineSpacingPercent'] !== undefined &&
            (typeof command['lineSpacingPercent'] !== 'number' ||
              !Number.isFinite(command['lineSpacingPercent']) ||
              command['lineSpacingPercent'] < 10 ||
              command['lineSpacingPercent'] > 1000)) ||
          ['spaceBeforePt', 'spaceAfterPt'].some((field) => {
            const value = command[field];
            return (
              value !== undefined &&
              (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 500)
            );
          }) ||
          (command['firstLineChars'] !== undefined &&
            (!Number.isInteger(command['firstLineChars']) ||
              (command['firstLineChars'] as number) < 0 ||
              (command['firstLineChars'] as number) > 10)) ||
          (command['indentLeftChars'] !== undefined &&
            (!Number.isInteger(command['indentLeftChars']) ||
              (command['indentLeftChars'] as number) < 0 ||
              (command['indentLeftChars'] as number) > 10)) ||
          (command['pageBreakBefore'] !== undefined &&
            typeof command['pageBreakBefore'] !== 'boolean') ||
          ![
            'style',
            'align',
            'lineSpacingPercent',
            'spaceBeforePt',
            'spaceAfterPt',
            'firstLineChars',
            'indentLeftChars',
            'pageBreakBefore',
            'fontSizePt',
            'bold',
            'italic',
            'underline',
            'textColor'
          ].some((field) => command[field] !== undefined)
        )
          throw new OfficeError('operationInvalid', 'Word paragraph formatting is invalid.');
        if (
          RUN_STYLE_FIELDS.some((field) => command[field] !== undefined) &&
          !validRunStyleFields(command)
        )
          throw new OfficeError('operationInvalid', 'Word run formatting is invalid.');
        parsed.push(command as unknown as ParagraphStyleCommand);
      } else {
        if (!validRunStyleFields(command))
          throw new OfficeError('operationInvalid', 'Word run formatting is invalid.');
        const hasStart = command['start'] !== undefined;
        const hasCount = command['count'] !== undefined;
        if (
          hasStart !== hasCount ||
          (hasStart &&
            (!Number.isInteger(command['start']) ||
              !Number.isInteger(command['count']) ||
              (command['start'] as number) < 0 ||
              (command['count'] as number) <= 0))
        )
          throw new OfficeError('operationInvalid', 'Word run range is invalid.');
        parsed.push(command as unknown as RunStyleCommand);
      }
      continue;
    }
    if (command['type'] !== 'setTextBody' && command['type'] !== 'replaceTextRange')
      throw new OfficeError('operationUnsupported', 'Word command is not implemented yet.');
    const allowed =
      command['type'] === 'setTextBody'
        ? ['type', 'blockId', 'text']
        : ['type', 'blockId', 'start', 'count', 'text'];
    if (
      Object.keys(command).some((key) => !allowed.includes(key)) ||
      typeof command['blockId'] !== 'string' ||
      !validParagraphId(command['blockId']) ||
      typeof command['text'] !== 'string' ||
      !validWordText(command['text'])
    )
      throw new OfficeError('operationInvalid', 'Word text command has invalid fields.');
    if (
      command['type'] === 'replaceTextRange' &&
      (!Number.isInteger(command['start']) ||
        !Number.isInteger(command['count']) ||
        (command['start'] as number) < 0 ||
        (command['count'] as number) < 0)
    )
      throw new OfficeError('operationInvalid', 'Word text range is invalid.');
    parsed.push(command as unknown as TextCommand);
  }
  return parsed;
}

function bulkReplace(documentPart: Uint8Array, command: BulkCommand): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const ids = paragraphIDs(root, body, documentPart);
  const selected = command.blockIds?.length ? new Set(command.blockIds) : undefined;
  if (selected) {
    const known = new Set(ids.values());
    for (const blockId of selected)
      if (!known.has(blockId))
        throw new OfficeError('targetMissing', `Word paragraph ${blockId} is missing.`);
  }
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  let matches = 0;
  for (const [paragraph, blockId] of ids) {
    if (selected && !selected.has(blockId)) continue;
    const source = wordText(paragraph);
    const boundaries = new Set<number>([0, source.length]);
    for (const segment of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(source))
      boundaries.add(segment.index);
    const editable = editableParagraph(paragraph);
    let cursor = 0;
    let updated = '';
    let changed = false;
    while (cursor < source.length) {
      const start = source.indexOf(command.find, cursor);
      if (start < 0) break;
      const end = start + command.find.length;
      if (!editable || !boundaries.has(start) || !boundaries.has(end))
        throw new OfficeError('unsupportedFeature', 'Word match is not safely editable.');
      matches += 1;
      if (matches > 10_000)
        throw new OfficeError('operationInvalid', 'Word bulk replacement exceeds 10000 matches.');
      updated += source.slice(cursor, start) + command.replacement;
      changed = true;
      cursor = end;
    }
    if (changed) {
      updated += source.slice(cursor);
      if (!validWordText(updated))
        throw new OfficeError('operationInvalid', 'Word replacement exceeds paragraph limit.');
      patches.push(...paragraphTextPatches(documentPart, paragraph, updated));
    }
  }
  if (matches !== command.expectedMatches)
    throw new OfficeError('textPreconditionFailed', 'Word match count changed.', {
      expectedMatches: command.expectedMatches,
      actualMatches: matches
    });
  return patches.length > 0 ? applyBytePatches(documentPart, patches) : documentPart;
}

function insertionOffset(part: Uint8Array, element: XmlElement): number {
  return part[element.openEnd - 2] === 47 ? element.openEnd - 2 : element.openEnd - 1;
}

function ensureParagraphIDs(documentPart: Uint8Array): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const ids = paragraphIDs(root, body, documentPart);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const namespace = root.attrs.find((item) => item.rawName === 'xmlns:w14');
  const wordNamespace = root.attrs.find((item) => item.rawName === 'xmlns:w');
  if (namespace && namespace.value !== WORD14)
    throw new OfficeError('packageInvalid', 'Word w14 prefix is bound to another namespace.');
  if (wordNamespace && wordNamespace.value !== WORD)
    throw new OfficeError('packageInvalid', 'Word w prefix is bound to another namespace.');
  if (!namespace || !wordNamespace) {
    const offset = insertionOffset(documentPart, root);
    patches.push({
      start: offset,
      end: offset,
      bytes: encode(
        `${wordNamespace ? '' : ` xmlns:w="${WORD}"`}${namespace ? '' : ` xmlns:w14="${WORD14}"`}`
      )
    });
  }
  for (const paragraph of ids.keys()) {
    const desired = Number(ids.get(paragraph)!.slice(1))
      .toString(16)
      .padStart(8, '0')
      .toUpperCase();
    const existing = paragraph.attrs.find(
      (item) => item.localName === 'paraId' && item.ns === WORD14
    );
    if (existing?.value.toUpperCase() === desired) continue;
    if (existing)
      patches.push({ start: existing.valueStart, end: existing.valueEnd, bytes: encode(desired) });
    else {
      const offset = insertionOffset(documentPart, paragraph);
      patches.push({ start: offset, end: offset, bytes: encode(` w14:paraId="${desired}"`) });
    }
  }
  return patches.length > 0 ? applyBytePatches(documentPart, patches) : documentPart;
}

function paragraphIdAllocator(ids: Map<XmlElement, string>): () => number {
  const used = new Set<number>();
  let maximum = 0;
  for (const id of ids.values()) {
    const number = Number(id.slice(1));
    used.add(number);
    maximum = Math.max(maximum, number);
  }
  let candidate = maximum < 0xffffffff ? maximum + 1 : 1;
  return () => {
    while (used.has(candidate)) candidate += 1;
    if (candidate > 0xffffffff)
      throw new OfficeError('operationInvalid', 'Word paragraph IDs are exhausted.');
    const allocated = candidate;
    used.add(allocated);
    candidate += 1;
    return allocated;
  };
}

function xmlName(prefix: string, local: string): string {
  return prefix ? `${prefix}:${local}` : local;
}

function insertedParagraph(text: string, style: string, id: number, prefix: string): string {
  const name = (local: string): string => xmlName(prefix, local);
  const styleValue = escapeXmlText(style).replaceAll('"', '&quot;');
  const props = style
    ? `<${name('pPr')}><${name('pStyle')} w:val="${styleValue}"/></${name('pPr')}>`
    : '';
  const content = text ? `<${name('r')}>${textParts(text, prefix)}</${name('r')}>` : '';
  return `<${name('p')} w14:paraId="${id.toString(16).padStart(8, '0').toUpperCase()}">${props}${content}</${name('p')}>`;
}

function parentOf(root: XmlElement, target: XmlElement): XmlElement | undefined {
  for (const childNode of root.children) {
    if (childNode.kind !== 'element') continue;
    if (childNode === target) return root;
    const nested = parentOf(childNode, target);
    if (nested) return nested;
  }
  return undefined;
}

function insertAt(
  documentPart: Uint8Array,
  body: XmlElement,
  anchor: XmlElement | undefined,
  markup: string
): Uint8Array {
  const encoded = new TextEncoder().encode(markup);
  if (anchor)
    return applyBytePatches(documentPart, [{ start: anchor.end, end: anchor.end, bytes: encoded }]);
  const section = child(body, 'sectPr');
  const offset = section?.start ?? body.closeStart;
  if (documentPart[body.openEnd - 2] !== 47)
    return applyBytePatches(documentPart, [{ start: offset, end: offset, bytes: encoded }]);
  return applyBytePatches(documentPart, [
    {
      start: body.openEnd - 2,
      end: body.openEnd,
      bytes: new TextEncoder().encode(`>${markup}</${body.rawName}>`)
    }
  ]);
}

function applyStructure(
  documentPart: Uint8Array,
  command: InsertParagraphCommand | DeleteParagraphCommand | InsertTableCommand
): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const ids = paragraphIDs(root, body, documentPart);
  const named = new Map([...ids].map(([paragraph, id]) => [id, paragraph]));
  if (command.type === 'deleteParagraph') {
    const target = named.get(command.blockId);
    if (!target)
      throw new OfficeError('targetMissing', `Word paragraph ${command.blockId} is missing.`);
    const parent = parentOf(body, target);
    if (
      parent?.ns === WORD &&
      parent.localName === 'tc' &&
      directChildren(parent, WORD, 'p').length <= 1
    )
      throw new OfficeError('operationInvalid', 'Word table cell must retain a paragraph.');
    return applyBytePatches(documentPart, [
      { start: target.start, end: target.end, bytes: new Uint8Array() }
    ]);
  }
  const afterBlockId = command.afterBlockId ?? '';
  const anchor = afterBlockId ? named.get(afterBlockId) : undefined;
  if (afterBlockId && !anchor)
    throw new OfficeError('targetMissing', `Word paragraph ${afterBlockId} is missing.`);
  if (command.type === 'insertTable' && anchor && parentOf(body, anchor) !== body)
    throw new OfficeError('operationInvalid', 'Word tables must be inserted in the body.');
  const allocate = paragraphIdAllocator(ids);
  const prefix = body.prefix;
  if (command.type === 'insertParagraph')
    return insertAt(
      documentPart,
      body,
      anchor,
      insertedParagraph(command.text, command.style ?? '', allocate(), prefix)
    );
  const name = (local: string): string => xmlName(prefix, local);
  const cellWidth = Math.floor(8306 / command.columns);
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((edge) => `<${name(edge)} w:val="single" w:sz="4" w:color="D4DAE2"/>`)
    .join('');
  const grid = Array.from(
    { length: command.columns },
    () => `<${name('gridCol')} w:w="${cellWidth}"/>`
  ).join('');
  const rows = Array.from({ length: command.rows }, () => {
    const cells = Array.from({ length: command.columns }, () => {
      const cellProps = `<${name('tcPr')}><${name('tcW')} w:w="${cellWidth}" w:type="dxa"/></${name('tcPr')}>`;
      return `<${name('tc')}>${cellProps}${insertedParagraph('', '', allocate(), prefix)}</${name('tc')}>`;
    }).join('');
    return `<${name('tr')}>${cells}</${name('tr')}>`;
  }).join('');
  const table = `<${name('tbl')}><${name('tblPr')}><${name('tblW')} w:w="0" w:type="auto"/><${name('tblBorders')}>${borders}</${name('tblBorders')}></${name('tblPr')}><${name('tblGrid')}>${grid}</${name('tblGrid')}>${rows}</${name('tbl')}>`;
  return insertAt(documentPart, body, anchor, table);
}

interface TableGrid {
  table: XmlElement;
  grid: XmlElement;
  gridCols: XmlElement[];
  rows: XmlElement[];
}

/** Horizontal span of a cell (gridSpan), 1 when unmerged. */
function columnSpanOf(cell: XmlElement): number {
  const tcPr = child(cell, 'tcPr');
  const gridSpan = tcPr ? child(tcPr, 'gridSpan') : undefined;
  const value = gridSpan ? Number(attribute(gridSpan, 'val')) : NaN;
  return Number.isInteger(value) && value > 1 ? value : 1;
}

/** Vertical-merge state of a cell: undefined = no merge, 'restart' anchors a
 * region, 'continue' (also the attribute-less form) extends the one above. */
function vMergeStateOf(cell: XmlElement): 'restart' | 'continue' | undefined {
  const vMerge = child(cell, 'tcPr') ? child(child(cell, 'tcPr')!, 'vMerge') : undefined;
  if (!vMerge) return undefined;
  return attribute(vMerge, 'val') === 'restart' ? 'restart' : 'continue';
}

/** Structural and width edits need every row to match the grid exactly:
 * merged cells (gridSpan/vMerge) and short or long rows are refused whole —
 * a plain inserted row would corrupt a vMerge chain, so none may pass. */
function regularCellsOf(gridCols: XmlElement[], rows: XmlElement[]): XmlElement[][] {
  const cellsOf = rows.map((row) => directChildren(row, WORD, 'tc'));
  const merged = cellsOf.some((cells) =>
    cells.some((cell) => columnSpanOf(cell) > 1 || vMergeStateOf(cell) !== undefined)
  );
  if (merged || cellsOf.some((cells) => cells.length !== gridCols.length))
    throw new OfficeError(
      'unsupportedFeature',
      'Word table has merged or irregular cells; row/column edits need a regular grid.'
    );
  return cellsOf;
}

/** Resolves a body-level table by its inspect blockId (t1, t2, … in body
 * order) with its grid parts. Nested tables are not addressable. */
function tableGridOf(body: XmlElement, tableId: string): TableGrid {
  const index = /^t([1-9]\d{0,9})$/.test(tableId) ? Number(tableId.slice(1)) - 1 : -1;
  const table = directChildren(body, WORD, 'tbl')[index];
  if (!table) throw new OfficeError('targetMissing', `Word table ${tableId} is missing.`);
  const grid = child(table, 'tblGrid');
  if (!grid) throw new OfficeError('unsupportedFeature', 'Word table has no column grid.');
  return {
    table,
    grid,
    gridCols: directChildren(grid, WORD, 'gridCol'),
    rows: directChildren(table, WORD, 'tr')
  };
}

/** W-05: row and column edits on regular (unmerged) grids. Tables whose rows
 * do not match the grid — merged cells via gridSpan/vMerge — are refused
 * rather than corrupted; merge/split support is tracked separately. */
function applyTableStructure(documentPart: Uint8Array, command: TableStructureCommand): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const { table, grid, gridCols, rows } = tableGridOf(body, command.tableId);
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const prefix = table.prefix;
  const name = (local: string): string => xmlName(prefix, local);
  const widths = gridCols.map((col) => Number(attribute(col, 'w')));
  const regularWidths = widths.filter((width) => Number.isFinite(width) && width > 0);
  const fallbackWidth = regularWidths.length
    ? Math.round(regularWidths.reduce((sum, width) => sum + width, 0) / regularWidths.length)
    : Math.floor(8306 / Math.max(1, gridCols.length));
  const cellsOf = regularCellsOf(gridCols, rows);
  if (command.type === 'insertTableRow') {
    const at = command.atRow === undefined ? rows.length : command.atRow;
    if (!Number.isInteger(at) || at < 0 || at > rows.length)
      throw new OfficeError('operationInvalid', 'Word table row position is invalid.');
    const allocate = paragraphIdAllocator(paragraphIDs(root, body, documentPart));
    const cells = gridCols
      .map(
        (_, column) =>
          `<${name('tc')}><${name('tcPr')}><${name('tcW')} w:w="${
            widths[column] && Number.isFinite(widths[column]) ? widths[column] : fallbackWidth
          }" w:type="dxa"/></${name('tcPr')}>` +
          `${insertedParagraph('', '', allocate(), prefix)}</${name('tc')}>`
      )
      .join('');
    const markup = `<${name('tr')}>${cells}</${name('tr')}>`;
    const offset = at < rows.length ? rows[at]!.start : (rows[rows.length - 1] ?? grid).end;
    return applyBytePatches(documentPart, [{ start: offset, end: offset, bytes: encode(markup) }]);
  }
  if (command.type === 'deleteTableRow') {
    const row = rows[command.row];
    if (!row) throw new OfficeError('operationInvalid', 'Word table row is invalid.');
    if (rows.length <= 1)
      throw new OfficeError('operationInvalid', 'Word table must retain a row.');
    return applyBytePatches(documentPart, [
      { start: row.start, end: row.end, bytes: new Uint8Array() }
    ]);
  }
  if (command.type === 'insertTableColumn') {
    const at = command.atColumn === undefined ? gridCols.length : command.atColumn;
    if (!Number.isInteger(at) || at < 0 || at > gridCols.length)
      throw new OfficeError('operationInvalid', 'Word table column position is invalid.');
    const allocate = paragraphIdAllocator(paragraphIDs(root, body, documentPart));
    const cellMarkup =
      `<${name('tc')}><${name('tcPr')}><${name('tcW')} w:w="${fallbackWidth}" w:type="dxa"/></${name('tcPr')}>` +
      `${insertedParagraph('', '', allocate(), prefix)}</${name('tc')}>`;
    const gridOffset = at < gridCols.length ? gridCols[at]!.start : grid.closeStart;
    return applyBytePatches(documentPart, [
      {
        start: gridOffset,
        end: gridOffset,
        bytes: encode(`<${name('gridCol')} w:w="${fallbackWidth}"/>`)
      },
      ...rows.map((row, rowIndex) => {
        const cells = cellsOf[rowIndex]!;
        const offset = at < cells.length ? cells[at]!.start : row.closeStart;
        return { start: offset, end: offset, bytes: encode(cellMarkup) };
      })
    ]);
  }
  const column = gridCols[command.column];
  if (!column) throw new OfficeError('operationInvalid', 'Word table column is invalid.');
  if (gridCols.length <= 1)
    throw new OfficeError('operationInvalid', 'Word table must retain a column.');
  return applyBytePatches(documentPart, [
    { start: column.start, end: column.end, bytes: new Uint8Array() },
    ...rows.map((row, rowIndex) => {
      const cell = cellsOf[rowIndex]![command.column]!;
      return { start: cell.start, end: cell.end, bytes: new Uint8Array() };
    })
  ]);
}

/** W-05: column widths and row heights in twips (dxa). Widths touch the
 * grid and every row's cell widths, so they need a regular grid like the
 * structural edits; row heights only add a trPr and stay safe on merged
 * tables. Heights are written as hRule=atLeast — content can still grow a
 * row, matching what a manual editor expects from "at least this tall". */
function applyTableSizing(documentPart: Uint8Array, command: TableSizingCommand): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const { table, gridCols, rows } = tableGridOf(body, command.tableId);
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const prefix = table.prefix;
  const name = (local: string): string => xmlName(prefix, local);
  type Patch = { start: number; end: number; bytes: Uint8Array };
  /** Replace `element` when it already exists, else nest `markup` inside a
   * (possibly created) container that must sit first in its parent. */
  const patchInto = (
    parent: XmlElement,
    container: XmlElement | undefined,
    element: XmlElement | undefined,
    containerName: string,
    markup: string
  ): Patch => {
    if (element) return { start: element.start, end: element.end, bytes: encode(markup) };
    if (container && container.children.length)
      return { start: container.openEnd, end: container.openEnd, bytes: encode(markup) };
    if (container)
      return {
        start: container.start,
        end: container.end,
        bytes: encode(`<${name(containerName)}>${markup}</${name(containerName)}>`)
      };
    return {
      start: parent.openEnd,
      end: parent.openEnd,
      bytes: encode(`<${name(containerName)}>${markup}</${name(containerName)}>`)
    };
  };
  if (command.type === 'setRowHeight') {
    const row = rows[command.row];
    if (!row) throw new OfficeError('operationInvalid', 'Word table row is invalid.');
    const trPr = child(row, 'trPr');
    const markup = `<${name('trHeight')} w:val="${command.heightDxa}" w:hRule="atLeast"/>`;
    return applyBytePatches(documentPart, [
      patchInto(row, trPr, trPr ? child(trPr, 'trHeight') : undefined, 'trPr', markup)
    ]);
  }
  const cellsOf = regularCellsOf(gridCols, rows);
  const column = gridCols[command.column];
  if (!column) throw new OfficeError('operationInvalid', 'Word table column is invalid.');
  const patches: Patch[] = [
    {
      start: column.start,
      end: column.end,
      bytes: encode(`<${name('gridCol')} w:w="${command.widthDxa}"/>`)
    }
  ];
  for (const [rowIndex] of rows.entries()) {
    const cell = cellsOf[rowIndex]![command.column]!;
    const tcPr = child(cell, 'tcPr');
    const markup = `<${name('tcW')} w:w="${command.widthDxa}" w:type="dxa"/>`;
    patches.push(patchInto(cell, tcPr, tcPr ? child(tcPr, 'tcW') : undefined, 'tcPr', markup));
  }
  return applyBytePatches(documentPart, patches);
}

/** Each tc of a row with its starting grid column and span. */
function rowCellsOf(row: XmlElement): Array<{ tc: XmlElement; startColumn: number; span: number }> {
  const cells: Array<{ tc: XmlElement; startColumn: number; span: number }> = [];
  let column = 0;
  for (const tc of directChildren(row, WORD, 'tc')) {
    cells.push({ tc, startColumn: column, span: columnSpanOf(tc) });
    column += columnSpanOf(tc);
  }
  return cells;
}

/** All tcPr child elements this product writes, in schema order. */
const TC_PR_ORDER = ['cnfStyle', 'tcW', 'gridSpan', 'vMerge'] as const;
type TcPrName = (typeof TC_PR_ORDER)[number];
type BytePatch = { start: number; end: number; bytes: Uint8Array };

/** Patch several w:tcPr children of one cell in a single batch: replace,
 * order-aware insert, or remove (markup null). Schema order puts cnfStyle,
 * tcW, gridSpan and vMerge before everything else, so a new element inserts
 * after the last of its predecessors that exists. Inserts landing on the
 * same offset merge into one patch in schema order — building each element
 * separately could emit two w:tcPr wrappers for one cell. */
function tcPrPatches(
  tc: XmlElement,
  changes: Array<{ localName: TcPrName; markup: string | null }>,
  prefix: string
): BytePatch[] {
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const name = (local: string): string => xmlName(prefix, local);
  const tcPr = child(tc, 'tcPr');
  const order = (local: string): number => TC_PR_ORDER.indexOf(local as TcPrName);
  const patches: BytePatch[] = [];
  const inserts = new Map<number, Array<{ localName: TcPrName; markup: string }>>();
  for (const change of changes) {
    const element = tcPr ? child(tcPr, change.localName) : undefined;
    if (change.markup === null) {
      if (element)
        patches.push({ start: element.start, end: element.end, bytes: new Uint8Array() });
      continue;
    }
    if (element) {
      patches.push({ start: element.start, end: element.end, bytes: encode(change.markup) });
      continue;
    }
    if (!tcPr) {
      inserts.set(-1, [
        ...(inserts.get(-1) ?? []),
        { localName: change.localName, markup: change.markup }
      ]);
      continue;
    }
    if (!tcPr.children.length) {
      inserts.set(-2, [
        ...(inserts.get(-2) ?? []),
        { localName: change.localName, markup: change.markup }
      ]);
      continue;
    }
    let offset = tcPr.openEnd;
    for (const candidate of TC_PR_ORDER.slice(0, order(change.localName))) {
      const present = child(tcPr, candidate);
      if (present) offset = present.end;
    }
    inserts.set(offset, [
      ...(inserts.get(offset) ?? []),
      { localName: change.localName, markup: change.markup }
    ]);
  }
  const build = (group: Array<{ localName: TcPrName; markup: string }>): string =>
    group.map((item) => item.markup).join('');
  for (const [key, group] of inserts) {
    group.sort((left, right) => order(left.localName) - order(right.localName));
    const markup = build(group);
    if (key === -1)
      patches.push({
        start: tc.openEnd,
        end: tc.openEnd,
        bytes: encode(`<${name('tcPr')}>${markup}</${name('tcPr')}>`)
      });
    else if (key === -2) {
      const empty = tcPr!;
      patches.push({
        start: empty.start,
        end: empty.end,
        bytes: encode(`<${name('tcPr')}>${markup}</${name('tcPr')}>`)
      });
    } else patches.push({ start: key, end: key, bytes: encode(markup) });
  }
  return patches;
}

/** W-05: merge a rectangular cell region into one cell. Horizontal parts
 * move the absorbed cells' paragraphs (byte-identical, ids stable) into the
 * surviving cell of that row; vertical parts add vMerge restart/continue so
 * Word keeps showing each row's content inside the merged region. Regions
 * must tile cell boundaries exactly and may not cross an existing vertical
 * merge or absorb a nested table. */
function applyTableCellMerge(
  documentPart: Uint8Array,
  command: Extract<TableMergeCommand, { type: 'mergeTableCells' }>
): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const { table, gridCols, rows } = tableGridOf(body, command.tableId);
  const prefix = table.prefix;
  const name = (local: string): string => xmlName(prefix, local);
  const width = command.toColumn - command.fromColumn + 1;
  const height = command.toRow - command.fromRow + 1;
  if (width * height < 2)
    throw new OfficeError('operationInvalid', 'Word table merge needs at least two cells.');
  if (command.toRow >= rows.length || command.toColumn >= gridCols.length)
    throw new OfficeError('operationInvalid', 'Word table merge range is outside the table.');
  const regionByRow: XmlElement[][] = [];
  for (let row = command.fromRow; row <= command.toRow; row += 1) {
    const cells = rowCellsOf(rows[row]!);
    const inside = cells.filter(
      (item) =>
        item.startColumn < command.toColumn + 1 && item.startColumn + item.span > command.fromColumn
    );
    const last = inside[inside.length - 1];
    if (
      !inside.length ||
      inside[0]!.startColumn !== command.fromColumn ||
      !last ||
      last.startColumn + last.span !== command.toColumn + 1 ||
      inside.some(
        (item) =>
          item.startColumn < command.fromColumn ||
          item.startColumn + item.span > command.toColumn + 1
      )
    )
      throw new OfficeError(
        'unsupportedFeature',
        'Word table merge must align with cell boundaries.'
      );
    if (inside.some((item) => vMergeStateOf(item.tc) !== undefined))
      throw new OfficeError(
        'unsupportedFeature',
        'Word table merge cannot cross an existing vertical merge.'
      );
    if (inside.some((item) => directChildren(item.tc, WORD, 'tbl').length))
      throw new OfficeError('unsupportedFeature', 'Word table merge cannot absorb a nested table.');
    regionByRow.push(inside.map((item) => item.tc));
  }
  const widths = gridCols.map((col) => Number(attribute(col, 'w')));
  const finite = widths.filter((value) => Number.isFinite(value) && value > 0);
  const fallback = finite.length
    ? Math.round(finite.reduce((sum, value) => sum + value, 0) / finite.length)
    : Math.floor(8306 / Math.max(1, gridCols.length));
  const widthAt = (column: number): number =>
    Number.isFinite(widths[column]) && (widths[column] ?? 0) > 0 ? widths[column]! : fallback;
  const total = Array.from({ length: width }, (_, offset) =>
    widthAt(command.fromColumn + offset)
  ).reduce((sum, value) => sum + value, 0);
  const patches: BytePatch[] = [];
  for (const [index, rowTcs] of regionByRow.entries()) {
    const [keep, ...absorbed] = rowTcs;
    if (!keep) continue;
    const moved = absorbed.flatMap((tc) => directChildren(tc, WORD, 'p'));
    if (moved.length)
      patches.push({
        start: keep.closeStart,
        end: keep.closeStart,
        bytes: moved.reduce<Uint8Array>(
          (acc, paragraph) =>
            new Uint8Array([...acc, ...documentPart.subarray(paragraph.start, paragraph.end)]),
          new Uint8Array()
        )
      });
    for (const tc of absorbed)
      patches.push({ start: tc.start, end: tc.end, bytes: new Uint8Array() });
    patches.push(
      ...tcPrPatches(
        keep,
        [
          { localName: 'tcW', markup: `<${name('tcW')} w:w="${total}" w:type="dxa"/>` },
          ...(width > 1
            ? [
                {
                  localName: 'gridSpan' as const,
                  markup: `<${name('gridSpan')} w:val="${width}"/>`
                }
              ]
            : []),
          ...(height > 1
            ? [
                {
                  localName: 'vMerge' as const,
                  markup: `<${name('vMerge')}${index === 0 ? ' w:val="restart"' : ''}/>`
                }
              ]
            : [])
        ],
        prefix
      )
    );
  }
  return applyBytePatches(documentPart, patches);
}

/** W-05: split a merged cell back into grid cells. All paragraphs stay in
 * the first cell of each row (Word's split behaviour); the freed cells get
 * fresh empty paragraphs. Splitting a vertical merge must target its top
 * (restart) cell and releases the whole chain. */
function applyTableCellSplit(
  documentPart: Uint8Array,
  command: Extract<TableMergeCommand, { type: 'splitTableCell' }>
): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const { table, gridCols, rows } = tableGridOf(body, command.tableId);
  if (command.row >= rows.length || command.column >= gridCols.length)
    throw new OfficeError('operationInvalid', 'Word table split position is outside the table.');
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const prefix = table.prefix;
  const name = (local: string): string => xmlName(prefix, local);
  const anchor = rowCellsOf(rows[command.row]!).find((item) => item.startColumn === command.column);
  if (!anchor)
    throw new OfficeError(
      'unsupportedFeature',
      'Word table split must align with cell boundaries.'
    );
  const mergeState = vMergeStateOf(anchor.tc);
  if (mergeState === 'continue')
    throw new OfficeError(
      'operationInvalid',
      'Word table split must target the top cell of a merged region.'
    );
  if (anchor.span === 1 && mergeState !== 'restart')
    throw new OfficeError('operationInvalid', 'Word table cell is not merged.');
  const allocate = paragraphIdAllocator(paragraphIDs(root, body, documentPart));
  const widths = gridCols.map((col) => Number(attribute(col, 'w')));
  const finite = widths.filter((value) => Number.isFinite(value) && value > 0);
  const fallback = finite.length
    ? Math.round(finite.reduce((sum, value) => sum + value, 0) / finite.length)
    : Math.floor(8306 / Math.max(1, gridCols.length));
  const widthAt = (column: number): number =>
    Number.isFinite(widths[column]) && (widths[column] ?? 0) > 0 ? widths[column]! : fallback;
  /** One tc back to single width: drop gridSpan, narrow tcW, append empty
   * siblings with fresh paragraph ids. */
  const splitSpanOf = (tc: XmlElement, startColumn: number, span: number): BytePatch[] => {
    if (span <= 1) return [];
    const siblings = Array.from({ length: span - 1 }, (_, offset) => {
      const column = startColumn + offset + 1;
      return (
        `<${name('tc')}><${name('tcPr')}><${name('tcW')} w:w="${widthAt(column)}" w:type="dxa"/></${name('tcPr')}>` +
        `${insertedParagraph('', '', allocate(), prefix)}</${name('tc')}>`
      );
    }).join('');
    return [
      ...tcPrPatches(
        tc,
        [
          { localName: 'gridSpan', markup: null },
          {
            localName: 'tcW',
            markup: `<${name('tcW')} w:w="${widthAt(startColumn)}" w:type="dxa"/>`
          }
        ],
        prefix
      ),
      { start: tc.end, end: tc.end, bytes: encode(siblings) }
    ];
  };
  const patches: BytePatch[] = [...splitSpanOf(anchor.tc, command.column, anchor.span)];
  if (mergeState === 'restart') {
    patches.push(...tcPrPatches(anchor.tc, [{ localName: 'vMerge', markup: null }], prefix));
    for (let row = command.row + 1; row < rows.length; row += 1) {
      const below = rowCellsOf(rows[row]!).find((item) => item.startColumn === command.column);
      if (!below || vMergeStateOf(below.tc) !== 'continue') break;
      patches.push(...tcPrPatches(below.tc, [{ localName: 'vMerge', markup: null }], prefix));
      patches.push(...splitSpanOf(below.tc, command.column, below.span));
    }
  }
  return applyBytePatches(documentPart, patches);
}

function pageAttributePatches(
  documentPart: Uint8Array,
  element: XmlElement,
  values: Record<string, string>
): Array<{ start: number; end: number; bytes: Uint8Array }> {
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  let additions = '';
  for (const [name, value] of Object.entries(values)) {
    const existing = element.attrs.find((item) => item.ns === WORD && item.localName === name);
    if (existing) {
      if (existing.value !== value)
        patches.push({ start: existing.valueStart, end: existing.valueEnd, bytes: encode(value) });
    } else additions += ` w:${name}="${value}"`;
  }
  if (additions) {
    const offset = insertionOffset(documentPart, element);
    patches.push({ start: offset, end: offset, bytes: encode(additions) });
  }
  return patches;
}

function applyPageLayout(documentPart: Uint8Array, command: PageLayoutCommand): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const original = pageLayout(body);
  const layout = command.pageLayout;
  let width =
    layout.pageSize === 'A4'
      ? 595.3
      : layout.pageSize === 'Letter'
        ? 612
        : (original['widthPt'] as number);
  let height =
    layout.pageSize === 'A4'
      ? 841.9
      : layout.pageSize === 'Letter'
        ? 792
        : (original['heightPt'] as number);
  const orientation = layout.orientation ?? (original['orientation'] as string);
  if (
    (orientation === 'landscape' && width < height) ||
    (orientation === 'portrait' && width > height)
  )
    [width, height] = [height, width];
  const margins = {
    top: layout.marginTopPt ?? (original['marginTopPt'] as number),
    bottom: layout.marginBottomPt ?? (original['marginBottomPt'] as number),
    left: layout.marginLeftPt ?? (original['marginLeftPt'] as number),
    right: layout.marginRightPt ?? (original['marginRightPt'] as number)
  };
  if (margins.left + margins.right >= width - 36 || margins.top + margins.bottom >= height - 36)
    throw new OfficeError('operationInvalid', 'Word page margins leave too little content area.');
  const sizeValues = {
    w: String(Math.round(width * 20)),
    h: String(Math.round(height * 20)),
    orient: orientation
  };
  const marginValues = Object.fromEntries(
    Object.entries(margins).map(([name, value]) => [name, String(Math.round(value * 20))])
  );
  const section = child(body, 'sectPr');
  const prefix = section?.prefix ?? body.prefix;
  const name = (local: string): string => xmlName(prefix, local);
  const sizeXml = `<${name('pgSz')} w:w="${sizeValues.w}" w:h="${sizeValues.h}" w:orient="${sizeValues.orient}"/>`;
  const marginXml = `<${name('pgMar')} w:top="${marginValues['top']}" w:bottom="${marginValues['bottom']}" w:left="${marginValues['left']}" w:right="${marginValues['right']}"/>`;
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (!section)
    return insertAt(
      documentPart,
      body,
      undefined,
      `<${name('sectPr')}>${sizeXml}${marginXml}</${name('sectPr')}>`
    );
  const size = child(section, 'pgSz');
  const margin = child(section, 'pgMar');
  const patches = [
    ...(size ? pageAttributePatches(documentPart, size, sizeValues) : []),
    ...(margin ? pageAttributePatches(documentPart, margin, marginValues) : [])
  ];
  if (documentPart[section.openEnd - 2] === 47) {
    patches.push({
      start: section.openEnd - 2,
      end: section.openEnd,
      bytes: encode(`>${sizeXml}${marginXml}</${section.rawName}>`)
    });
  } else {
    if (!size) {
      const offset = margin?.start ?? section.closeStart;
      patches.push({ start: offset, end: offset, bytes: encode(sizeXml) });
    }
    if (!margin) {
      const offset = size?.end ?? section.closeStart;
      patches.push({ start: offset, end: offset, bytes: encode(marginXml) });
    }
  }
  return patches.length > 0 ? applyBytePatches(documentPart, patches) : documentPart;
}

interface WordProperty {
  localName: string;
  values: Record<string, string>;
}

const PARAGRAPH_PROPERTY_ORDER = [
  'pStyle',
  'keepNext',
  'keepLines',
  'pageBreakBefore',
  'numPr',
  'spacing',
  'ind',
  'jc',
  'outlineLvl',
  'rPr',
  'sectPr'
];

const RUN_PROPERTY_ORDER = [
  'rStyle',
  'rFonts',
  'b',
  'bCs',
  'i',
  'iCs',
  'caps',
  'smallCaps',
  'strike',
  'color',
  'spacing',
  'w',
  'kern',
  'position',
  'sz',
  'szCs',
  'highlight',
  'u',
  'vertAlign',
  'lang'
];

function escapedWordAttribute(value: string): string {
  return escapeXmlText(value).replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function wordPropertyMarkup(prefix: string, property: WordProperty): string {
  const name = xmlName(prefix, property.localName);
  const values = Object.entries(property.values)
    .map(([key, value]) => ` w:${key}="${escapedWordAttribute(value)}"`)
    .join('');
  return `<${name}${values}/>`;
}

function wordPropertyPatches(
  documentPart: Uint8Array,
  container: XmlElement,
  properties: WordProperty[],
  order: string[]
): Array<{ start: number; end: number; bytes: Uint8Array }> {
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  const missing = new Map<number, WordProperty[]>();
  const children = container.children.filter((node): node is XmlElement => node.kind === 'element');
  const rank = (name: string): number => {
    const index = order.indexOf(name);
    return index < 0 ? order.length : index;
  };
  for (const property of properties) {
    const existing = directChildren(container, WORD, property.localName)[0];
    if (existing) {
      let additions = '';
      for (const [key, value] of Object.entries(property.values)) {
        const attribute = existing.attrs.find((item) => item.ns === WORD && item.localName === key);
        if (attribute) {
          if (attribute.value !== value)
            patches.push({
              start: attribute.valueStart,
              end: attribute.valueEnd,
              bytes: encode(escapedWordAttribute(value))
            });
        } else additions += ` w:${key}="${escapedWordAttribute(value)}"`;
      }
      if (additions) {
        const offset = insertionOffset(documentPart, existing);
        patches.push({ start: offset, end: offset, bytes: encode(additions) });
      }
    } else {
      const next = children.find(
        (node) => node.ns !== WORD || rank(node.localName) > rank(property.localName)
      );
      const offset = next?.start ?? container.closeStart;
      missing.set(offset, [...(missing.get(offset) ?? []), property]);
    }
  }
  if (missing.size === 0) return patches;
  if (documentPart[container.openEnd - 2] === 47) {
    const markup = [...missing.values()]
      .flat()
      .sort((left, right) => rank(left.localName) - rank(right.localName))
      .map((property) => wordPropertyMarkup(container.prefix, property))
      .join('');
    patches.push({
      start: container.openEnd - 2,
      end: container.openEnd,
      bytes: encode(`>${markup}</${container.rawName}>`)
    });
    return patches;
  }
  for (const [offset, entries] of missing) {
    const markup = entries
      .sort((left, right) => rank(left.localName) - rank(right.localName))
      .map((property) => wordPropertyMarkup(container.prefix, property))
      .join('');
    patches.push({ start: offset, end: offset, bytes: encode(markup) });
  }
  return patches;
}

function propertyContainerPatches(
  documentPart: Uint8Array,
  owner: XmlElement,
  containerName: 'pPr' | 'rPr',
  properties: WordProperty[],
  order: string[]
): Array<{ start: number; end: number; bytes: Uint8Array }> {
  if (properties.length === 0) return [];
  const existing = child(owner, containerName);
  if (existing) return wordPropertyPatches(documentPart, existing, properties, order);
  const prefix = owner.prefix;
  const container = xmlName(prefix, containerName);
  const rank = (name: string): number => {
    const index = order.indexOf(name);
    return index < 0 ? order.length : index;
  };
  const markup = `<${container}>${[...properties]
    .sort((left, right) => rank(left.localName) - rank(right.localName))
    .map((property) => wordPropertyMarkup(prefix, property))
    .join('')}</${container}>`;
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (documentPart[owner.openEnd - 2] === 47)
    return [
      {
        start: owner.openEnd - 2,
        end: owner.openEnd,
        bytes: encode(`>${markup}</${owner.rawName}>`)
      }
    ];
  return [{ start: owner.openEnd, end: owner.openEnd, bytes: encode(markup) }];
}

function runStyleProperties(command: RunStyleFields): WordProperty[] {
  const properties: WordProperty[] = [];
  const fonts: Record<string, string> = {};
  if (command.fontLatin !== undefined) {
    fonts['ascii'] = command.fontLatin;
    fonts['hAnsi'] = command.fontLatin;
  }
  if (command.fontEa !== undefined) fonts['eastAsia'] = command.fontEa;
  if (Object.keys(fonts).length > 0) properties.push({ localName: 'rFonts', values: fonts });
  for (const [key, name] of [
    ['bold', 'b'],
    ['italic', 'i'],
    ['underline', 'u']
  ] as const) {
    const value = command[key];
    if (value !== undefined)
      properties.push({
        localName: name,
        values: { val: key === 'underline' ? (value ? 'single' : 'none') : value ? '1' : '0' }
      });
  }
  if (command.fontSizePt !== undefined) {
    const size = String(command.fontSizePt * 2);
    properties.push({ localName: 'sz', values: { val: size } });
    properties.push({ localName: 'szCs', values: { val: size } });
  }
  if (command.textColor !== undefined)
    properties.push({ localName: 'color', values: { val: command.textColor.slice(1) } });
  return properties;
}

function paragraphStyleProperties(command: ParagraphStyleCommand): WordProperty[] {
  const properties: WordProperty[] = [];
  if (command.style !== undefined)
    properties.push({ localName: 'pStyle', values: { val: command.style } });
  const spacing: Record<string, string> = {};
  if (command.lineSpacingPercent !== undefined) {
    spacing['line'] = String(Math.trunc(command.lineSpacingPercent * 2.4));
    spacing['lineRule'] = 'auto';
  }
  if (command.spaceBeforePt !== undefined)
    spacing['before'] = String(Math.trunc(command.spaceBeforePt * 20));
  if (command.spaceAfterPt !== undefined)
    spacing['after'] = String(Math.trunc(command.spaceAfterPt * 20));
  if (Object.keys(spacing).length > 0) properties.push({ localName: 'spacing', values: spacing });
  const indent: Record<string, string> = {};
  if (command.firstLineChars !== undefined)
    indent['firstLineChars'] = String(command.firstLineChars * 100);
  if (command.indentLeftChars !== undefined)
    indent['leftChars'] = String(command.indentLeftChars * 100);
  if (Object.keys(indent).length > 0) properties.push({ localName: 'ind', values: indent });
  // ST_OnOff values, not attribute removal: flipping an existing w:val="0"
  // back on rewrites the attribute instead of leaving a stale off marker.
  if (command.pageBreakBefore !== undefined)
    properties.push({
      localName: 'pageBreakBefore',
      values: { val: command.pageBreakBefore ? '1' : '0' }
    });
  if (command.align !== undefined)
    properties.push({
      localName: 'jc',
      values: { val: command.align === 'justify' ? 'both' : command.align }
    });
  return properties;
}

function paragraphById(
  documentPart: Uint8Array,
  blockId: string
): { paragraph: XmlElement; body: XmlElement } {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const ids = paragraphIDs(root, body, documentPart);
  const paragraph = [...ids.entries()].find(([, id]) => id === blockId)?.[0];
  if (!paragraph) throw new OfficeError('targetMissing', `Word paragraph ${blockId} is missing.`);
  return { paragraph, body };
}

function applyWholeRunStyle(
  documentPart: Uint8Array,
  blockId: string,
  fields: RunStyleFields
): Uint8Array {
  const { paragraph } = paragraphById(documentPart, blockId);
  if (!editableParagraph(paragraph))
    throw new OfficeError('unsupportedFeature', 'Paragraph has fields, links or embedded objects.');
  const properties = runStyleProperties(fields);
  const runs = directChildren(paragraph, WORD, 'r');
  if (runs.length === 0) {
    const run = xmlName(paragraph.prefix, 'r');
    const props = xmlName(paragraph.prefix, 'rPr');
    const text = xmlName(paragraph.prefix, 't');
    const markup = `<${run}><${props}>${properties
      .sort(
        (left, right) =>
          RUN_PROPERTY_ORDER.indexOf(left.localName) - RUN_PROPERTY_ORDER.indexOf(right.localName)
      )
      .map((property) => wordPropertyMarkup(paragraph.prefix, property))
      .join('')}</${props}><${text}/></${run}>`;
    const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
    if (documentPart[paragraph.openEnd - 2] === 47)
      return applyBytePatches(documentPart, [
        {
          start: paragraph.openEnd - 2,
          end: paragraph.openEnd,
          bytes: encode(`>${markup}</${paragraph.rawName}>`)
        }
      ]);
    return applyBytePatches(documentPart, [
      { start: paragraph.closeStart, end: paragraph.closeStart, bytes: encode(markup) }
    ]);
  }
  const patches = runs.flatMap((run) =>
    propertyContainerPatches(documentPart, run, 'rPr', properties, RUN_PROPERTY_ORDER)
  );
  return patches.length > 0 ? applyBytePatches(documentPart, patches) : documentPart;
}

function rangeRunCanSplit(run: XmlElement): boolean {
  return run.children.every((node) => {
    if (node.kind === 'text') return node.text.trim() === '';
    if (node.kind !== 'element') return false;
    if (node.ns !== WORD) return false;
    if (node.localName === 'rPr') return true;
    if (node.localName === 't') return node.attrs.every((item) => item.rawName === 'xml:space');
    if (node.localName === 'tab') return node.attrs.length === 0;
    if (node.localName === 'br')
      return node.attrs.every(
        (item) => item.ns === WORD && item.localName === 'type' && item.value === 'textWrapping'
      );
    return false;
  });
}

function applyRangeRunStyle(documentPart: Uint8Array, command: RunStyleCommand): Uint8Array {
  const { paragraph } = paragraphById(documentPart, command.blockId);
  if (!editableParagraph(paragraph))
    throw new OfficeError('unsupportedFeature', 'Paragraph has fields, links or embedded objects.');
  const value = wordText(paragraph);
  const scalars = [...value];
  const start = command.start!;
  const end = start + command.count!;
  if (end > scalars.length)
    throw new OfficeError('operationInvalid', 'Word run range exceeds its paragraph.');
  const codeUnitStart = scalars.slice(0, start).join('').length;
  const codeUnitEnd = scalars.slice(0, end).join('').length;
  const boundaries = new Set<number>([0, value.length]);
  for (const segment of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(value))
    boundaries.add(segment.index);
  if (!boundaries.has(codeUnitStart) || !boundaries.has(codeUnitEnd))
    throw new OfficeError('unsupportedFeature', 'Word run range splits a grapheme.');
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
  const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
  const properties = runStyleProperties(command);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  let cursor = 0;
  for (const run of directChildren(paragraph, WORD, 'r')) {
    const runScalars = [...wordText(run)];
    const from = Math.max(0, start - cursor);
    const to = Math.min(runScalars.length, end - cursor);
    cursor += runScalars.length;
    if (from >= to) continue;
    if (from === 0 && to === runScalars.length) {
      patches.push(
        ...propertyContainerPatches(documentPart, run, 'rPr', properties, RUN_PROPERTY_ORDER)
      );
      continue;
    }
    if (!rangeRunCanSplit(run))
      throw new OfficeError(
        'unsupportedFeature',
        'Word run has content that cannot be split safely.'
      );
    const originalProps = child(run, 'rPr');
    const propsText = originalProps
      ? decode(documentPart.subarray(originalProps.start, originalProps.end))
      : '';
    let formattedProps: string;
    if (originalProps) {
      const localPatches = wordPropertyPatches(
        documentPart,
        originalProps,
        properties,
        RUN_PROPERTY_ORDER
      ).map((patch) => ({
        ...patch,
        start: patch.start - originalProps.start,
        end: patch.end - originalProps.start
      }));
      formattedProps = decode(
        localPatches.length > 0
          ? applyBytePatches(
              documentPart.subarray(originalProps.start, originalProps.end),
              localPatches
            )
          : documentPart.subarray(originalProps.start, originalProps.end)
      );
    } else {
      const name = xmlName(run.prefix, 'rPr');
      formattedProps = `<${name}>${[...properties]
        .sort(
          (left, right) =>
            RUN_PROPERTY_ORDER.indexOf(left.localName) - RUN_PROPERTY_ORDER.indexOf(right.localName)
        )
        .map((property) => wordPropertyMarkup(run.prefix, property))
        .join('')}</${name}>`;
    }
    const open = decode(documentPart.subarray(run.start, run.openEnd));
    const close = decode(documentPart.subarray(run.closeStart, run.end));
    const fragment = (text: string, props: string): string =>
      text === '' ? '' : `${open}${props}${textParts(text, run.prefix)}${close}`;
    const replacement =
      fragment(runScalars.slice(0, from).join(''), propsText) +
      fragment(runScalars.slice(from, to).join(''), formattedProps) +
      fragment(runScalars.slice(to).join(''), propsText);
    patches.push({ start: run.start, end: run.end, bytes: encode(replacement) });
  }
  if (patches.length === 0)
    throw new OfficeError('operationInvalid', 'Word run range has no editable text.');
  return applyBytePatches(documentPart, patches);
}

/** Scalar ranges of the runs that already sit inside w:hyperlink wrappers,
 * in paragraph order (same scalar semantics as setRunStyle ranges). */
function linkedRangesOf(
  paragraph: XmlElement
): Array<{ start: number; count: number; hyperlink: XmlElement }> {
  const ranges: Array<{ start: number; count: number; hyperlink: XmlElement }> = [];
  let cursor = 0;
  for (const node of paragraph.children) {
    if (node.kind !== 'element' || node.ns !== WORD) continue;
    if (node.localName === 'hyperlink') {
      const count = [...wordText(node)].length;
      if (count > 0) ranges.push({ start: cursor, count, hyperlink: node });
      cursor += count;
    } else if (node.localName === 'r') {
      cursor += [...wordText(node)].length;
    }
  }
  return ranges;
}

/** The prefix bound to the relationships namespace on the document root,
 * adding an xmlns:r declaration when the root declares no binding for it
 * (engine-created documents ship without one). */
function relationshipPrefix(
  documentPart: Uint8Array,
  root: XmlElement
): { part: Uint8Array; prefix: string } {
  const declared = root.attrs.find(
    (item) => item.rawName.startsWith('xmlns:') && item.value === WORD_REL
  );
  if (declared) return { part: documentPart, prefix: declared.rawName.slice('xmlns:'.length) };
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  // openEnd sits just past '>'; the declaration belongs before it.
  const patched = applyBytePatches(documentPart, [
    { start: root.openEnd - 1, end: root.openEnd - 1, bytes: encode(` xmlns:r="${WORD_REL}"`) }
  ]);
  return { part: patched, prefix: 'r' };
}

/** Run properties markup for linked text: the Hyperlink character style rides
 * first inside rPr (schema order), replacing any earlier rStyle — the same
 * single-character-style semantics Word applies when formatting a link. A bare
 * wrapper without the style renders as plain text in Word and WPS. */
function linkedRunProps(propsText: string, prefix: string): string {
  const element = (local: string): string => xmlName(prefix, local);
  const style = `<${element('rStyle')} w:val="Hyperlink"/>`;
  if (propsText === '' || /<[^>]*\brPr\b[^>]*\/>/.test(propsText))
    return `<${element('rPr')}>${style}</${element('rPr')}>`;
  const existing = /<[^>]*\brStyle\b[^>]*>/.exec(propsText);
  if (existing) return propsText.replace(existing[0], style);
  return propsText.replace(/<[^>]*\brPr\b[^>]*>/, (open) => `${open}${style}`);
}

/** Wraps the covered runs of one paragraph in a single w:hyperlink element.
 * Partially covered runs are split (byte-identical fragments, rPr preserved);
 * the wrap tags ride inside the split replacement or as zero-length inserts
 * around fully covered runs, so one applyBytePatches call lands the whole
 * link. Covered runs take the Hyperlink character style so real Office apps
 * paint them as links. Ranges may not overlap an existing link or split a
 * grapheme. */
function applyInsertHyperlink(
  documentPart: Uint8Array,
  command: Extract<HyperlinkCommand, { type: 'insertHyperlink' }>,
  rId: string,
  rPrefix: string
): Uint8Array {
  const { paragraph } = paragraphById(documentPart, command.blockId);
  if (!linkEditableParagraph(paragraph))
    throw new OfficeError('unsupportedFeature', 'Paragraph has fields, links or embedded objects.');
  const value = wordText(paragraph);
  const scalars = [...value];
  const start = command.start;
  const end = start + command.count;
  if (end > scalars.length)
    throw new OfficeError('operationInvalid', 'Word hyperlink range exceeds its paragraph.');
  const codeUnitStart = scalars.slice(0, start).join('').length;
  const codeUnitEnd = scalars.slice(0, end).join('').length;
  const boundaries = new Set<number>([0, value.length]);
  for (const segment of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(value))
    boundaries.add(segment.index);
  if (!boundaries.has(codeUnitStart) || !boundaries.has(codeUnitEnd))
    throw new OfficeError('unsupportedFeature', 'Word hyperlink range splits a grapheme.');
  for (const range of linkedRangesOf(paragraph)) {
    if (range.start < end && start < range.start + range.count)
      throw new OfficeError(
        'unsupportedFeature',
        'Word hyperlink range overlaps an existing link.'
      );
  }
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
  const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
  const name = xmlName(paragraph.prefix, 'hyperlink');
  const history = paragraph.prefix ? ` ${paragraph.prefix}:history="1"` : '';
  const open = `<${name} ${rPrefix}:id="${rId}"${history}>`;
  const close = `</${name}>`;
  // Covered content pieces in order. `before`/`after` hold the byte-identical
  // fragments of a partially covered run that stay outside the link (empty
  // for fully covered runs); `inside` is the covered fragment markup. Fully
  // covered runs additionally carry `stylePatch`, which swaps their rPr for
  // the Hyperlink-styled variant without touching other run bytes.
  const pieces: Array<{
    absStart: number;
    absEnd: number;
    before: string;
    inside: string;
    after: string;
    split: boolean;
    stylePatch: { start: number; end: number; bytes: Uint8Array };
  }> = [];
  let cursor = 0;
  // Walk every child in order, not just direct runs: existing hyperlinks
  // consume scalars too (their runs are not direct children), and the range
  // may not touch them — the overlap check above already guaranteed that, so
  // here they only advance the cursor.
  for (const node of paragraph.children) {
    if (node.kind !== 'element' || node.ns !== WORD) continue;
    if (node.localName === 'hyperlink') {
      cursor += [...wordText(node)].length;
      continue;
    }
    if (node.localName !== 'r') continue;
    const run = node;
    const runScalars = [...wordText(run)];
    const from = Math.max(0, start - cursor);
    const to = Math.min(runScalars.length, end - cursor);
    cursor += runScalars.length;
    if (from >= to) continue;
    if (from === 0 && to === runScalars.length) {
      const props = child(run, 'rPr');
      const styled = linkedRunProps(
        props ? decode(documentPart.subarray(props.start, props.end)) : '',
        run.prefix
      );
      pieces.push({
        absStart: run.start,
        absEnd: run.end,
        before: '',
        inside: '',
        after: '',
        split: false,
        // Covered runs always carry text, so the run tag is never
        // self-closing: patching the rPr (or inserting one after the open
        // tag) stays inside the run.
        stylePatch: props
          ? { start: props.start, end: props.end, bytes: encode(styled) }
          : { start: run.openEnd, end: run.openEnd, bytes: encode(styled) }
      });
      continue;
    }
    if (!rangeRunCanSplit(run))
      throw new OfficeError(
        'unsupportedFeature',
        'Word run has content that cannot be split safely.'
      );
    const originalProps = child(run, 'rPr');
    const propsText = originalProps
      ? decode(documentPart.subarray(originalProps.start, originalProps.end))
      : '';
    const openTag = decode(documentPart.subarray(run.start, run.openEnd));
    const closeTag = decode(documentPart.subarray(run.closeStart, run.end));
    const fragment = (text: string, props: string): string =>
      text === '' ? '' : `${openTag}${props}${textParts(text, run.prefix)}${closeTag}`;
    pieces.push({
      absStart: run.start,
      absEnd: run.end,
      before: fragment(runScalars.slice(0, from).join(''), propsText),
      inside: fragment(runScalars.slice(from, to).join(''), linkedRunProps(propsText, run.prefix)),
      after: fragment(runScalars.slice(to).join(''), propsText),
      split: true,
      stylePatch: { start: run.start, end: run.start, bytes: encode('') }
    });
  }
  if (pieces.length === 0)
    throw new OfficeError('operationInvalid', 'Word hyperlink range has no editable text.');
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  for (const [index, piece] of pieces.entries()) {
    const first = index === 0;
    const last = index === pieces.length - 1;
    if (!piece.split) {
      if (first) patches.push({ start: piece.absStart, end: piece.absStart, bytes: encode(open) });
      if (piece.stylePatch.bytes.length > 0) patches.push(piece.stylePatch);
      if (last) patches.push({ start: piece.absEnd, end: piece.absEnd, bytes: encode(close) });
      continue;
    }
    // Wrap tags ride inside the split replacement: before + open + inside +
    // close + after, all in one patch.
    patches.push({
      start: piece.absStart,
      end: piece.absEnd,
      bytes: encode(
        `${piece.before}${first ? open : ''}${piece.inside}${last ? close : ''}${piece.after}`
      )
    });
  }
  return applyBytePatches(documentPart, patches);
}

/** Unwraps the hyperlink whose scalar range contains `start`; the runs stay
 * byte-identical apart from dropping the Hyperlink character style insertion
 * added, so removing a link restores plain text both structurally and
 * visually. The external relationship is left in place — Word drops unused
 * rels itself on the next save, and keeping it makes the edit a pure
 * document.xml patch. */
function applyRemoveHyperlink(
  documentPart: Uint8Array,
  command: Extract<HyperlinkCommand, { type: 'removeHyperlink' }>
): Uint8Array {
  const { paragraph } = paragraphById(documentPart, command.blockId);
  if (!linkEditableParagraph(paragraph))
    throw new OfficeError('unsupportedFeature', 'Paragraph has fields, links or embedded objects.');
  const range = linkedRangesOf(paragraph).find(
    (item) => command.start >= item.start && command.start < item.start + item.count
  );
  if (!range) throw new OfficeError('operationInvalid', 'Word offset is not inside a link.');
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [
    { start: range.hyperlink.start, end: range.hyperlink.openEnd, bytes: encode('') },
    { start: range.hyperlink.closeStart, end: range.hyperlink.end, bytes: encode('') }
  ];
  for (const run of directChildren(range.hyperlink, WORD, 'r')) {
    const props = child(run, 'rPr');
    const style = props ? child(props, 'rStyle') : undefined;
    if (!style || attribute(style, 'val') !== 'Hyperlink') continue;
    patches.push({ start: style.start, end: style.end, bytes: encode('') });
  }
  return applyBytePatches(documentPart, patches);
}

/** Content width in EMU from the body sectPr (page minus margins); falls back
 * to A4 defaults when the section is absent. Images never overflow the text
 * column: a wider image scales down with its aspect ratio kept. */
function contentWidthEmu(body: XmlElement): number {
  const section = child(body, 'sectPr');
  const size = section ? child(section, 'pgSz') : undefined;
  const margin = section ? child(section, 'pgMar') : undefined;
  const widthTwips = size ? Number(attribute(size, 'w')) : 11906;
  const left = margin ? Number(attribute(margin, 'left')) : 1800;
  const right = margin ? Number(attribute(margin, 'right')) : 1800;
  if (!Number.isFinite(widthTwips) || widthTwips <= 0) return 8306 * 635;
  const safeSides = [left, right].every((side) => Number.isFinite(side) && side >= 0)
    ? left + right
    : 3600;
  return Math.max(1_270_000, Math.round((widthTwips - safeSides) * 635));
}

/** One inline picture in its own fresh paragraph, mirroring insertParagraph
 * anchoring (afterBlockId, or append at the body end). The wp/a/pic
 * namespaces are declared on wp:inline itself so imported roots without them
 * stay untouched; the embed prefix is the root r prefix resolved by the
 * caller, so the drawing never declares the relationships namespace itself. */
function applyInsertImage(
  documentPart: Uint8Array,
  command: InsertImageCommand,
  part: WordImagePart,
  rPrefix: string
): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const ids = paragraphIDs(root, body, documentPart);
  const named = new Map([...ids].map(([paragraph, id]) => [id, paragraph]));
  const afterBlockId = command.afterBlockId ?? '';
  const anchor = afterBlockId ? named.get(afterBlockId) : undefined;
  if (afterBlockId && !anchor)
    throw new OfficeError('targetMissing', `Word paragraph ${afterBlockId} is missing.`);
  // Defaults render at 96 dpi (1 px = 9525 EMU); explicit points win. Both
  // keep the aspect ratio when the content width forces a scale-down.
  let cx =
    command.widthPt !== undefined && command.heightPt !== undefined
      ? Math.round(command.widthPt * 12_700)
      : part.widthPx * 9525;
  let cy =
    command.heightPt !== undefined && command.widthPt !== undefined
      ? Math.round(command.heightPt * 12_700)
      : part.heightPx * 9525;
  const maxWidth = contentWidthEmu(body);
  if (cx > maxWidth) {
    cy = Math.max(1, Math.round((cy * maxWidth) / cx));
    cx = maxWidth;
  }
  cx = Math.max(1, cx);
  cy = Math.max(1, cy);
  let docPrId = 1;
  walkElements(root, (node) => {
    if (node.ns === DRAWING_WORDPROCESSING && node.localName === 'docPr') {
      const value = Number(attr(node, 'id'));
      if (Number.isInteger(value)) docPrId = Math.max(docPrId, value + 1);
    }
  });
  const name = (command.name ?? `Picture ${docPrId}`).slice(0, 120).replaceAll('\t', ' ');
  const nameValue = escapeXmlText(name).replaceAll('"', '&quot;');
  const allocate = paragraphIdAllocator(ids);
  const paragraphTag = xmlName(body.prefix, 'p');
  const runTag = xmlName(body.prefix, 'r');
  const drawingTag = xmlName(body.prefix, 'drawing');
  const markup =
    `<${paragraphTag} w14:paraId="${allocate().toString(16).padStart(8, '0').toUpperCase()}">` +
    `<${runTag}><${drawingTag}>` +
    `<wp:inline xmlns:wp="${DRAWING_WORDPROCESSING}" xmlns:a="${DRAWING_MAIN}" xmlns:pic="${DRAWING_PICTURE}" distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="${nameValue}"/>` +
    `<a:graphic><a:graphicData uri="${DRAWING_PICTURE}">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${nameValue}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip ${rPrefix}:embed="${part.relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline>` +
    `</${drawingTag}></${runTag}></${paragraphTag}>`;
  return insertAt(documentPart, body, anchor, markup);
}

function applyParagraphFormatting(
  documentPart: Uint8Array,
  command: ParagraphStyleCommand
): Uint8Array {
  const { paragraph } = paragraphById(documentPart, command.blockId);
  if (!editableParagraph(paragraph))
    throw new OfficeError('unsupportedFeature', 'Paragraph has fields, links or embedded objects.');
  const properties = paragraphStyleProperties(command);
  const patches = propertyContainerPatches(
    documentPart,
    paragraph,
    'pPr',
    properties,
    PARAGRAPH_PROPERTY_ORDER
  );
  const withParagraph = patches.length > 0 ? applyBytePatches(documentPart, patches) : documentPart;
  return RUN_STYLE_FIELDS.some((field) => command[field] !== undefined)
    ? applyWholeRunStyle(withParagraph, command.blockId, command)
    : withParagraph;
}

interface WordComposeParagraph {
  type: 'paragraph';
  text: string;
  style: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  bold?: boolean;
  fontSizePt?: number;
}

interface WordComposeTable {
  type: 'table';
  rows: string[][];
}

interface WordComposePlan {
  kind: 'docx';
  title: string;
  replaceExisting: boolean;
  pageLayout?: PageLayoutCommand['pageLayout'];
  blocks: Array<WordComposeParagraph | WordComposeTable>;
}

function parseWordComposePlan(raw: unknown): WordComposePlan {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new OfficeError('operationInvalid', 'Word compose plan is invalid.');
  const plan = raw as Record<string, unknown>;
  if (
    Object.keys(plan).some(
      (key) => !['kind', 'title', 'replaceExisting', 'pageLayout', 'blocks'].includes(key)
    ) ||
    plan['kind'] !== 'docx' ||
    typeof plan['title'] !== 'string' ||
    plan['title'].trim() === '' ||
    [...plan['title']].length > 1_024 ||
    !validWordText(plan['title']) ||
    (plan['replaceExisting'] !== undefined && typeof plan['replaceExisting'] !== 'boolean') ||
    !Array.isArray(plan['blocks']) ||
    plan['blocks'].length < 1 ||
    plan['blocks'].length > 500
  )
    throw new OfficeError(
      'operationInvalid',
      'Word compose plan requires a bounded title and blocks.'
    );
  let pageLayout: PageLayoutCommand['pageLayout'] | undefined;
  if (plan['pageLayout'] !== undefined)
    pageLayout = (
      textCommands([
        { type: 'setPageLayout', pageLayout: plan['pageLayout'] }
      ])[0] as PageLayoutCommand
    ).pageLayout;
  const blocks: WordComposePlan['blocks'] = [];
  let characters = [...plan['title']].length;
  let cells = 0;
  for (const rawBlock of plan['blocks']) {
    if (typeof rawBlock !== 'object' || rawBlock === null || Array.isArray(rawBlock))
      throw new OfficeError('operationInvalid', 'Word compose block is invalid.');
    const block = rawBlock as Record<string, unknown>;
    if (block['type'] === 'paragraph') {
      if (
        Object.keys(block).some(
          (key) => !['type', 'text', 'style', 'align', 'bold', 'fontSizePt'].includes(key)
        ) ||
        (block['text'] !== undefined &&
          (typeof block['text'] !== 'string' || !validWordText(block['text']))) ||
        (block['style'] !== undefined &&
          (typeof block['style'] !== 'string' ||
            [...block['style']].length > 120 ||
            !validWordText(block['style']))) ||
        (block['align'] !== undefined &&
          !['left', 'center', 'right', 'justify'].includes(block['align'] as string)) ||
        (block['bold'] !== undefined && typeof block['bold'] !== 'boolean') ||
        (block['fontSizePt'] !== undefined &&
          (typeof block['fontSizePt'] !== 'number' ||
            !Number.isFinite(block['fontSizePt']) ||
            block['fontSizePt'] < 1 ||
            block['fontSizePt'] > 400 ||
            !Number.isInteger(block['fontSizePt'] * 2)))
      )
        throw new OfficeError('operationInvalid', 'Word compose paragraph is invalid.');
      const text = (block['text'] as string | undefined) ?? '';
      characters += [...text].length;
      blocks.push({
        type: 'paragraph',
        text,
        style: (block['style'] as string | undefined) ?? '',
        ...(block['align'] === undefined
          ? {}
          : { align: block['align'] as 'left' | 'center' | 'right' | 'justify' }),
        ...(block['bold'] === undefined ? {} : { bold: block['bold'] as boolean }),
        ...(block['fontSizePt'] === undefined ? {} : { fontSizePt: block['fontSizePt'] as number })
      });
    } else if (block['type'] === 'table') {
      if (
        Object.keys(block).some((key) => !['type', 'rows'].includes(key)) ||
        !Array.isArray(block['rows']) ||
        block['rows'].length < 1 ||
        block['rows'].length > 100 ||
        !Array.isArray(block['rows'][0]) ||
        block['rows'][0].length < 1 ||
        block['rows'][0].length > 20
      )
        throw new OfficeError('operationInvalid', 'Word compose table is invalid.');
      const columns = block['rows'][0].length;
      cells += block['rows'].length * columns;
      if (cells > 10_000)
        throw new OfficeError(
          'operationInvalid',
          'Word compose plan exceeds its table cell limit.'
        );
      const rows: string[][] = [];
      for (const row of block['rows']) {
        if (
          !Array.isArray(row) ||
          row.length !== columns ||
          row.some((value) => typeof value !== 'string' || !validWordText(value))
        )
          throw new OfficeError('operationInvalid', 'Word compose table values are invalid.');
        characters += row.reduce((total: number, value: string) => total + [...value].length, 0);
        rows.push(row as string[]);
      }
      blocks.push({ type: 'table', rows });
    } else throw new OfficeError('operationInvalid', 'Word compose block type is unsupported.');
    if (characters > 500_000)
      throw new OfficeError('operationInvalid', 'Word compose plan exceeds its character limit.');
  }
  return {
    kind: 'docx',
    title: plan['title'].trim(),
    replaceExisting: (plan['replaceExisting'] as boolean | undefined) ?? false,
    ...(pageLayout === undefined ? {} : { pageLayout }),
    blocks
  };
}

function composedParagraph(block: WordComposeParagraph, id: number, prefix: string): string {
  const name = (local: string): string => xmlName(prefix, local);
  const props: WordProperty[] = [];
  if (block.style) props.push({ localName: 'pStyle', values: { val: block.style } });
  if (block.align)
    props.push({
      localName: 'jc',
      values: { val: block.align === 'justify' ? 'both' : block.align }
    });
  const pPr = props.length
    ? `<${name('pPr')}>${props.map((property) => wordPropertyMarkup(prefix, property)).join('')}</${name('pPr')}>`
    : '';
  const runProps = runStyleProperties({
    ...(block.bold === undefined ? {} : { bold: block.bold }),
    ...(block.fontSizePt === undefined ? {} : { fontSizePt: block.fontSizePt })
  });
  const rPr = runProps.length
    ? `<${name('rPr')}>${runProps
        .sort(
          (left, right) =>
            RUN_PROPERTY_ORDER.indexOf(left.localName) - RUN_PROPERTY_ORDER.indexOf(right.localName)
        )
        .map((property) => wordPropertyMarkup(prefix, property))
        .join('')}</${name('rPr')}>`
    : '';
  const run =
    block.text || rPr
      ? `<${name('r')}>${rPr}${block.text ? textParts(block.text, prefix) : `<${name('t')}/>`}</${name('r')}>`
      : '';
  return `<${name('p')} w14:paraId="${id.toString(16).padStart(8, '0').toUpperCase()}">${pPr}${run}</${name('p')}>`;
}

function composedTable(rows: string[][], allocate: () => number, prefix: string): string {
  const name = (local: string): string => xmlName(prefix, local);
  const width = Math.floor(8306 / rows[0]!.length);
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((edge) => `<${name(edge)} w:val="single" w:sz="4" w:color="D4DAE2"/>`)
    .join('');
  const grid = rows[0]!.map(() => `<${name('gridCol')} w:w="${width}"/>`).join('');
  const lines = rows
    .map((values, rowIndex) => {
      const cells = values
        .map((value) => {
          const paragraph = composedParagraph(
            {
              type: 'paragraph',
              text: value,
              style: '',
              ...(rowIndex === 0 ? { bold: true } : {})
            },
            allocate(),
            prefix
          );
          return `<${name('tc')}><${name('tcPr')}><${name('tcW')} w:w="${width}" w:type="dxa"/></${name('tcPr')}>${paragraph}</${name('tc')}>`;
        })
        .join('');
      return `<${name('tr')}>${cells}</${name('tr')}>`;
    })
    .join('');
  return `<${name('tbl')}><${name('tblPr')}><${name('tblW')} w:w="0" w:type="auto"/><${name('tblBorders')}>${borders}</${name('tblBorders')}></${name('tblPr')}><${name('tblGrid')}>${grid}</${name('tblGrid')}>${lines}</${name('tbl')}>`;
}

interface WordSegment {
  node: XmlElement;
  text: string;
}

function wordSegments(paragraph: XmlElement): WordSegment[] {
  const segments: WordSegment[] = [];
  walkElements(paragraph, (node) => {
    if (node.ns === WORD && ['t', 'tab', 'br', 'cr'].includes(node.localName))
      segments.push({ node, text: wordText(node) });
  });
  return segments;
}

function textParts(text: string, prefix: string): string {
  const name = (local: string): string => (prefix ? `${prefix}:${local}` : local);
  let result = '';
  let plain = '';
  const flush = (): void => {
    if (plain !== '') {
      result += `<${name('t')} xml:space="preserve">${escapeXmlText(plain)}</${name('t')}>`;
      plain = '';
    }
  };
  for (const symbol of text) {
    if (symbol === '\n' || symbol === '\t') {
      flush();
      result += `<${name(symbol === '\n' ? 'br' : 'tab')}/>`;
    } else plain += symbol;
  }
  flush();
  return result || `<${name('t')} xml:space="preserve"></${name('t')}>`;
}

function paragraphTextPatches(
  documentPart: Uint8Array,
  paragraph: XmlElement,
  updatedText: string
): Array<{ start: number; end: number; bytes: Uint8Array }> {
  if (!editableParagraph(paragraph))
    throw new OfficeError(
      'operationUnsupported',
      'Paragraph has fields, links or embedded objects.'
    );
  const segments = wordSegments(paragraph);
  const before = [...segments.map((segment) => segment.text).join('')];
  const after = [...updatedText];
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix])
    prefix += 1;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - suffix - 1] === after[after.length - suffix - 1]
  )
    suffix += 1;
  if (prefix === before.length && prefix === after.length) return [];
  const replacement = after.slice(prefix, after.length - suffix).join('');
  const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
  if (segments.length === 0) {
    const wordPrefix = paragraph.prefix;
    const run = wordPrefix ? `${wordPrefix}:r` : 'r';
    const markup = `<${run}>${textParts(updatedText, wordPrefix)}</${run}>`;
    if (documentPart[paragraph.openEnd - 2] === 47) {
      const start = paragraph.openEnd - 2;
      return [
        { start, end: paragraph.openEnd, bytes: encode(`>${markup}</${paragraph.rawName}>`) }
      ];
    }
    return [{ start: paragraph.closeStart, end: paragraph.closeStart, bytes: encode(markup) }];
  }
  const end = before.length - suffix;
  let cursor = 0;
  let inserted = false;
  const patches: Array<{ start: number; end: number; bytes: Uint8Array }> = [];
  for (const segment of segments) {
    const runes = [...segment.text];
    const start = cursor;
    const stop = cursor + runes.length;
    cursor = stop;
    if (prefix === end) {
      if (inserted || prefix < start || prefix > stop) continue;
    } else if (stop <= prefix || start >= end) continue;
    const left = Math.max(0, Math.min(runes.length, prefix - start));
    const right = Math.max(0, Math.min(runes.length, end - start));
    const middle = inserted ? '' : replacement;
    inserted = true;
    patches.push({
      start: segment.node.start,
      end: segment.node.end,
      bytes: encode(
        textParts(
          runes.slice(0, left).join('') + middle + runes.slice(right).join(''),
          segment.node.prefix
        )
      )
    });
  }
  if (!inserted)
    throw new OfficeError('operationInvalid', 'Word edit could not find its source span.');
  return patches;
}

function editParagraph(documentPart: Uint8Array, blockId: string, updatedText: string): Uint8Array {
  const root = parseXml(documentPart);
  const body = child(root, 'body');
  if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
  const ids = paragraphIDs(root, body, documentPart);
  const paragraph = [...ids.entries()].find(([, id]) => id === blockId)?.[0];
  if (!paragraph) throw new OfficeError('targetMissing', `Word paragraph ${blockId} is missing.`);
  const patches = paragraphTextPatches(documentPart, paragraph, updatedText);
  return patches.length > 0 ? applyBytePatches(documentPart, patches) : documentPart;
}

export class DocxFormatEngine {
  capabilities(): Record<string, unknown> {
    return {
      format: 'docx',
      protocolVersion: 'office.commands.v1',
      templates: ['blank', 'report', 'minutes'],
      commands: [
        'setTextBody',
        'replaceTextRange',
        'replaceAllText',
        'insertParagraph',
        'deleteParagraph',
        'insertTable',
        'insertTableRow',
        'deleteTableRow',
        'insertTableColumn',
        'deleteTableColumn',
        'setColumnWidth',
        'setRowHeight',
        'mergeTableCells',
        'splitTableCell',
        'insertHyperlink',
        'removeHyperlink',
        'insertImage',
        'setPageLayout',
        'setPageDecorations',
        'setParagraphStyle',
        'setParagraphList',
        'setRunStyle'
      ],
      commandSchemas: {
        insertParagraph: {
          type: 'object',
          required: ['type', 'text'],
          additionalProperties: false,
          properties: {
            type: { const: 'insertParagraph' },
            text: { type: 'string' },
            style: { type: 'string', minLength: 1, maxLength: 120 },
            afterBlockId: { type: 'string', pattern: '^(?:p[1-9]\\d{0,9})?$' }
          }
        },
        insertTable: {
          type: 'object',
          required: ['type', 'rows', 'columns'],
          additionalProperties: false,
          properties: {
            type: { const: 'insertTable' },
            afterBlockId: { type: 'string', pattern: '^(?:p[1-9]\\d{0,9})?$' },
            rows: { type: 'integer', minimum: 1, maximum: 20 },
            columns: { type: 'integer', minimum: 1, maximum: 10 }
          }
        },
        setTextBody: {
          type: 'object',
          required: ['type', 'blockId', 'text'],
          additionalProperties: false,
          properties: {
            type: { const: 'setTextBody' },
            blockId: { type: 'string', pattern: '^p[1-9]\\d{0,9}$' },
            text: { type: 'string' }
          }
        }
      },
      paragraphWorkflow:
        'DOCX commands execute sequentially. To append a section, batch insertParagraph commands in reading order and omit afterBlockId on every command: each paragraph is appended to the document body. Reusing the same afterBlockId inserts each paragraph immediately after that anchor, reversing their order. Do not guess new blockIds; inspect the saved revision before addressing new paragraphs. To update an existing paragraph use setTextBody with blockId and text; deleteParagraph accepts blockId.',
      tableWorkflow:
        'insertTable creates empty cells. Inspect the saved revision for each table-cell paragraph blockId, then write cell text with setTextBody using the new version and digest.'
    };
  }

  compose(content: Uint8Array, rawPlan: unknown): DocxResult {
    const plan = parseWordComposePlan(rawPlan);
    const archive = new OoxmlPackage(content);
    let documentPart = ensureParagraphIDs(archive.part('word/document.xml'));
    const root = parseXml(documentPart);
    const body = child(root, 'body');
    if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
    const allocate = paragraphIdAllocator(paragraphIDs(root, body, documentPart));
    const prefix = body.prefix;
    const first = plan.blocks[0]!;
    const hasTitle =
      first.type === 'paragraph' &&
      ['Title', 'Heading1'].includes(first.style) &&
      first.text.trim() === plan.title;
    const blocks: string[] = [];
    const styles = new Set<string>(['Title', 'Normal']);
    if (!hasTitle)
      blocks.push(
        composedParagraph(
          { type: 'paragraph', text: plan.title, style: 'Title' },
          allocate(),
          prefix
        )
      );
    for (const block of plan.blocks) {
      if (block.type === 'paragraph') {
        blocks.push(composedParagraph(block, allocate(), prefix));
        if (block.style) styles.add(block.style);
      } else blocks.push(composedTable(block.rows, allocate, prefix));
    }
    const markup = blocks.join('');
    if (plan.replaceExisting && documentPart[body.openEnd - 2] !== 47) {
      const section = child(body, 'sectPr');
      documentPart = applyBytePatches(documentPart, [
        {
          start: body.openEnd,
          end: section?.start ?? body.closeStart,
          bytes: new TextEncoder().encode(markup)
        }
      ]);
    } else documentPart = insertAt(documentPart, body, undefined, markup);
    if (plan.pageLayout)
      documentPart = applyPageLayout(documentPart, {
        type: 'setPageLayout',
        pageLayout: plan.pageLayout
      });
    const updated = archive.replace('word/document.xml', documentPart);
    return this.inspect(ensureDocxStyles(updated, [...styles]));
  }

  search(content: Uint8Array, find: string, blockId = ''): DocxResult {
    if (find === '' || !validWordText(find) || [...find].length > 256)
      throw new OfficeError('operationInvalid', 'Word search text is invalid.');
    const archive = new OoxmlPackage(content);
    const documentPart = archive.part('word/document.xml');
    const root = parseXml(documentPart);
    const body = child(root, 'body');
    if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
    const ids = paragraphIDs(root, body, documentPart);
    const selected = new Set<string>();
    if (blockId !== '') {
      const blocks = this.inspect(content).metadata['blocks'] as Array<Record<string, unknown>>;
      for (const block of blocks) {
        if (block['blockId'] === blockId && block['type'] !== 'table')
          selected.add(block['blockId'] as string);
        if (block['table'] === blockId) selected.add(block['blockId'] as string);
      }
      if (selected.size === 0)
        throw new OfficeError('targetMissing', `Word block ${blockId} is missing.`);
    }
    const locations: Array<Record<string, unknown>> = [];
    let matchCount = 0;
    let replaceable = true;
    for (const paragraph of ids.keys()) {
      const id = ids.get(paragraph)!;
      if (blockId !== '' && !selected.has(id)) continue;
      const value = wordText(paragraph);
      const boundaries = new Set<number>([0, value.length]);
      for (const segment of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(value))
        boundaries.add(segment.index);
      let cursor = 0;
      while (cursor < value.length) {
        const start = value.indexOf(find, cursor);
        if (start < 0) break;
        const end = start + find.length;
        const safe = editableParagraph(paragraph) && boundaries.has(start) && boundaries.has(end);
        if (!safe) replaceable = false;
        matchCount += 1;
        if (locations.length < 100) {
          const startCharacter = [...value.slice(0, start)].length;
          locations.push({
            blockId: id,
            startCharacter,
            endCharacter: startCharacter + [...find].length,
            replaceable: safe
          });
        }
        if (matchCount > 10_000) break;
        cursor = end;
      }
      if (matchCount > 10_000) break;
    }
    return {
      document: content,
      metadata: {
        textSearch: {
          matchCount,
          matchesTruncated: matchCount > 10_000,
          locationsTruncated: matchCount > locations.length,
          replaceable: replaceable && matchCount <= 10_000,
          locations
        }
      }
    };
  }

  apply(
    content: Uint8Array,
    rawCommands: unknown,
    _host?: unknown,
    assets?: Map<string, Uint8Array>
  ): DocxResult {
    const commands = textCommands(rawCommands);
    const hyperlinks = ensureHyperlinkRels(
      content,
      commands
        .filter(
          (command): command is Extract<HyperlinkCommand, { type: 'insertHyperlink' }> =>
            command.type === 'insertHyperlink'
        )
        .map((command) => command.url)
    );
    const images = ensureImageParts(
      hyperlinks.content,
      commands.filter((command): command is InsertImageCommand => command.type === 'insertImage'),
      assets
    );
    const numbering = ensureDocxNumbering(images.content, {
      bullet: listWants(commands, 'bullet'),
      decimal: listWants(commands, 'decimal')
    });
    const decorated = applyPageDecorations(
      numbering.content,
      commands.filter(
        (command): command is Extract<PageDecorationCommand, { type: 'setPageDecorations' }> =>
          command.type === 'setPageDecorations'
      )
    );
    const archive = new OoxmlPackage(decorated);
    let documentPart = ensureParagraphIDs(archive.part('word/document.xml'));
    let rPrefix = 'r';
    if (hyperlinks.ids.length > 0 || images.entries.length > 0) {
      const namespaced = relationshipPrefix(documentPart, parseXml(documentPart));
      documentPart = namespaced.part;
      rPrefix = namespaced.prefix;
    }
    let linkIndex = 0;
    let imageIndex = 0;
    for (const command of commands) {
      if (command.type === 'replaceAllText') {
        documentPart = bulkReplace(documentPart, command);
        continue;
      }
      if (command.type === 'setPageLayout') {
        documentPart = applyPageLayout(documentPart, command);
        continue;
      }
      if (command.type === 'setPageDecorations') continue;
      if (command.type === 'setParagraphStyle') {
        documentPart = applyParagraphFormatting(documentPart, command);
        continue;
      }
      if (command.type === 'setParagraphList') {
        documentPart = applyParagraphList(documentPart, command, numbering.ids);
        continue;
      }
      if (command.type === 'setRunStyle') {
        documentPart =
          command.start === undefined
            ? applyWholeRunStyle(documentPart, command.blockId, command)
            : applyRangeRunStyle(documentPart, command);
        continue;
      }
      if (
        command.type === 'insertParagraph' ||
        command.type === 'deleteParagraph' ||
        command.type === 'insertTable'
      ) {
        documentPart = applyStructure(documentPart, command);
        continue;
      }
      if (
        command.type === 'insertTableRow' ||
        command.type === 'deleteTableRow' ||
        command.type === 'insertTableColumn' ||
        command.type === 'deleteTableColumn'
      ) {
        documentPart = applyTableStructure(documentPart, command);
        continue;
      }
      if (command.type === 'setColumnWidth' || command.type === 'setRowHeight') {
        documentPart = applyTableSizing(documentPart, command);
        continue;
      }
      if (command.type === 'mergeTableCells') {
        documentPart = applyTableCellMerge(documentPart, command);
        continue;
      }
      if (command.type === 'splitTableCell') {
        documentPart = applyTableCellSplit(documentPart, command);
        continue;
      }
      if (command.type === 'insertHyperlink') {
        documentPart = applyInsertHyperlink(
          documentPart,
          command,
          hyperlinks.ids[linkIndex]!,
          rPrefix
        );
        linkIndex += 1;
        continue;
      }
      if (command.type === 'removeHyperlink') {
        documentPart = applyRemoveHyperlink(documentPart, command);
        continue;
      }
      if (command.type === 'insertImage') {
        documentPart = applyInsertImage(
          documentPart,
          command,
          images.entries[imageIndex]!,
          rPrefix
        );
        imageIndex += 1;
        continue;
      }
      const root = parseXml(documentPart);
      const body = child(root, 'body');
      if (!body) throw new OfficeError('packageInvalid', 'Word document has no body.');
      const ids = paragraphIDs(root, body, documentPart);
      const paragraph = [...ids.entries()].find(([, id]) => id === command.blockId)?.[0];
      if (!paragraph)
        throw new OfficeError('targetMissing', `Word paragraph ${command.blockId} is missing.`);
      const original = [...wordText(paragraph)];
      let updated = command.text;
      if (command.type === 'replaceTextRange') {
        const start = command.start!;
        const count = command.count!;
        if (start > original.length || start + count > original.length)
          throw new OfficeError('operationInvalid', 'Word text range exceeds its paragraph.');
        updated =
          original.slice(0, start).join('') + command.text + original.slice(start + count).join('');
      }
      if (!validWordText(updated))
        throw new OfficeError('operationInvalid', 'Word text exceeds its limit.');
      documentPart = editParagraph(documentPart, command.blockId, updated);
    }
    const updated = archive.replace('word/document.xml', documentPart);
    const styles = commands
      .filter(
        (command): command is InsertParagraphCommand | ParagraphStyleCommand =>
          command.type === 'insertParagraph' || command.type === 'setParagraphStyle'
      )
      .map((command) => command.style)
      .filter((style): style is string => style !== undefined);
    // Linked runs reference the Hyperlink character style; without a style
    // definition real Office apps render the URL as plain text (batch 31
    // WPS verification finding).
    if (commands.some((command) => command.type === 'insertHyperlink')) styles.push('Hyperlink');
    const styled = ensureDocxStyles(updated, styles);
    return this.inspect(styled);
  }

  create(title: string, template: string, blank = false): DocxResult {
    if (!['', 'blank', 'report', 'minutes'].includes(template))
      throw new OfficeError('operationInvalid', 'Unknown Word template.');
    const name = [...title.trim()].slice(0, 120).join('') || '未命名文档';
    if (
      [...name].some((symbol) => {
        const code = symbol.codePointAt(0)!;
        return code < 32 || code === 0xfffe || code === 0xffff;
      })
    )
      throw new OfficeError('operationInvalid', 'Word title contains invalid XML text.');
    const document = packDocx(name, template, blank);
    return this.inspect(document);
  }

  export(content: Uint8Array): DocxResult {
    const inspected = this.inspect(content);
    return { document: content, metadata: { kind: 'docx', title: inspected.metadata['title'] } };
  }

  /** Honest Word → PDF layout (FLOW-AT-10): the source document is never
   *  rewritten; degradation (substituted fonts, skipped media) rides metadata. */
  async renderPdf(
    content: Uint8Array,
    options?: import('./pdf-options.js').PdfExportOptions
  ): Promise<DocxResult> {
    const inspected = this.inspect(content);
    const pdf = await renderDocxPdf(
      content,
      inspected.metadata as unknown as import('./docx-pdf.js').LayoutView,
      options
    );
    return {
      document: pdf.bytes,
      metadata: { kind: 'docx', title: inspected.metadata['title'], pdf: pdf.metadata }
    };
  }

  render(content: Uint8Array): Record<string, unknown> {
    return this.inspect(content).metadata;
  }

  inspect(content: Uint8Array): DocxResult {
    const archive = new OoxmlPackage(content);
    const documentPart = archive.part('word/document.xml');
    const root = parseXml(documentPart);
    if (root.ns !== WORD || root.localName !== 'document')
      throw new OfficeError('packageInvalid', 'Word document root is invalid.');
    const body = child(root, 'body');
    if (!body) throw new OfficeError('packageInvalid', 'Word document body is missing.');
    const ids = paragraphIDs(root, body, documentPart);
    const linkUrls = hyperlinkUrlMap(archive, root);
    const imageMedia = imageMediaMap(archive);
    const blocks: Array<Record<string, unknown>> = [];
    let tables = 0;
    let paragraphs = 0;
    let characters = 0;
    for (const node of body.children) {
      if (node.kind !== 'element' || node.ns !== WORD) continue;
      if (node.localName === 'p') {
        blocks.push(paragraphView(node, ids.get(node)!, 'paragraph', linkUrls, imageMedia));
        paragraphs += 1;
        characters += [...wordText(node)].length;
      } else if (node.localName === 'tbl') {
        tables += 1;
        // True grid coordinates: a gridSpan cell occupies several grid
        // columns and shifts everything after it, so cell indexes are not
        // grid columns. vMerge continuations stay at their own coordinates
        // but carry a marker; the restart cell carries the region's rowSpan.
        const gridCols = directChildren(child(node, 'tblGrid') ?? node, WORD, 'gridCol');
        const rowElements = directChildren(node, WORD, 'tr');
        const spansByRow = rowElements.map((row) =>
          directChildren(row, WORD, 'tc').map((cell) => columnSpanOf(cell))
        );
        const startColumns = spansByRow.map((spans) => {
          const starts: number[] = [];
          let column = 0;
          for (const span of spans) {
            starts.push(column);
            column += span;
          }
          return starts;
        });
        const cellIndexAt = (rowIndex: number, gridColumn: number): number =>
          startColumns[rowIndex]?.indexOf(gridColumn) ?? -1;
        const mergeStates = rowElements.map((row) =>
          directChildren(row, WORD, 'tc').map((cell) => vMergeStateOf(cell))
        );
        const rowSpanFrom = (rowIndex: number, gridColumn: number): number => {
          let span = 1;
          while (rowIndex + span < rowElements.length) {
            const below = cellIndexAt(rowIndex + span, gridColumn);
            const state = below >= 0 ? mergeStates[rowIndex + span]![below] : undefined;
            if (state !== 'continue') break;
            span += 1;
          }
          return span;
        };
        let columns = gridCols.length;
        for (const [rowIndex, row] of rowElements.entries()) {
          const cells = directChildren(row, WORD, 'tc');
          const starts = startColumns[rowIndex]!;
          columns = Math.max(
            columns,
            starts.length ? starts[starts.length - 1]! + spansByRow[rowIndex]!.at(-1)! : 0
          );
          for (const [cellIndex, cell] of cells.entries()) {
            const gridColumn = starts[cellIndex]!;
            const columnSpan = spansByRow[rowIndex]![cellIndex]!;
            const mergeState = mergeStates[rowIndex]![cellIndex];
            const rowSpan = mergeState === 'restart' ? rowSpanFrom(rowIndex, gridColumn) : 1;
            for (const paragraph of paragraphsUnder(cell)) {
              blocks.push({
                ...paragraphView(paragraph, ids.get(paragraph)!, 'cell', linkUrls, imageMedia),
                table: `t${tables}`,
                row: rowIndex,
                column: gridColumn,
                ...(columnSpan > 1 ? { columnSpan } : {}),
                ...(rowSpan > 1 ? { rowSpan } : {}),
                ...(mergeState === 'continue' ? { continuation: true } : {})
              });
              paragraphs += 1;
              characters += [...wordText(paragraph)].length;
            }
          }
        }
        const widths = gridCols.map((col) => Number(attribute(col, 'w')));
        const cantSplit = rowElements.map((row) => {
          const trPr = child(row, 'trPr');
          return trPr !== undefined && child(trPr, 'cantSplit') !== undefined;
        });
        blocks.push({
          blockId: `t${tables}`,
          type: 'table',
          rows: rowElements.length,
          columns,
          ...(widths.every((width) => Number.isFinite(width) && width > 0)
            ? { columnWidths: widths }
            : {}),
          rowHeights: rowElements.map((row) => {
            const trPr = child(row, 'trPr');
            const height = trPr ? child(trPr, 'trHeight') : undefined;
            const value = height ? Number(attribute(height, 'val')) : NaN;
            return Number.isFinite(value) && value > 0 ? value : null;
          }),
          // Only carried when at least one row declares it, so plain tables
          // keep their exact historical view shape.
          ...(cantSplit.some(Boolean) ? { rowCantSplit: cantSplit } : {})
        });
      }
    }
    let title = '';
    if (archive.has('docProps/core.xml')) {
      const core = parseXml(archive.part('docProps/core.xml'));
      const name = directChildren(core, DC, 'title')[0];
      if (name) title = nodeText(name).trim();
    }
    applyListViews(archive, blocks);
    return {
      document: content,
      metadata: {
        kind: 'docx',
        title,
        blocks,
        styles: styleViews(archive, blocks),
        pageLayout: pageLayout(body),
        decorations: pageDecorations(archive, body),
        statistics: { paragraphs, tables, characters }
      }
    };
  }
}
