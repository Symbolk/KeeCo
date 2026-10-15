import {
  OfficeError,
  applyBytePatches,
  escapeXmlText,
  parseXml,
  walkElements,
  type XmlElement,
  type XmlNode
} from '@keeco/office-kernel';
import { OoxmlPackage } from './ooxml-package.js';

type Patch = { start: number; end: number; bytes: Uint8Array };
const equal = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
function overlap(): never {
  throw new OfficeError(
    'versionConflict',
    'A later edit overlaps this operation; the complete current document was retained.'
  );
}
const name = (node: XmlNode) =>
  node.kind === 'element' ? `${node.ns}:${node.localName}` : node.kind;
const raw = (bytes: Uint8Array, node: XmlNode) => bytes.subarray(node.start, node.end);
const attributeValue = (value: string) =>
  escapeXmlText(value)
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
    .replaceAll('\t', '&#9;')
    .replaceAll('\n', '&#10;')
    .replaceAll('\r', '&#13;');

/** Positional anchors may be used only after the host has proved that all
 * intervening commits preserve paragraph/object ordering. Keyed cells and
 * objects retain their own identities; text equality never creates an ID. */
export function inversePreservesAnchors(
  format: string,
  commands: readonly unknown[] | undefined
): boolean {
  const types: Record<string, readonly string[]> = {
    docx: [
      'setTextBody',
      'replaceTextRange',
      'replaceAllText',
      'setParagraphStyle',
      'setRunStyle',
      'setPageLayout'
    ],
    xlsx: ['setTableCell', 'setCellFormula', 'setColumnWidth', 'setRowHeight'],
    pptx: [
      'setTextBody',
      'replaceTextRange',
      'setNotes',
      'setTransform',
      'setElementStyle',
      'setParagraphProps',
      'setTableCell'
    ]
  };
  return Boolean(
    commands?.length &&
    commands.every(
      (command) =>
        typeof command === 'object' &&
        command !== null &&
        'type' in command &&
        types[format]?.includes(String(command.type))
    )
  );
}

function keys(nodes: XmlElement[]): string[] | undefined {
  const counts = new Map<string, number>();
  for (const node of nodes) counts.set(name(node), (counts.get(name(node)) ?? 0) + 1);
  const result = nodes.map((node) => {
    const id = node.attrs.find((a) =>
      ['id', 'Id', 'r', 'sheetId', 'paraId', 'PartName'].includes(a.localName)
    );
    if (id) return `${name(node)}:${id.ns}:${id.localName}:${id.value}`;
    if (['sp', 'pic', 'graphicFrame', 'cxnSp', 'grpSp'].includes(node.localName)) {
      let objectId: string | undefined;
      walkElements(node, (child) => {
        if (child.localName === 'cNvPr' && objectId === undefined)
          objectId = child.attrs.find((a) => a.localName === 'id')?.value;
      });
      if (objectId !== undefined) return `${name(node)}:object:${objectId}`;
    }
    return counts.get(name(node)) === 1 ? name(node) : undefined;
  });
  if (!result.every((key): key is string => key !== undefined)) return undefined;
  if (new Set(result).size !== result.length) overlap();
  return result;
}
function elementsOnly(node: XmlElement): XmlElement[] | undefined {
  if (
    node.children.some(
      (child) => child.kind !== 'element' && !(child.kind === 'text' && child.text.trim() === '')
    )
  )
    return undefined;
  return node.children.filter((child): child is XmlElement => child.kind === 'element');
}

