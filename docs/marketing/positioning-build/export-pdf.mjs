import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
const root=process.cwd();
const pdf=await PDFDocument.create();
pdf.setTitle('KeeCo 产品介绍');
pdf.setAuthor('KeeCo');
pdf.setSubject('Agentic 智能体公共基础设施：创作、运行与能力供给');
pdf.setLanguage('zh-CN');
for(let n=1;n<=20;n++) {
  const image=await pdf.embedPng(await fs.readFile(path.join(root,'docs/marketing/positioning-build/renders',`slide-${String(n).padStart(2,'0')}.png`)));
  const page=pdf.addPage([1200,675]);
  page.drawImage(image,{x:0,y:0,width:1200,height:675});
}
const output=path.join(root,'output/pdf/KeeCo-Agentic智能体供应链-发布会版.pdf');
await fs.writeFile(output,await pdf.save());
console.log(JSON.stringify({output,pages:pdf.getPageCount(),bytes:(await fs.stat(output)).size}));
