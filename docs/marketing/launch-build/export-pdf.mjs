import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
const root=process.cwd();
const pdf=await PDFDocument.create();
pdf.setTitle('KeeCo 产品介绍');
pdf.setAuthor('KeeCo');
pdf.setSubject('让你的经验成为 AI 的工作能力');
pdf.setLanguage('zh-CN');
for(let n=1;n<=18;n++) {
  const image=await pdf.embedPng(await fs.readFile(path.join(root,'docs/marketing/launch-build/renders',`slide-${String(n).padStart(2,'0')}.png`)));
  const page=pdf.addPage([1200,675]);
  page.drawImage(image,{x:0,y:0,width:1200,height:675});
}
const output=path.join(root,'output/pdf/KeeCo-新品发布会-视觉叙事版.pdf');
await fs.writeFile(output,await pdf.save());
console.log(JSON.stringify({output,pages:pdf.getPageCount(),bytes:(await fs.stat(output)).size}));
