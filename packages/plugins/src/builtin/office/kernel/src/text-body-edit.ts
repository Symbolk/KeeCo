import { utf8Decode, utf8Encode } from './bytes.js';
import { OfficeError } from './protocol.js';
import { planTextBodyEdit } from './text/text-edit.js';
import { applyBytePatches, directChildren, NS, type XmlElement } from './xml.js';

/** Reuse complete native run XML, changing only text nodes when a run is split.
 * Paragraph properties and untouched paragraphs are copied from their source. */
export function preserveTextBodyRuns(
  bytes: Uint8Array,
  paragraphs: XmlElement[],
  text: string
): string {
  if (!paragraphs.length)
    throw new OfficeError(
      'unsupportedFeature',
      'This text body has no native paragraph to preserve.'
    );
  const raw = (node: XmlElement) => utf8Decode(bytes.subarray(node.start, node.end));
  const sources = paragraphs.map((paragraph) => {
    const runs = paragraph.children.filter(
      (child): child is XmlElement =>
        child.kind === 'element' &&
        child.ns === NS.drawing &&
        ['r', 'fld', 'br'].includes(child.localName)
    );
    return {
      paragraph,
      runs,
      textRuns: runs.map((run) => {
        const texts = directChildren(run, NS.drawing, 't');
        if (run.localName !== 'r' || texts.length !== 1)
          throw new OfficeError(
            'unsupportedFeature',
            'Structural text editing requires ordinary native text runs; fields and soft breaks are preserved by leaving this text body unchanged.'
          );
        const node = texts[0]!;
        const text = node.children
          .map((child) => (child.kind === 'text' ? child.text : ''))
          .join('');
        return { text, node, run };
      })
    };
  });
  const plan = planTextBodyEdit(
    sources.map((source) => ({ runs: source.textRuns })),
    text
  );
  return plan
    .map((paragraph) => {
      const source = sources[paragraph.paragraphIndex]!;
      const value = paragraph.runs.map((run) => run.text).join('');
      if (
        value === source.textRuns.map((run) => run.text).join('') &&
        paragraph.runs.every((run) => run.paragraphIndex === paragraph.paragraphIndex)
      )
        return raw(source.paragraph);
      const runs = paragraph.runs
        .map((slice) => {
          const original = sources[slice.paragraphIndex]!.textRuns[slice.runIndex];
          if (!original) {
            const prefix = source.paragraph.prefix;
            const q = (name: string) => (prefix ? `${prefix}:${name}` : name);
            const end = directChildren(source.paragraph, NS.drawing, 'endParaRPr')[0];
            const properties = end ? raw(end).replace(/endParaRPr/g, 'rPr') : '';
            return `<${q('r')}>${properties}<${q('t')} xml:space="preserve">${escapeText(slice.text)}</${q('t')}></${q('r')}>`;
          }
          const opening = utf8Decode(bytes.subarray(original.node.start, original.node.openEnd))
            .replace(/\s+xml:space\s*=\s*(['"])[\s\S]*?\1/u, '')
            .replace(/\s*\/?\s*>$/u, ' xml:space="preserve">');
          let fragment =
            original.text === slice.text
              ? raw(original.run)
              : utf8Decode(bytes.subarray(original.run.start, original.node.start)) +
                opening +
                escapeText(slice.text) +
                `</${original.node.rawName}>` +
                utf8Decode(bytes.subarray(original.node.end, original.run.end));
          // A merged run must not start inheriting the destination paragraph's
          // defaults. Keep the source's complete native default run properties.
          if (
            slice.paragraphIndex !== paragraph.paragraphIndex &&
            !directChildren(original.run, NS.drawing, 'rPr').length
          ) {
            const pPr = directChildren(
              sources[slice.paragraphIndex]!.paragraph,
              NS.drawing,
              'pPr'
            )[0];
            const defaults = pPr && directChildren(pPr, NS.drawing, 'defRPr')[0];
            if (defaults) {
              const properties = raw(defaults).replace(/(<\/?)([\w.-]+:)?defRPr\b/gu, '$1$2rPr');
              const insertion = original.run.openEnd - original.run.start;
              fragment = fragment.slice(0, insertion) + properties + fragment.slice(insertion);
            }
          }
          return fragment;
        })
        .join('');
      const node = source.paragraph;
      const first = source.runs[0];
      const last = source.runs.at(-1);
      const opening = utf8Decode(bytes.subarray(node.start, node.openEnd));
      if (opening.endsWith('/>')) return opening.slice(0, -2) + '>' + runs + `</${node.rawName}>`;
      const start =
        first?.start ?? directChildren(node, NS.drawing, 'endParaRPr')[0]?.start ?? node.closeStart;
      const end = last?.end ?? start;
      return utf8Decode(
        applyBytePatches(bytes.subarray(node.start, node.end), [
          {
            start: start - node.start,
            end: end - node.start,
            bytes: utf8Encode(runs)
          }
        ])
      );
    })
    .join('');
}

function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
