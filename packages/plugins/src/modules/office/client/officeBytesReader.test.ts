// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { openOfficeBytes } from './officeBytesReader';

it.each(['pptx', 'xlsx', 'docx'] as const)(
  'reads the shipped %s document using the canonical format engine',
  async (format) => {
    const bytes = await readFile(
      fileURLToPath(
        new URL(
          format === 'pptx'
            ? '../kernel/templates/weekly.pptx'
            : '../kernel/themes/briefing.' + format,
          import.meta.url
        )
      )
    );
    const read = openOfficeBytes(format, bytes);
    const page = read({ page: 0, row: 1, column: 1 });
    if (format === 'docx') expect(page.blocks?.length).toBeGreaterThan(0);
    if (format === 'xlsx') expect(page.sheet?.name).toBeTruthy();
    if (format === 'pptx') expect(page.svg).toContain('<svg');
  }
);
