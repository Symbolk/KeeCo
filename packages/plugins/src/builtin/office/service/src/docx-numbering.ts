import { packagePath as posix } from './package-path.js';
import {
  applyBytePatches,
  attr,
  directChildren,
  parseXml,
  type XmlElement
} from '@keeco/office-kernel';
import { OoxmlPackage } from './ooxml-package.js';

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
const encode = (s: string) => new TextEncoder().encode(s);
const child = (node: XmlElement, name: string) => directChildren(node, WORD, name)[0];
const value = (node: XmlElement | undefined, name = 'val') =>
  node ? (attr(node, name, WORD) ?? '') : '';
const tag = (node: XmlElement, name: string) => (node.prefix ? `${node.prefix}:${name}` : name);
function append(bytes: Uint8Array, markup: string) {
  const root = parseXml(bytes);
  return applyBytePatches(
    bytes,
    bytes[root.openEnd - 2] === 47
      ? [
          {
            start: root.openEnd - 2,
            end: root.openEnd,
            bytes: encode(`>${markup}</${root.rawName}>`)
          }
        ]
      : [{ start: root.closeStart, end: root.closeStart, bytes: encode(markup) }]
  );
}
function wordNamespace(bytes: Uint8Array) {
  const root = parseXml(bytes);
  if (root.attrs.some((a) => a.rawName === 'xmlns:w' && a.value === WORD)) return bytes;
  return applyBytePatches(bytes, [
    {
      start: root.openEnd - (bytes[root.openEnd - 2] === 47 ? 2 : 1),
      end: root.openEnd - (bytes[root.openEnd - 2] === 47 ? 2 : 1),
      bytes: encode(` xmlns:w="${WORD}"`)
    }
  ]);
}
function numberingPart(archive: OoxmlPackage) {
  const relations = 'word/_rels/document.xml.rels';
  if (archive.has(relations)) {
    for (const node of directChildren(parseXml(archive.part(relations)), REL, 'Relationship')) {
      if (attr(node, 'Type') !== TYPE || attr(node, 'TargetMode') === 'External') continue;
      const target = attr(node, 'Target') ?? '';
      if (/[\\:?#]/.test(target)) continue;
      const part = posix.normalize(
        target.startsWith('/') ? target.slice(1) : posix.join('word', target)
      );
      if (!part.startsWith('../') && archive.has(part)) return part;
    }
  }
  return archive.has('word/numbering.xml') ? 'word/numbering.xml' : undefined;
}

/** Add standard OOXML numbering to the built-in list paragraph styles.
 * Existing numbering definitions and unrelated ZIP parts are preserved. */
export function ensureDocxListStyles(
  content: Uint8Array,
  requested: readonly string[]
): Uint8Array {
  const lists = [...new Set(requested)].filter((style) =>
    ['ListBullet', 'ListNumber'].includes(style)
  );
  if (!lists.length) return content;
  const archive = new OoxmlPackage(content);
  if (!archive.has('word/styles.xml')) return content;
  let styles = archive.part('word/styles.xml');
  const definitions = directChildren(parseXml(styles), WORD, 'style');
  const missing = lists.flatMap((name) => {
    const style = definitions.find((node) => value(node, 'styleId') === name);
    return style && !child(child(style, 'pPr') ?? style, 'numPr') ? [{ name, style }] : [];
  });
  if (!missing.length) return content;
  const part = numberingPart(archive) ?? 'word/numbering.xml';
  let numbering = archive.has(part)
    ? wordNamespace(archive.part(part))
    : encode(`<w:numbering xmlns:w="${WORD}"></w:numbering>`);
  const root = parseXml(numbering);
  let numId = Math.max(
    0,
    ...directChildren(root, WORD, 'num').map((n) => Number(value(n, 'numId')) || 0)
  );
  let abstractId = Math.max(
    -1,
    ...directChildren(root, WORD, 'abstractNum').map((n) => Number(value(n, 'abstractNumId')) || 0)
  );
  const stylePatches = [];
  for (const { name, style } of missing) {
    numId++;
    abstractId++;
    const bullet = name === 'ListBullet';
    const abstract = `<w:abstractNum w:abstractNumId="${abstractId}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${bullet ? 'bullet' : 'decimal'}"/><w:lvlText w:val="${bullet ? '•' : '%1.'}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="720"/></w:tabs><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`;
    const firstNumber = directChildren(parseXml(numbering), WORD, 'num')[0];
    numbering = firstNumber
      ? applyBytePatches(numbering, [
          { start: firstNumber.start, end: firstNumber.start, bytes: encode(abstract) }
        ])
      : append(numbering, abstract);
    numbering = append(
      numbering,
      `<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstractId}"/></w:num>`
    );
    const props = child(style, 'pPr');
    const numPr = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>`;
    const local = props
      ? append(styles.subarray(props.start, props.end), numPr)
      : encode(`<w:pPr>${numPr}</w:pPr>`);
    stylePatches.push(
      props
        ? { start: props.start, end: props.end, bytes: local }
        : { start: style.closeStart, end: style.closeStart, bytes: local }
    );
  }
  styles = applyBytePatches(styles, stylePatches);
  const replacements: Record<string, Uint8Array> = { 'word/styles.xml': styles, [part]: numbering };
  const relPath = 'word/_rels/document.xml.rels';
  const relations = archive.has(relPath)
    ? archive.part(relPath)
    : encode(`<Relationships xmlns="${REL}"></Relationships>`);
  const relRoot = parseXml(relations);
  if (!directChildren(relRoot, REL, 'Relationship').some((node) => attr(node, 'Type') === TYPE)) {
    const ids = new Set(
      directChildren(relRoot, REL, 'Relationship').map((node) => attr(node, 'Id'))
    );
    let id = 'rIdKeeCoNumbering';
    while (ids.has(id)) id += 'N';
    replacements[relPath] = append(
      relations,
      `<${tag(relRoot, 'Relationship')} Id="${id}" Type="${TYPE}" Target="${posix.relative('word', part)}"/>`
    );
  }
  const types = archive.part('[Content_Types].xml');
  const typesRoot = parseXml(types);
  if (
    !typesRoot.children.some(
      (node) => node.kind === 'element' && attr(node, 'PartName') === '/' + part
    )
  )
    replacements['[Content_Types].xml'] = append(
      types,
      `<${tag(typesRoot, 'Override')} PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>`
    );
  return archive.replaceParts(replacements);
}

function numberLabel(number: number, format: string) {
  if (format === 'lowerLetter' || format === 'upperLetter') {
    let label = '';
    for (let n = number; n > 0; n = Math.floor((n - 1) / 26))
      label = String.fromCharCode(97 + ((n - 1) % 26)) + label;
    return format === 'upperLetter' ? label.toUpperCase() : label;
  }
  return String(number);
}

/** Resolve native list markers without inserting them into editable paragraph text. */
export function applyDocxListLabels(archive: OoxmlPackage, blocks: Array<Record<string, unknown>>) {
  const part = numberingPart(archive);
  if (!part) return;
  const root = parseXml(archive.part(part));
  const abstracts = new Map(
    directChildren(root, WORD, 'abstractNum').map((node) => [value(node, 'abstractNumId'), node])
  );
  const nums = new Map(
    directChildren(root, WORD, 'num').map((node) => [value(node, 'numId'), node])
  );
  const counters = new Map<string, number[]>();
  for (const block of blocks) {
    const format = block['format'] as Record<string, unknown> | undefined;
    const id = String(format?.['numberingId'] ?? '');
    const depth = Number(format?.['listLevel'] ?? 0);
    const num = nums.get(id);
    const abstract = num && abstracts.get(value(child(num, 'abstractNumId')));
    const level =
      abstract &&
      directChildren(abstract, WORD, 'lvl').find((node) => Number(value(node, 'ilvl')) === depth);
    if (!num || !level || !Number.isInteger(depth) || depth < 0 || depth > 8 || id === '0')
      continue;
    const kind = value(child(level, 'numFmt'));
    const pattern = value(child(level, 'lvlText'));
    if (!['bullet', 'decimal', 'lowerLetter', 'upperLetter'].includes(kind)) continue;
    const override = directChildren(num, WORD, 'lvlOverride').find(
      (node) => Number(value(node, 'ilvl')) === depth
    );
    const start = Number(
      value(override && child(override, 'startOverride')) || value(child(level, 'start')) || 1
    );
    const values = counters.get(id) ?? [];
    values[depth] = values[depth] === undefined ? start : values[depth]! + 1;
    values.length = depth + 1;
    counters.set(id, values);
    const label =
      kind === 'bullet'
        ? /^[\uE000-\uF8FF]$/.test(pattern)
          ? '•'
          : pattern || '•'
        : pattern.replace(/%([1-9])/g, (_match, index) =>
            numberLabel(values[Number(index) - 1] ?? 1, kind)
          );
    block['list'] = { label, level: depth, format: kind };
  }
}
