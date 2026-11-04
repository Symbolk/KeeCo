import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { FileBlob, PresentationFile } from '@oai/artifact-tool';

const BUILD = fileURLToPath(new URL('./', import.meta.url));
const ROOT = path.dirname(BUILD.slice(0, -1));
const SKILL =
  '/Users/zhpeng/.codex/plugins/cache/openai-primary-runtime/presentations/26.909.12148/skills/presentations';
const sourcePath = path.join(ROOT, 'pptx', '灵玑OS-架构图-v23.pptx');
const sourceBytes = await fs.readFile(sourcePath);
const source = await JSZip.loadAsync(await fs.readFile(path.join(BUILD, 'first-page.pptx')));
const extra = await JSZip.loadAsync(await fs.readFile(path.join(BUILD, 'new-page.pptx')));
const read = (z, f) => z.file(f).async('string');
const sourceSlide = await source.file('ppt/slides/slide1.xml').async('nodebuffer');
const newSlide = await read(extra, 'ppt/slides/slide1.xml');
if (/<p:pic\b/.test(newSlide)) throw new Error('Diagram must contain native objects only');
const slidesAdded = [
  'ppt/slides/slide2.xml',
  'ppt/slides/_rels/slide2.xml.rels',
  'ppt/notesSlides/notesSlide2.xml',
  'ppt/notesSlides/_rels/notesSlide2.xml.rels'
];
if (slidesAdded.some((f) => source.file(f))) throw new Error('Unexpected source slide collision');
source.file(slidesAdded[0], newSlide);
source.file(
  slidesAdded[1],
  (await read(extra, 'ppt/slides/_rels/slide1.xml.rels')).replaceAll(
    '/ppt/notesSlides/notesSlide1.xml',
    '/ppt/notesSlides/notesSlide2.xml'
  )
);
source.file(slidesAdded[2], await read(extra, 'ppt/notesSlides/notesSlide1.xml'));
source.file(
  slidesAdded[3],
  (await read(extra, 'ppt/notesSlides/_rels/notesSlide1.xml.rels')).replaceAll(
    '/ppt/slides/slide1.xml',
    '/ppt/slides/slide2.xml'
  )
);
let pres = await read(source, 'ppt/presentation.xml');
const ids = [...pres.matchAll(/<p:sldId\b[^>]*\bid="(\d+)"/g)].map((m) => Number(m[1]));
const relId = 'lingjiAgenticCreationSlide2';
pres = pres.replace(
  '</p:sldIdLst>',
  `<p:sldId id="${Math.max(...ids) + 1}" r:id="${relId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" /></p:sldIdLst>`
);
source.file('ppt/presentation.xml', pres);
source.file(
  'ppt/_rels/presentation.xml.rels',
  (await read(source, 'ppt/_rels/presentation.xml.rels')).replace(
    '</Relationships>',
    `<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="/ppt/slides/slide2.xml" Id="${relId}" /></Relationships>`
  )
);
source.file(
  '[Content_Types].xml',
  (await read(source, '[Content_Types].xml')).replace(
    '</Types>',
    '<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml" /><Override PartName="/ppt/notesSlides/notesSlide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml" /></Types>'
  )
);
source.file(
  'docProps/app.xml',
  (await read(source, 'docProps/app.xml'))
    .replace(/<ap:Slides>\d+<\/ap:Slides>/, '<ap:Slides>2</ap:Slides>')
    .replace(/<ap:Notes>\d+<\/ap:Notes>/, '<ap:Notes>2</ap:Notes>')
);
const candidatePath = path.join(BUILD, 'candidate-two-pages.pptx');
await fs.writeFile(candidatePath, await source.generateAsync({ type: 'nodebuffer' }));

const rawChecks = {
  firstSlidePreserved: sourceSlide.equals(
    await source.file('ppt/slides/slide1.xml').async('nodebuffer')
  ),
  newPageImages: (newSlide.match(/<p:pic\b/g) ?? []).length,
  newPageConnectors: (newSlide.match(/<p:cxnSp\b/g) ?? []).length,
  newPageShapes: (newSlide.match(/<p:sp\b/g) ?? []).length
};
if (!rawChecks.firstSlidePreserved || rawChecks.newPageImages || rawChecks.newPageConnectors < 30)
  throw new Error(JSON.stringify(rawChecks));
await fs.writeFile(path.join(BUILD, 'editability-check.json'), JSON.stringify(rawChecks, null, 2));

const { finalizePresentation } = await import(
  pathToFileURL(path.join(SKILL, 'container_tools/artifact_tool_utils.mjs')).href
);
const finalPath = path.join(ROOT, 'pptx', '灵玑OS-开发执行与灵玑Hub-v25.pptx');
const receipt = await finalizePresentation({
  workspaceDir: ROOT,
  candidatePath,
  finalPath,
  pythonExecutable:
    '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3',
  integrityValidatorPath: path.join(
    SKILL,
    'container_tools/inspect_presentation_package_integrity.py'
  ),
  layoutValidatorPath: path.join(SKILL, 'container_tools/inspect_presentation_layout_geometry.py'),
  layoutArgs: [
    '--expected-slide-size-emu',
    '24384000,17678400',
    '--validate-bullet-geometry',
    '--validate-heading-fit'
  ],
  explicitTotalSlideCount: 2,
  requiredNativeTableOwnerSlides: [],
  requiredNativeChartOwnerSlides: [],
  fontPolicy: {
    basis: 'reference',
    families: ['Hiragino Sans GB'],
    referencePath: sourcePath,
    referenceSha256: crypto.createHash('sha256').update(sourceBytes).digest('hex')
  },
  verifyArtifactToolImport: true,
  receiptPath: path.join(BUILD, 'final.validation.json')
});
console.log('FINAL', JSON.stringify(receipt));
const pp = await PresentationFile.importPptx(await FileBlob.load(finalPath));
const renderDir = path.join(BUILD, 'final-render');
await fs.mkdir(renderDir, { recursive: true });
for (let i = 0; i < pp.slides.items.length; i++) {
  const slide = pp.slides.items[i];
  const png = await pp.export({ slide, format: 'png', scale: 0.75 });
  await fs.writeFile(
    path.join(renderDir, `slide-${i + 1}.png`),
    new Uint8Array(await png.arrayBuffer())
  );
}
await fs.copyFile(
  path.join(renderDir, 'slide-2.png'),
  path.join(ROOT, 'lingji-os-development-execution-v25-preview.png')
);
await fs.copyFile(
  path.join(renderDir, 'slide-1.png'),
  path.join(ROOT, 'lingji-os-structure-v25-preview.png')
);
console.log('RENDERED', pp.slides.items.length);
