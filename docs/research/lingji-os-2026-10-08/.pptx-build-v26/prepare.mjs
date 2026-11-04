import fs from 'node:fs/promises';
const B = new URL('./', import.meta.url);
let d = await fs.readFile(new URL('../.pptx-build-v25/build-development-page.mjs', B), 'utf8');
d = d.replaceAll('MiClaw', 'Miclaw');
d = d.replace(
  "text('研发产物标题'",
  "rect('Agentic Created 产物区域',92,972,1017,339,C.amberHead,C.amberLine,{radius:12,lineWidth:2});\ntext('研发产物标题'"
);
d = d.replace("v,92+i*258,1060,243,95,'amber',33", "v,116+i*248,1060,225,95,'amber',33");
d = d.replace("'UI 与应用',92,1190,1017,105", "'UI 与应用',116,1190,969,95");
d = d.replace('[[600.5,945],[600.5,987]]', '[[600.5,945],[600.5,972]]');
await fs.writeFile(new URL('build-development-page.mjs', B), d);
let f = await fs.readFile(new URL('../.pptx-build-v25/merge-and-finalize.mjs', B), 'utf8');
f = f.replace(
  "const sourcePath=path.join(ROOT,'pptx','灵玑OS-架构图-v23.pptx');",
  "const sourcePath=path.join(ROOT,'pptx','灵玑OS-开发执行与灵玑Hub-v25.pptx');"
);
f = f.replace(
  "const source=await JSZip.loadAsync(await fs.readFile(path.join(BUILD,'first-page.pptx')));",
  "const source=await JSZip.loadAsync(sourceBytes);\nsource.file('ppt/slides/slide1.xml',(await source.file('ppt/slides/slide1.xml').async('string')).replaceAll('MiClaw','Miclaw'));"
);
const a = f.indexOf('if(slidesAdded.some(f=>source.file(f)))');
const b = f.indexOf('const candidatePath=', a);
f =
  f.slice(0, a) +
  `source.file(slidesAdded[0],newSlide);
source.file(slidesAdded[1],(await read(extra,'ppt/slides/_rels/slide1.xml.rels')).replaceAll('/ppt/notesSlides/notesSlide1.xml','/ppt/notesSlides/notesSlide2.xml'));
source.file(slidesAdded[2],await read(extra,'ppt/notesSlides/notesSlide1.xml'));
source.file(slidesAdded[3],(await read(extra,'ppt/notesSlides/_rels/notesSlide1.xml.rels')).replaceAll('/ppt/slides/slide1.xml','/ppt/slides/slide2.xml'));
` +
  f.slice(b);
f = f.replace(
  "const finalPath=path.join(ROOT,'pptx','灵玑OS-开发执行与灵玑Hub-v25.pptx');",
  "const finalPath=path.join(ROOT,'pptx','灵玑OS-开发执行与灵玑Hub-v26.pptx');"
);
f = f
  .replaceAll(
    'lingji-os-development-execution-v25-preview.png',
    'lingji-os-development-execution-v26-preview.png'
  )
  .replaceAll('lingji-os-structure-v25-preview.png', 'lingji-os-structure-v26-preview.png');
await fs.writeFile(new URL('merge-and-finalize.mjs', B), f);
