import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve('docs/sucai/keeco-film');
const pub = path.join(root, 'public');
const { chapters } = JSON.parse(fs.readFileSync(path.join(root, 'work/five-minute/timeline.json')));
const filename = path.join(pub, 'index.html');
const previous = fs.readFileSync(filename, 'utf8');
const backup = path.join(pub, 'chronological.html');
if (!fs.existsSync(backup)) fs.writeFileSync(backup, previous);
const time = (n) =>
  `${Math.floor(n / 60)
    .toString()
    .padStart(2, '0')}:${(n % 60).toString().padStart(2, '0')}`;
let html = previous
  .replace('顺序修订版 · 9 分 02 秒', '精简版 · 5 分 00 秒')
  .replaceAll('keeco-agent-chronological.mp4', 'keeco-agent-5min.mp4')
  .replace('下载顺序修订版', '下载 5 分钟版')
  .replace('poster="recording-cover.jpg"', 'poster="recording-5min-cover.jpg"')
  .replace(
    /<div class="chapters"[\s\S]*?<\/div>/,
    `<div class="chapters" aria-label="跳转视频章节">${chapters.map((c) => `<button data-time="${c.start}"><time>${time(c.start)}</time>${c.title.split(' / ')[1]}</button>`).join('')}</div>`
  )
  .replace('</nav>', '<a href="chronological.html">查看原 9 分钟版</a></nav>')
  .replace(
    /<p class="note">[\s\S]*?<\/p>/,
    '<p class="note">5 分钟精简版：按实际顺序保留需求、草稿创建、反馈与来源补充、再次测试和修正。已删去重复进度、等待及系统浮层，演示文稿独立查看。素材收尾时整套验收尚未完成，未展示发布或 HTML 报告成功交付。</p>'
  );
fs.writeFileSync(filename, html);
for (const [name, target] of [
  ['keeco-agent-5min.mp4', '../KeeCo-Agent创建与测试-5分钟精简版.mp4'],
  ['keeco-agent.mp4', '../KeeCo-Agent创建与测试-5分钟精简版.mp4'],
  ['recording-5min-cover.jpg', '../work/five-minute/cover.jpg']
]) {
  const dest = path.join(pub, name);
  const stat = fs.lstatSync(dest, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isSymbolicLink()) throw Error('Refusing to replace regular file');
    fs.unlinkSync(dest);
  }
  fs.symlinkSync(target, dest);
}
console.log(
  'Published 5-minute video and six chapter links. Older video and presentation downloads retained.'
);
