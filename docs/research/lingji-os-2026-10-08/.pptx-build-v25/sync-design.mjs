import fs from 'node:fs/promises';
const root = new URL('../../../../plans/', import.meta.url);
const adr = new URL(
  '../../../../plans/2026-10-09-lingji-os-dev-execution-runtime-adr.md',
  import.meta.url
);
const base = new URL('../', import.meta.url);
let svg = await fs.readFile(new URL('lingji-os-structure-v25.svg', base), 'utf8');
let x = 2874;
const widths = [138, 122, 140, 170, 146];
['Agent', 'Skill', 'Plugin', 'Workflow', 'GenUI'].forEach((v, i) => {
  const w = widths[i];
  svg = svg.replace(
    new RegExp('<g id="hub-type-' + i + '"[\\s\\S]*?<\\/g>'),
    `<g id="hub-type-${i}" data-box="${x},1236,${w},80"><rect x="${x}" y="1236" width="${w}" height="80" rx="10" fill="white" stroke="#BED5C8" stroke-width="2"/><text x="${x + w / 2}" y="1287" font-size="30" font-weight="600" text-anchor="middle" fill="#21354D">${v}</text></g>`
  );
  x += w + 6;
});
await fs.writeFile(new URL('lingji-os-structure-v25.svg', base), svg);
