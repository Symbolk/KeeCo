import fs from 'node:fs/promises';
import path from 'node:path';
import { Presentation, PresentationFile } from '@oai/artifact-tool';
const dir = path.dirname(new URL(import.meta.url).pathname),
  old = await fs.readFile('docs/architecture/agentic-guide.html', 'utf8');
const logo = await fs.readFile(path.join(dir, 'assets/logo.png'));
const p = Presentation.create({ slideSize: { width: 1600, height: 900 } }),
  pages = [];
let slide, parts;
const C = {
  ink: '#122039',
  blue: '#315ded',
  purple: '#805bd5',
  gray: '#68758d',
  line: '#dae2f1',
  pale: '#f3f6fc'
};
function t(s, x, y, w, size = 36, color = C.ink, bold = false, h = size * 1.45) {
  const q = slide.shapes.add({
    geometry: 'textbox',
    position: { left: x, top: y, width: w, height: h },
    fill: 'none',
    line: { width: 0, fill: 'none' }
  });
  q.text = s;
  q.text.style = {
    typeface: 'PingFang SC',
    fontSize: size,
    bold,
    color,
    insets: 0,
    alignment: 'left',
    verticalAlignment: 'top',
    wrap: 'none',
    autoFit: 'none'
  };
  parts.push({ text: s, x, y, w, h, size, color, bold });
  return q;
}
function box(x, y, w, h, fill, line = 'none') {
  slide.shapes.add({
    geometry: 'rect',
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { width: line === 'none' ? 0 : 1, fill: line }
  });
}
function line(x, y, w, color = C.line) {
  box(x, y, w, 2, color);
}
async function pic(name, x, y, w, h) {
  const b = await fs.readFile(path.join(dir, 'assets', name + '.png'));
  slide.images.add({
    blob: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
    contentType: 'image/png',
    alt: 'KeeCo 工作成果概念图',
    position: { left: x, top: y, width: w, height: h },
    fit: 'contain'
  });
}
function begin(title, note) {
  slide = p.slides.add();
  slide.background.fill = '#fff';
  parts = [];
  pages.push({ title, parts });
  slide.speakerNotes.text = note;
}
function brand() {
  slide.images.add({
    blob: logo.buffer.slice(logo.byteOffset, logo.byteOffset + logo.byteLength),
    contentType: 'image/png',
    alt: 'KeeCo',
    position: { left: 76, top: 48, width: 184, height: 43 },
    fit: 'contain'
  });
}
const refs =
  '依据：packages/development-runtime/agent-creator/README.md、skill-creator/README.md、agent-optimizer/README.md、skill-optimizer/README.md；packages/memory/README.md；packages/plugins/documentation/automation/README.md、websearch/README.md、office/README.md。行业场景：docs/sucai/keeco-film/新版操作提示词.md。场景示意不代表录像已完成发布、交付或定时任务。';