function mergeXml(before: Uint8Array, after: Uint8Array, current: Uint8Array): Uint8Array {
  const patches: Patch[] = [];
  function merge(b: XmlNode, a: XmlNode, c: XmlNode): void {
    if (equal(raw(before, b), raw(after, a))) return;
    if (equal(raw(after, a), raw(current, c))) {
      patches.push({ start: c.start, end: c.end, bytes: raw(before, b) });
      return;
    }
    if (
      b.kind !== 'element' ||
      a.kind !== 'element' ||
      c.kind !== 'element' ||
      name(b) !== name(a) ||
      name(a) !== name(c) ||
      b.rawName !== a.rawName ||
      a.rawName !== c.rawName
    )
      overlap();
    const bm = new Map(b.attrs.map((value) => [value.rawName, value]));
    const am = new Map(a.attrs.map((value) => [value.rawName, value]));
    const cm = new Map(c.attrs.map((value) => [value.rawName, value]));
    const restoredAttributes: string[] = [];
    for (const key of new Set([...bm.keys(), ...am.keys()])) {
      const old = bm.get(key),
        post = am.get(key),
        now = cm.get(key);
      if (old?.value === post?.value && old?.ns === post?.ns) continue;
      // Changing a namespace while independently edited descendants remain
      // would reinterpret their names; reject instead of repairing by guess.
      if (
        key === 'xmlns' ||
        key.startsWith('xmlns:') ||
        now?.value !== post?.value ||
        now?.ns !== post?.ns
      )
        overlap();
      if (now && old)
        patches.push({
          start: now.valueStart,
          end: now.valueEnd,
          bytes: Buffer.from(attributeValue(old.value))
        });
      else if (now) {
        const prefix = Buffer.from(current.subarray(c.start, now.valueStart)).toString();
        const tail = prefix.match(/\s+([^\s=]+)\s*=\s*["']$/);
        if (!tail || tail[1] !== key) overlap();
        patches.push({
          start: now.valueStart - Buffer.byteLength(tail[0]),
          end: now.valueEnd + 1,
          bytes: new Uint8Array()
        });
      } else if (old) restoredAttributes.push(`${old.rawName}="${attributeValue(old.value)}"`);
    }
    if (restoredAttributes.length) {
      const empty = Buffer.from(current.subarray(c.start, c.openEnd)).toString().endsWith('/>');
      const at = c.openEnd - (empty ? 2 : 1);
      patches.push({
        start: at,
        end: at,
        bytes: Buffer.from(' ' + restoredAttributes.join(' '))
      });
    }
    const be = elementsOnly(b),
      ae = elementsOnly(a),
      ce = elementsOnly(c);
    const bk = be && keys(be),
      ak = ae && keys(ae),
      ck = ce && keys(ce);
    if (be && ae && ce && bk && ak && ck) {
      const bmap = new Map(bk.map((k, i) => [k, be[i]!])),
        amap = new Map(ak.map((k, i) => [k, ae[i]!])),
        cmap = new Map(ck.map((k, i) => [k, ce[i]!]));
      const common = bk.filter((k) => amap.has(k));
      if (common.join('\n') !== ak.filter((k) => bmap.has(k)).join('\n')) overlap();
      const inserts = new Map<number, Uint8Array[]>();
      for (const key of new Set([...bk, ...ak])) {
        const old = bmap.get(key),
          post = amap.get(key),
          now = cmap.get(key);
        if (old && post) {
          if (!now) {
            if (equal(raw(before, old), raw(after, post))) continue;
            overlap();
          }
          merge(old, post, now);
        } else if (post) {
          if (!now || !equal(raw(after, post), raw(current, now))) overlap();
          patches.push({ start: now.start, end: now.end, bytes: new Uint8Array() });
        } else if (old) {
          if (now) overlap();
          const following = bk.slice(bk.indexOf(key) + 1).find((k) => cmap.has(k));
          const at = following ? cmap.get(following)!.start : c.closeStart;
          inserts.set(at, [...(inserts.get(at) ?? []), raw(before, old)]);
        }
      }
      for (const [at, bytes] of inserts)
        patches.push({ start: at, end: at, bytes: Buffer.concat(bytes) });
      return;
    }
    if (b.children.length !== a.children.length || a.children.length !== c.children.length)
      overlap();
    for (let index = 0; index < a.children.length; index++) {
      const old = b.children[index]!,
        post = a.children[index]!,
        now = c.children[index]!;
      if (name(old) !== name(post) || name(post) !== name(now)) overlap();
      merge(old, post, now);
    }
  }
  merge(parseXml(before), parseXml(after), parseXml(current));
  const result = applyBytePatches(current, patches);
  parseXml(result);
  return result;
}

/** Three-way reversal over actual immutable OPC bytes. Unchanged parts use
 * the current ZIP's original local records, including unsupported parts. */
export function reverseOoxml(
  beforeBytes: Uint8Array,
  afterBytes: Uint8Array,
  currentBytes: Uint8Array
): Uint8Array {
  const before = new OoxmlPackage(beforeBytes),
    after = new OoxmlPackage(afterBytes),
    current = new OoxmlPackage(currentBytes);
  const replacements: Record<string, Uint8Array> = Object.create(null) as Record<
    string,
    Uint8Array
  >;
  const removals: string[] = [];
  for (const part of new Set([...before.names(), ...after.names()])) {
    const old = before.has(part) ? before.part(part) : undefined,
      post = after.has(part) ? after.part(part) : undefined,
      now = current.has(part) ? current.part(part) : undefined;
    if (old && post && equal(old, post)) continue;
    if (/\/(styles|sharedStrings)\.xml$/.test(part) && !equal(afterBytes, currentBytes))
      throw new OfficeError(
        'versionConflict',
        'Shared style or string definitions require reference-aware reversal; the complete current document was retained.'
      );
    if (!old) {
      if (!post || !now || !equal(post, now)) overlap();
      removals.push(part);
      continue;
    }
    if (!post) {
      if (now) overlap();
      replacements[part] = old;
      continue;
    }
    if (!now) overlap();
    if (equal(post, now)) {
      replacements[part] = old;
      continue;
    }
    // Numeric references into these append-only tables cannot be shifted or
    // removed without a complete reference migration. Keep the whole group.
    if (!/\.(xml|rels)$/i.test(part)) overlap();
    replacements[part] = mergeXml(old, post, now);
  }
  const replaced = current.replaceParts(replacements);
  return removals.length ? new OoxmlPackage(replaced).removeParts(removals) : replaced;
}
