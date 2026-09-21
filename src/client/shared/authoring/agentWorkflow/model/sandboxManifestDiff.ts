export type ManifestDiffKind = 'same' | 'add' | 'remove' | 'change';

export interface ManifestDiffLine {
  kind: ManifestDiffKind;
  left?: string;
  right?: string;
  text: string;
}

/** Line-level comparison of two canonical JSON renderings. */
export function diffCanonicalJsonLines(baseline: string, current: string): ManifestDiffLine[] {
  const left = baseline.replace(/\r\n/g, '\n').split('\n');
  const right = current.replace(/\r\n/g, '\n').split('\n');
  const max = Math.max(left.length, right.length);
  const rows: ManifestDiffLine[] = [];
  for (let index = 0; index < max; index += 1) {
    const leftLine = left[index];
    const rightLine = right[index];
    if (leftLine === undefined && rightLine !== undefined) {
      rows.push({ kind: 'add', right: rightLine, text: `+ ${rightLine}` });
      continue;
    }
    if (rightLine === undefined && leftLine !== undefined) {
      rows.push({ kind: 'remove', left: leftLine, text: `- ${leftLine}` });
      continue;
    }
    if (leftLine === rightLine) {
      rows.push({ kind: 'same', left: leftLine, right: rightLine, text: `  ${leftLine ?? ''}` });
      continue;
    }
    rows.push({
      kind: 'change',
      left: leftLine,
      right: rightLine,
      text: `~ ${rightLine ?? ''}`
    });
  }
  return rows;
}

export function formatCanonicalJson(value: unknown): string {
  return `${JSON.stringify(value ?? {}, null, 2)}\n`;
}