begin('想做的事，交给 KeeCo', refs + ' 生成图片为成果概念视觉，不是实际报告。');
await pic('hero', 565, 163, 1035, 690);
brand();
t('想做的事，', 76, 260, 800, 105, C.ink, true);
t('交给 KeeCo。', 76, 405, 860, 105, C.blue, true);
t('你的专属 AI 助手', 82, 635, 680, 39, C.gray);
t('按你的标准，完成整件事', 82, 705, 680, 34, C.ink);
begin('这周，什么值得我关注？', refs);
brand();
t('“这周，什么值得我关注？”', 78, 211, 1450, 82, C.ink, true);
t('你想得到一个判断，背后却有一整条工作要完成。', 83, 342, 1400, 38, C.gray);
const stages = [
  ['读资料', '论文与产品更新'],
  ['核依据', '原文与版本变化'],
  ['做判断', '价值与适用限制'],
  ['交报告', '可打开的 HTML']
];
stages.forEach(([a, b], i) => {
  const x = 83 + i * 380;
  t(String(i + 1).padStart(2, '0'), x, 469, 300, 28, C.blue);
  t(a, x, 532, 320, 59, C.ink, true);
  t(b, x, 632, 340, 31, C.gray);
  if (i < 3) line(x + 240, 571, 104);
});
t('KeeCo 接住整件事。', 83, 755, 1350, 48, C.blue, true);
begin(
  '你的做法，变成你的助手',
  refs + ' 七个技能是行业研究场景设计，不是平台固定数量。发布前测试并由用户确认。'
);
brand();
t('你的做法，', 76, 196, 800, 78, C.ink, true);
t('变成你的助手。', 76, 301, 900, 78, C.blue, true);
t('说清目标、来源和标准', 80, 451, 860, 39);
t('KeeCo 规划流程，创建并测试', 80, 518, 900, 35, C.gray);
t('确认后，这套做法就能反复使用', 80, 607, 870, 35, C.gray);
t('1', 995, 225, 210, 155, C.blue, true);
t('个行业报告智能体', 1001, 420, 480, 36, C.ink, true);
t('7', 995, 505, 210, 155, C.purple, true);
t('个技能，分工完成研究', 1001, 701, 510, 34, C.ink, true);
begin(
  '资料与工具，围着任务转',
  refs + ' 插件提供已授权且已配置的工具能力，不承诺任意系统直接接入。生成图片为概念图。'
);
await pic('tools', 550, 145, 1050, 700);
brand();
t('资料与工具，', 76, 238, 880, 79, C.ink, true);
t('围着任务转。', 76, 351, 880, 79, C.blue, true);
t('指定文档与来源', 81, 552, 800, 42, C.ink, true);
t('用插件补上检索、文件处理等能力', 81, 625, 850, 34, C.gray);
t('从真实材料出发，完成这次任务', 81, 735, 880, 36, C.ink);
begin(
  '交到你手里的，是可用的成果',
  refs + ' 右侧为报告结构示意，不包含虚构的实际研究结果。HTML交付须有文件并可打开。'
);
brand();
t('交到你手里的，', 76, 222, 900, 78, C.ink, true);
t('是可用的成果。', 76, 331, 900, 78, C.blue, true);
t('先看到值得跟进的变化', 81, 540, 850, 39);
t('需要时，再展开证据与限制', 81, 612, 880, 36, C.gray);
t('打开阅读，也能继续修改', 81, 735, 850, 37, C.ink, true);
box(1020, 187, 495, 597, '#f4f6fb');
box(994, 165, 495, 597, '#ffffff', C.line);
t('行业报告', 1032, 207, 400, 41, C.ink, true);
t('内容结构示意', 1034, 277, 400, 24, C.gray);
line(1034, 337, 410);
t('01', 1034, 382, 80, 27, C.blue);
t('核心判断', 1116, 373, 340, 36, C.ink, true);
t('02', 1034, 485, 80, 27, C.blue);
t('证据与原文', 1116, 476, 340, 36, C.ink, true);
t('03', 1034, 588, 80, 27, C.blue);
t('边界与局限', 1116, 579, 340, 36, C.ink, true);
begin(
  '改一份报告，也改进下一次的做法',
  refs + ' 示例反馈与信息顺序，不代表实测效果。优化比较候选并经用户确认采用，未提升保留原版本。'
);
brand();
t('“少讲摘要，先告诉我值不值得跟进。”', 79, 193, 1450, 56, C.ink, true);
t('改这一份，也改进下一次。', 79, 297, 1450, 68, C.blue, true);
t('从', 82, 481, 150, 31, C.gray);
t('摘要在前', 82, 546, 610, 57, C.gray, true);
t('判断埋在长文里', 84, 638, 610, 32, C.gray);
t('到', 833, 481, 150, 31, C.blue);
t('判断在前', 833, 546, 650, 57, C.ink, true);
t('依据与限制随时展开', 836, 638, 680, 32, C.gray);
line(82, 745, 1410);
t('同一批资料比较效果，你确认后再采用', 82, 774, 1400, 32, C.ink);
begin(
  '你在意什么，怎样做事，都能留下来',
  refs + ' 记忆保存偏好与技能更新均需要实际保存；不暗示所有对话自动成为永久记忆。'
);
brand();
t('这次说清楚，', 77, 186, 1450, 78, C.ink, true);
t('下次少重复。', 77, 294, 1450, 78, C.blue, true);
t('记住你在意什么', 82, 504, 660, 47, C.ink, true);
t('“关注产品价值，先给结论。”', 82, 596, 700, 34, C.gray);
t('记忆保存偏好', 82, 708, 650, 30, C.blue);
t('留下你认可的做法', 843, 504, 670, 47, C.ink, true);
t('筛选、核验、写作的方法继续用', 843, 596, 680, 32, C.gray);
t('技能沉淀经验', 843, 708, 660, 30, C.purple);
begin(
  '下周一，按计划继续',
  refs +
    ' 周一北京时间9点是配置示例，未宣称已启用。定时任务按授权配置执行，可能因资源权限外部服务失败，结果与异常可查看。'
);
brand();
t('下周一，按计划继续。', 78, 172, 1460, 79, C.ink, true);
t('09:00', 72, 291, 1100, 240, C.blue, true, 300);
t('新资料', 86, 628, 400, 50, C.ink, true);
t('同一套方法', 586, 628, 450, 50, C.ink, true);
t('新一期报告', 1110, 628, 440, 50, C.ink, true);
t('你确认时间与范围，KeeCo 按计划发起任务。结果和异常都能回看。', 86, 769, 1430, 32, C.gray);
begin(
  '从一份周报，到每天的工作',
  refs +
    ' 研究、文稿、文件表格是现有能力支持的场景示例，不表示预置助手已安装或全场景均已验收。生成图为概念视觉。'
);
await pic('outputs', 540, 149, 1060, 707);
brand();
t('从一份周报，', 76, 226, 1000, 80, C.ink, true);
t('到每天的工作。', 76, 335, 1060, 80, C.blue, true);
t('研究有判断', 82, 532, 630, 43, C.ink, true);
t('想法有文稿', 82, 613, 630, 43, C.ink, true);
t('材料有结果', 82, 694, 630, 43, C.ink, true);
begin(
  '这次做好，下次接着用',
  refs +
    ' 产品价值与个人优先理念。参考AGENTS.md：用户始终是自己，企业关系只增加授权资源，不转移个人数据。不得视为全量治理已验收。'
);
brand();
t('这次做好，', 77, 204, 1460, 118, C.ink, true);
t('下次接着用。', 77, 370, 1460, 118, C.blue, true);
t('每一次交付，都为你留下可复用的经验。', 85, 561, 1430, 41, C.gray);
const ends = ['说出目标', '专属助手', '完成工作', '带着经验继续'];
ends.forEach((s, i) => {
  const x = 86 + i * 377;
  t(s, x, 729, 360, 37, i === 3 ? C.blue : C.ink, true);
  if (i < 3) line(x + 242, 754, 91);
});
await fs.writeFile(path.join(dir, 'content.json'), JSON.stringify(pages, null, 2));
await (await PresentationFile.exportPptx(p)).save(path.join(dir, 'candidate.pptx'));
for (const [i, s] of p.slides.items.entries()) {
  const b = await p.export({ slide: s, format: 'png', scale: 1.2 });
  await fs.writeFile(
    path.join(dir, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`),
    new Uint8Array(await b.arrayBuffer())
  );
  console.log(`Rendered ${i + 1}/10`);
}
