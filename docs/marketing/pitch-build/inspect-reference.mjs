import fs from 'node:fs/promises';import {PresentationFile,FileBlob} from '@oai/artifact-tool';
const p=await PresentationFile.importPptx(await FileBlob.load('/Users/zhpeng/.codex/attachments/19d1cd85-3d29-4d18-9098-fe7a7ffe33c2/医保便民服务大模型产品介绍与销售一指禅-1.pptx'));
for(const n of [2,5,7,9,10,12,13]){const b=await p.export({slide:p.slides.items[n-1],format:'png',scale:1});await fs.writeFile(`docs/marketing/pitch-build/reference/slide-${n}.png`,new Uint8Array(await b.arrayBuffer()));}console.log('Reference rendered');
