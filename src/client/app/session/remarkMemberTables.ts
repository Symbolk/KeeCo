import type { BlockContent, Paragraph, Root, Table } from 'mdast';

const paragraph = (value: string): Paragraph => ({
  type: 'paragraph',
  children: [{ type: 'text', value }]
});

function cells(line: string): string[] {
  const value = line.trim();
  // With outer pipes, the last pipe closes the row. Without an opening pipe,
  // a trailing separator can instead introduce an empty final field.
  const inner = value.startsWith('|') ? value.slice(1).replace(/\|$/, '') : value;
  return inner.split('|').map((cell) => cell.trim());
}

function recoverTables(node: Paragraph, source: string): BlockContent[] {
  const text = node.children[0];
  if (
    node.children.length !== 1 ||
    text?.type !== 'text' ||
    !text.value.includes('|') ||
    !text.value.includes('\n')
  )
    return [node];
  const original = source.slice(node.position?.start.offset, node.position?.end.offset);
  if (/\\\||&(?:#0*124|#x0*7c|vert|VerticalLine);/i.test(original)) return [node];
  const lines = text.value.split('\n');
  const blocks: BlockContent[] = [];
  let start = 0;
  for (let i = 0; i < lines.length;) {
    if (!lines[i]!.includes('|')) {
      i++;
      continue;
    }
    const first = i++;
    while (i < lines.length && lines[i]!.includes('|')) i++;
    if (i - first < 3) continue;
    // Some reports put the actual column names in parentheses after the table title.
    const caption = /^(.+?(?:表|table))\s*[（(](.+\|.+)[）)]\s*$/iu.exec(lines[first]!);
    const header = cells(caption?.[2] ?? lines[first]!);
    if (header.length < 2 || !header.every((label) => label.length <= 80 && /\p{L}/u.test(label)))
      continue;
    const rows = lines.slice(first + 1, i).map(cells);
    if (!rows.every((row) => row.length === header.length)) continue;
    // Unmarked prose and pipelines do not establish a data table by themselves.
    if (
      !caption &&
      !lines[first]!.trimStart().startsWith('|') &&
      !rows.some((row) => row.some((cell) => /^[-+]?\d[\d.,]*%?$/.test(cell)))
    )
      continue;
    const before = lines.slice(start, first);
    const introduction = before.at(-1);
    const standalone =
      !caption && introduction && /^(.+?(?:表|table))\s*([（(].+[）)])?$/iu.exec(introduction);
    if (standalone) before.pop();
    if (before.length) blocks.push(paragraph(before.join('\n')));
    const title = caption?.[1] ?? (standalone ? standalone[1] : undefined);
    if (title)
      blocks.push({ type: 'heading', depth: 3, children: [{ type: 'text', value: title }] });
    if (standalone && standalone[2]) blocks.push(paragraph(standalone[2]));
    const table: Table = {
      type: 'table',
      align: header.map((_, col) =>
        rows.every((row) => /^[-+]?\d[\d.,]*%?$/.test(row[col]!)) ? 'right' : null
      ),
      children: [header, ...rows].map((row) => ({
        type: 'tableRow',
        children: row.map((value) => ({
          type: 'tableCell',
          children: [{ type: 'text', value }]
        }))
      }))
    };
    blocks.push(table);
    start = i;
  }
  if (!blocks.length) return [node];
  if (start < lines.length) blocks.push(paragraph(lines.slice(start).join('\n')));
  return blocks;
}

/** Recover only plain, rectangular data in member reports. GFM already handles authored tables. */
export function remarkMemberTables() {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    function visitBlocks(children: Root['children']): void {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        if (child.type === 'list') {
          for (const item of child.children) visitBlocks(item.children);
        } else if (child.type === 'paragraph') {
          const blocks = recoverTables(child, source);
          if (blocks[0] !== child) {
            children.splice(i, 1, ...blocks);
            i += blocks.length - 1;
          }
        }
      }
    }
    visitBlocks(tree.children);
  };
}
