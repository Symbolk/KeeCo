import fs from 'node:fs/promises';
import path from 'node:path';
import { Presentation, PresentationFile } from '@oai/artifact-tool';
const build = path.dirname(new URL(import.meta.url).pathname);
const { pages, heroRect } = JSON.parse(await fs.readFile(path.join(build, 'dom.json'), 'utf8'));
const source = await fs.readFile(path.join(build, '../agentic-guide.html'), 'utf8');
const logo = Buffer.from(
  source.match(/class="brand"><img src="data:image\/svg\+xml;base64,([^"]+)/)[1],
  'base64'
);
const logoBytes = logo.buffer.slice(logo.byteOffset, logo.byteOffset + logo.byteLength);
const hero = await fs.readFile(path.join(build, 'hero.jpg'));
const rgb = (s) => {
  if (s.startsWith('#')) return s;
  const values = s
    .match(/[\d.]+/g)
    .slice(0, 3)
    .map(Number);
  return '#' + values.map((n) => n.toString(16).padStart(2, '0')).join('');
};
const p = Presentation.create({ slideSize: { width: 1600, height: 900 } });
for (const [i, data] of pages.entries()) {
  const slide = p.slides.add();
  slide.background.fill = '#ffffff';
  slide.images.add({
    blob: logoBytes,
    contentType: 'image/svg+xml',
    alt: 'KeeCo',
    position: { left: 78, top: 48, width: 180, height: (180 * 180) / 770 },
    fit: 'contain'
  });
  if (i === 0)
    slide.images.add({
      blob: hero.buffer.slice(hero.byteOffset, hero.byteOffset + hero.byteLength),
      contentType: 'image/jpeg',
      alt: 'Agent 组合 Skill、Tool 与 Plugin',
      position: {
        left: heroRect.x,
        top: heroRect.y,
        width: heroRect.width,
        height: heroRect.height
      }
    });
  for (const [j, b] of data.boxes.entries())
    slide.shapes.add({
      name: `surface-${j}`,
      geometry: 'rect',
      position: { left: b.left, top: b.top, width: b.width, height: b.height },
      fill: rgb(b.fill),
      borderRadius: b.radius || 0,
      line: { width: 0, fill: 'none' }
    });
  for (const [j, t] of [...data.texts, ...data.arrows].entries()) {
    const shape = slide.shapes.add({
      name: `text-${j}`,
      geometry: 'textbox',
      position: {
        left: t.left,
        top: t.top,
        width: Math.min(t.width + 35, 1600 - t.left - 30),
        height: Math.max(t.height, t.size * 1.4)
      },
      fill: 'none',
      line: { width: 0, fill: 'none' }
    });
    shape.text = t.text;
    shape.text.style = {
      typeface: 'PingFang SC',
      fontSize: t.size,
      bold: t.bold,
      color: rgb(t.color),
      insets: 0,
      alignment: 'left',
      verticalAlignment: 'top',
      wrap: 'none',
      autoFit: 'none'
    };
  }
  slide.speakerNotes.text = `${data.title}\n来源：KeeCo 当前演示文稿 docs/architecture/agentic-guide.html。架构依据：packages/development-runtime/README.md；packages/memory/README.md；packages/automation/src/schedule.ts；packages/automation/src/dispatcher.ts。`;
  console.log(`Built ${i + 1}: ${data.title}`);
}
await (await PresentationFile.exportPptx(p)).save(path.join(build, 'candidate.pptx'));
await fs.mkdir(path.join(build, 'renders'), { recursive: true });
for (const [i, slide] of p.slides.items.entries()) {
  const blob = await p.export({ slide, format: 'png', scale: 1 });
  await fs.writeFile(
    path.join(build, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`),
    new Uint8Array(await blob.arrayBuffer())
  );
  console.log(`Rendered ${i + 1}`);
}
