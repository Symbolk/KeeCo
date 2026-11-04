import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
const root = process.cwd();
const pdf = await PDFDocument.create();
pdf.setTitle('KeeCo · 灵玑 OS · Agent 开发与执行');
pdf.setAuthor('KeeCo');
pdf.setSubject('Agent 与 Skill 的开发、优化及执行');
pdf.setLanguage('zh-CN');
for (let n = 1; n <= 10; n++) {
  const image = await pdf.embedPng(
    await fs.readFile(
      path.join(
        root,
        'docs/architecture/pptx-build/renders',
        `slide-${String(n).padStart(2, '0')}.png`
      )
    )
  );
  const page = pdf.addPage([1200, 675]);
  page.drawImage(image, { x: 0, y: 0, width: 1200, height: 675 });
}
const output = path.join(root, 'output/pdf/KeeCo-灵玑OS-Agent开发与执行.pdf');
await fs.writeFile(output, await pdf.save());
console.log(
  JSON.stringify({ output, pages: pdf.getPageCount(), bytes: (await fs.stat(output)).size })
);
