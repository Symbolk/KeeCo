import fs from 'node:fs/promises';
import path from 'node:path';
import { Presentation, PresentationFile } from '@oai/artifact-tool';
const dir = path.dirname(new URL(import.meta.url).pathname);
const root = process.cwd();
const old = await fs.readFile('docs/architecture/agentic-guide.html', 'utf8');
const logo = Buffer.from(
  old.match(/class="brand"><img src="data:image\/svg\+xml;base64,([^"]+)/)[1],
  'base64'
);
const p = Presentation.create({ slideSize: { width: 1600, height: 900 } });
const C = {
  ink: '#142039',
  blue: '#3268e7',
  purple: '#7755d9',
  muted: '#61718d',
  line: '#dde5f4',
  pale: '#f2f6ff',
  lav: '#f7f3ff'
};
const pages = [];
let slide, parts;
function text(s, x, y, w, size = 36, color = C.ink, bold = false, h = size * 1.55) {
  const shape = slide.shapes.add({
    geometry: 'textbox',
    position: { left: x, top: y, width: w, height: h },
    fill: 'none',
    line: { width: 0, fill: 'none' }
  });
  shape.text = s;
  shape.text.style = {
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
  return shape;
}
function rect(x, y, w, h, fill) {
  slide.shapes.add({
    geometry: 'rect',
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { width: 0, fill: 'none' }
  });
}
function line(x, y, w, color = C.line) {
  rect(x, y, w, 2, color);
}
function begin(title, topic, sources) {
  slide = p.slides.add();
  slide.background.fill = '#ffffff';
  parts = [];
  slide.images.add({
    blob: logo.buffer.slice(logo.byteOffset, logo.byteOffset + logo.byteLength),
    contentType: 'image/svg+xml',
    alt: 'KeeCo',
    position: { left: 78, top: 48, width: 180, height: 42.08 },
    fit: 'contain'
  });
  text(topic, 78, 146, 1400, 28, C.blue);
  if (title) text(title, 78, 219, 1444, 64, C.ink, true);
  slide.speakerNotes.text = sources;
  pages.push({ title: title || 'KeeCo 产品介绍', topic, parts });
}
function column(x, num, title, body, w = 390) {
  line(x, 380, w);
  text(num, x, 405, w, 32, C.blue);
  text(title, x, 466, w, 42, C.ink, true);
  body.forEach((s, k) => text(s, x, 548 + k * 53, w, 34, C.muted));
}
// 1: product value, without unsupported quantitative efficiency claims.
begin(
  '',
  'KeeCo  产品介绍',
  '定位依据：packages/development-runtime/agent-creator/README.md；packages/plugins/documentation/office/README.md；packages/memory/README.md。减少重复准备是产品价值主张，不是量化收益承诺。'
);
text('少做重复准备', 78, 264, 1350, 94, C.ink, true);
text('多拿可用成果', 78, 397, 1350, 94, C.blue, true);
text('你的个人 AI 工作助手', 82, 584, 1300, 42, C.muted);
line(82, 720, 1438);
text('说清目标，得到成果，满意的做法继续用', 82, 756, 1430, 36, C.ink);
// 2: concrete supported deliverables.
begin(
  '工作的终点，是一份能用的成果',
  '可用成果',
  '能力依据：packages/plugins/documentation/office/README.md；packages/plugins/documentation/document/README.md；packages/plugins/documentation/websearch/README.md；packages/plugins/documentation/automation/README.md。文件支持范围与可用能力受当前配置和授权限制。'
);
column(78, '01', '研究报告', ['先看到判断', '再查看依据与原文'], 420);
column(578, '02', '办公文件', ['文档、表格、演示稿', '打开后继续修改和使用'], 420);
column(1078, '03', '持续跟进', ['按约定时间执行', '回看结果与运行记录'], 420);
text('少花时间搬运和整理，把精力留给判断', 78, 760, 1400, 40, C.blue, true);
// 3: complete user-facing product journey.
begin(
  '从需求到交付，都在同一项任务里',
  '完整使用流程',
  '依据：packages/development-runtime/agent-creator/README.md；packages/plugins/documentation/office/README.md；packages/development-runtime/agent-optimizer/README.md；packages/memory/README.md。'
);
for (const [i, t] of [
  ['说明目标', '告诉它你要交付什么'],
  ['带入资料', '选择可用的资料和工具'],
  ['执行与交付', '查看进度，打开成果'],
  ['反馈与复用', '调整做法，留给下一次']
].entries()) {
  const x = 78 + i * 369;
  line(x, 390, 318);
  text(String(i + 1).padStart(2, '0'), x, 416, 300, 32, C.blue);
  text(t[0], x, 480, 335, 40, C.ink, true);
  text(t[1], x, 557, 345, 30, C.muted);
  if (i < 3) text('→', x + 321, 418, 48, 34, '#91a8d8');
}
rect(78, 708, 1444, 92, C.pale);
text('下一次沿用已确认的做法，继续处理新的任务', 112, 727, 1380, 36, C.blue);
// 4: natural-language customization.
begin(
  '用你的话，建立适合你的助手',
  '容易开始',
  '依据：packages/development-runtime/agent-creator/README.md；packages/development-runtime/skill-creator/README.md。自然语言示例是产品使用意图，非已完成业务验收。'
);
rect(78, 369, 1444, 151, C.pale);
text('“帮我关注行业变化，先给产品判断，再给证据。”', 114, 415, 1380, 42, C.blue, true);
text('KeeCo 整理做法', 78, 590, 640, 42, C.ink, true);
text('把目标变成可检查的执行安排', 78, 663, 670, 34, C.muted);
text('你确认是否合用', 838, 590, 650, 42, C.ink, true);
text('先试跑、看结果，再决定沿用', 838, 663, 670, 34, C.muted);
// 5: tools and materials in actual task context, not an architecture page.
begin(
  '资料和工具，跟着任务一起用',
  '连接工作所需',
  '依据：packages/plugins/documentation/websearch/README.md；packages/plugins/documentation/office/README.md；packages/plugins/documentation/document/README.md。只描述已经配置并获得授权的能力。'
);
text('你的资料', 78, 381, 600, 43, C.ink, true);
text('附件、已有文档、指定网页', 78, 452, 750, 35, C.muted);
line(78, 542, 710);
text('你选择的工具', 78, 586, 680, 43, C.ink, true);
text('按需加入检索、文档处理等能力', 78, 659, 770, 35, C.muted);
rect(920, 369, 602, 373, C.pale);
text('围绕同一个目标', 960, 443, 540, 43, C.blue, true);
text('减少来回复制', 960, 530, 520, 36, C.ink);
text('保留成果与修改记录', 960, 595, 540, 36, C.ink);
// 6: experience and optimization in benefit language.
begin(
  '满意的做法，留给下一次',
  '反馈带来改进',
  '依据：packages/development-runtime/agent-optimizer/README.md；packages/development-runtime/skill-optimizer/README.md；packages/development-runtime/README.md。采用需经比较验证与用户确认，不保证每次优化提升。'
);
rect(78, 375, 685, 155, C.pale);
text('“报告太长，先说值得关注什么。”', 109, 429, 635, 34, C.ink, true);
rect(811, 375, 711, 155, C.lav);
text('“这个结构很好，以后继续用。”', 843, 429, 650, 34, C.purple, true);
const feedback = [
  ['提出调整', '明确哪里不合用'],
  ['修改并测试', '用结果检查改进'],
  ['确认后沿用', '把方法留在助手里']
];
feedback.forEach(([a, b], i) => {
  const x = 78 + i * 506;
  line(x, 610, 432);
  text(a, x, 644, 450, 40, C.ink, true);
  text(b, x, 712, 470, 33, C.muted);
});
// 7: recurring use.
begin(
  '少重复交代，也少反复催办',
  '持续使用',
  '依据：packages/memory/README.md；packages/plugins/documentation/automation/README.md。记忆需实际保存并在授权范围内读取；计划运行受权限、资源和外部服务状态约束。'
);
rect(78, 369, 690, 363, C.pale);
text('记住你确认的偏好', 112, 415, 626, 44, C.blue, true);
text('报告先说结论', 112, 509, 626, 36);
text('内容保持简洁', 112, 574, 626, 36);
text('你可以查看、修改或忘记', 112, 655, 626, 31, C.muted);
rect(816, 369, 706, 363, C.lav);
text('按你设定的时间执行', 850, 415, 642, 44, C.purple, true);
text('例如每周一整理行业更新', 850, 509, 642, 35);
text('回看执行结果与异常', 850, 574, 642, 35);
text('你可以修改计划或停用', 850, 655, 642, 31, C.muted);
// 8: control and confidence.
begin(
  '任务交给助手，关键决定留给你',
  '使用有掌控感',
  '依据：packages/development-runtime/agent-creator/README.md；packages/plugins/documentation/document/README.md；packages/plugins/documentation/automation/README.md；AGENTS.md 个人优先与资源授权约束。'
);
column(78, '看得见', '进度与结果', ['做到了哪一步', '成果保存在哪里'], 420);
column(578, '改得动', '内容与做法', ['指出具体问题', '继续修改已有成果'], 420);
column(1078, '由你定', '使用与采用', ['选择授权的资源', '确认发布和改进版本'], 420);
// 9: closing use case distinct from an unsupported success case.
begin(
  '每周一份报告，聚焦值得跟进的变化',
  '应用场景示例',
  '场景需求：docs/sucai/keeco-film/新版操作提示词.md。此页是可配置场景与交付结构示意，不宣称录屏已完成 HTML 交付或定时运行，不呈现虚构行业事实。'
);
text('你给出范围', 78, 379, 680, 43, C.ink, true);
text('国内机构、指定网站和仓库', 78, 455, 740, 35, C.muted);
text('助手持续处理', 78, 574, 680, 43, C.ink, true);
text('采集、筛选、核验，再整理报告', 78, 650, 780, 34, C.muted);
rect(936, 355, 586, 427, C.pale);
text('每期报告的重点', 974, 402, 510, 43, C.blue, true);
text('哪些变化值得关注', 974, 499, 510, 35);
text('判断基于什么证据', 974, 570, 510, 35);
text('对产品有什么影响', 974, 641, 510, 35);
// 10: product loop tied back to a concrete next action.
begin(
  '一份成果，也是下一次工作的起点',
  '开始使用 KeeCo',
  '依据：packages/development-runtime/agent-creator/README.md；packages/development-runtime/agent-optimizer/README.md；packages/memory/README.md；packages/plugins/documentation/automation/README.md。价值闭环不构成完成率、耗时或经济收益保证。'
);
const close = [
  ['第一次', '带上资料，拿到成果'],
  ['满意后', '把做法留给专属助手'],
  ['下一次', '沿用偏好，按需或定时执行']
];
close.forEach(([a, b], i) => {
  const y = 384 + i * 107;
  text(a, 78, y, 295, 39, C.blue, true);
  text(b, 388, y, 1100, 42, C.ink, true);
  if (i < 2) line(388, y + 80, 1100);
});
text('从你每周都要做的一件事开始', 78, 777, 1440, 43, C.purple, true);
await fs.writeFile(path.join(dir, 'content.json'), JSON.stringify(pages, null, 2));
await (await PresentationFile.exportPptx(p)).save(path.join(dir, 'candidate.pptx'));
for (const [i, s] of p.slides.items.entries()) {
  const blob = await p.export({ slide: s, format: 'png', scale: 1.2 });
  await fs.writeFile(
    path.join(dir, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`),
    new Uint8Array(await blob.arrayBuffer())
  );
  console.log(`Rendered ${i + 1}/10`);
}
