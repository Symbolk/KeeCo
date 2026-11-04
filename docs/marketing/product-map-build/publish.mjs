import fs from 'node:fs/promises';
import path from 'node:path';
const root = process.cwd(),
  dir = path.join(root, 'docs/marketing'),
  build = path.join(dir, 'product-map-build'),
  pub = path.join(root, 'docs/sucai/keeco-film/public');
const pages = JSON.parse(await fs.readFile(path.join(build, 'content.json'), 'utf8'));
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const slides = [];
for (let i = 0; i < 10; i++)
  slides.push(
    `<section class="slide${i === 0 ? ' active' : ''}" aria-label="${escape(pages[i].title)}"><img src="data:image/png;base64,${(await fs.readFile(path.join(build, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`))).toString('base64')}" alt="${escape(pages[i].parts.map((t) => t.text).join('。'))}" width="1920" height="1080"></section>`
  );
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KeeCo 产品介绍</title><style>*{box-sizing:border-box}body{margin:0;background:#fff;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#142039}main{height:100dvh;display:grid;place-items:center}.slide{display:none;width:100%;height:100%}.slide.active{display:grid;place-items:center}.slide img{display:block;width:100%;height:100dvh;object-fit:contain}nav{position:fixed;top:12px;right:20px;display:flex;align-items:center;gap:18px;background:#fffffff0;padding:0 12px;color:#61718d;font-size:14px}button{border:0;background:transparent;font:inherit;color:#3268e7;cursor:pointer;min-height:44px;min-width:44px}button:disabled{opacity:.35;cursor:default}button:focus-visible{outline:2px solid #3268e7;outline-offset:2px}button:hover{color:#7755d9}.clean nav{opacity:0;pointer-events:none}@media print{nav{display:none}main{display:block;height:auto}.slide{display:block!important;height:100vh;break-after:page}.slide img{height:100vh}}</style></head><body><main>${slides.join('')}</main><nav aria-label="演示控制"><button id="prev" aria-label="上一页">←</button><span id="counter">1 / 10</span><button id="next" aria-label="下一页">→</button><button id="clean">隐藏控件 C</button><button id="full">全屏</button></nav><script>const slides=[...document.querySelectorAll('.slide')];let current=0;function go(n){current=Math.max(0,Math.min(9,n));slides.forEach((s,i)=>{s.classList.toggle('active',i===current);s.setAttribute('aria-hidden',String(i!==current))});document.getElementById('counter').textContent=(current+1)+' / 10';document.getElementById('prev').disabled=current===0;document.getElementById('next').disabled=current===9;history.replaceState(null,'','#'+(current+1))}document.getElementById('prev').onclick=()=>go(current-1);document.getElementById('next').onclick=()=>go(current+1);document.getElementById('clean').onclick=()=>document.body.classList.toggle('clean');document.getElementById('full').onclick=async()=>{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()};document.addEventListener('keydown',e=>{if(['ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();go(current+1)}else if(['ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();go(current-1)}else if(e.key==='Home')go(0);else if(e.key==='End')go(9);else if(e.key.toLowerCase()==='c')document.body.classList.toggle('clean');else if(e.key==='Escape')document.body.classList.remove('clean')});window.addEventListener('hashchange',()=>go((Number(location.hash.slice(1))||1)-1));if(new URLSearchParams(location.search).get('clean')==='1')document.body.classList.add('clean');go((Number(location.hash.slice(1))||1)-1);</script></body></html>`;
await fs.writeFile(path.join(dir, 'keeco-product-map.html'), html);
async function link(name, target) {
  const file = path.join(pub, name);
  const s = await fs.lstat(file).catch((e) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (s) {
    if (!s.isSymbolicLink()) throw Error(`Not a symlink: ${name}`);
    await fs.unlink(file);
  }
  await fs.symlink(target, file);
}
for (const [name, target] of [
  ['agentic-technical.html', '../../../architecture/agentic-guide.html'],
  ['agentic-technical.pptx', '../../../architecture/pptx/KeeCo-灵玑OS-Agent开发与执行.pptx'],
  ['agentic-technical.pdf', '../../../../output/pdf/KeeCo-灵玑OS-Agent开发与执行.pdf'],
  ['keeco-product.html', '../../../marketing/keeco-product-map.html'],
  ['agentic.html', '../../../marketing/keeco-product-map.html'],
  ['keeco-product.pptx', '../../../marketing/pptx/KeeCo-产品全景-商业演讲版.pptx'],
  ['agentic.pptx', '../../../marketing/pptx/KeeCo-产品全景-商业演讲版.pptx'],
  ['keeco-product.pdf', '../../../../output/pdf/KeeCo-产品全景-商业演讲版.pdf'],
  ['agentic.pdf', '../../../../output/pdf/KeeCo-产品全景-商业演讲版.pdf'],
  ['agentic-presentation.zip', '../../../marketing/KeeCo-产品全景-商业演讲版.zip']
])
  await link(name, target);
let index = await fs.readFile(path.join(pub, 'index.html'), 'utf8');
index = index
  .replace('单独查看演示文稿', '查看 KeeCo 产品介绍')
  .replace('下载 PowerPoint', '下载商业版 PPT')
  .replace('下载 PDF', '下载商业版 PDF')
  .replace('下载演示文稿与静帧', '下载商业版合集');
await fs.writeFile(path.join(pub, 'index.html'), index);
console.log('Published commercial deck, PDF and standalone HTML; technical originals retained.');
