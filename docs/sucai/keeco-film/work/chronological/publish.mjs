import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve('docs/sucai/keeco-film');
const pub = path.join(root, 'public');
const { chapters } = JSON.parse(
  fs.readFileSync(path.join(root, 'work/chronological/timeline.json'))
);
const time = (n) =>
  `${Math.floor(n / 60)
    .toString()
    .padStart(2, '0')}:${(n % 60).toString().padStart(2, '0')}`;
const index = path.join(pub, 'index.html');
const previous = fs.readFileSync(index, 'utf8');
const backup = path.join(pub, 'integrated.html');
if (!fs.existsSync(backup)) fs.writeFileSync(backup, previous);
let html = previous
  .replaceAll('KeeCo · 灵玑 OS：从创建到执行', 'KeeCo · Agent 创建与测试实录')
  .replace(
    '操作实录 × 架构说明 · 10 分 02 秒 · 1080p · 章节字幕 · 无配音',
    '顺序修订版 · 9 分 02 秒 · 1080p · 章节字幕 · 无配音'
  )
  .replaceAll('agentic-cover.jpg', 'recording-cover.jpg')
  .replaceAll('keeco-agent-integrated.mp4', 'keeco-agent-chronological.mp4')
  .replace(
    /<div class="chapters"[\s\S]*?<\/div>/,
    `<div class="chapters" aria-label="跳转视频章节">${chapters.map((c) => `<button data-time="${c.start}"><time>${time(c.start)}</time>${c.title.split(' / ')[1]}</button>`).join('')}</div>`
  )
  .replace(
    /<nav>[\s\S]*?<\/nav>/,
    '<nav><a href="keeco-agent-chronological.mp4" download>下载顺序修订版</a><a href="agentic.html">单独查看演示文稿</a><a href="agentic-presentation.zip" download>下载演示文稿与静帧</a></nav>'
  )
  .replace(
    /<p class="note">[\s\S]*?<\/p>/,
    '<p class="note">演示文稿已全部移出视频。实录按原素材先后呈现需求、草稿创建、首次反馈、来源补充、再次测试与修正；删去等待及其他应用画面。素材收尾时整套验收尚未完成，未展示发布或 HTML 报告成功交付。</p>'
  );
fs.writeFileSync(index, html);
for (const [name, target] of [
  ['keeco-agent-chronological.mp4', '../KeeCo-Agent创建与测试-顺序修订版.mp4'],
  ['keeco-agent.mp4', '../KeeCo-Agent创建与测试-顺序修订版.mp4'],
  ['recording-cover.jpg', '../work/chronological/shot-04.jpg']
]) {
  const dest = path.join(pub, name);
  if (fs.existsSync(dest) || fs.lstatSync(dest, { throwIfNoEntry: false })) {
    if (!fs.lstatSync(dest).isSymbolicLink())
      throw Error(`Refusing to replace regular file ${dest}`);
    fs.unlinkSync(dest);
  }
  fs.symlinkSync(target, dest);
}
console.log('Published chronological video; standalone presentation unchanged.');
