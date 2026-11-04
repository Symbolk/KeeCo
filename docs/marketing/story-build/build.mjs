import fs from 'node:fs/promises';
import path from 'node:path';
import { Presentation, PresentationFile } from '@oai/artifact-tool';
const dir = path.dirname(new URL(import.meta.url).pathname);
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
const refs = {
  create:
    'packages/development-runtime/agent-creator/README.md；packages/development-runtime/skill-creator/README.md',
  tools:
    'packages/plugins/documentation/websearch/README.md；packages/plugins/documentation/office/README.md；packages/plugins/documentation/document/README.md',
  improve:
    'packages/development-runtime/agent-optimizer/README.md；packages/development-runtime/skill-optimizer/README.md',
  memory: 'packages/memory/README.md',
  schedule: 'packages/plugins/documentation/automation/README.md',
  case: 'docs/sucai/keeco-film/新版操作提示词.md'
};
function begin(title, topic, notes = '') {
  slide = p.slides.add();
  slide.background.fill = '#fff';
  parts = [];
  slide.images.add({
    blob: logo.buffer.slice(logo.byteOffset, logo.byteOffset + logo.byteLength),
    contentType: 'image/svg+xml',
    alt: 'KeeCo',
    position: { left: 78, top: 48, width: 180, height: 42.08 },
    fit: 'contain'
  });
  text(topic, 78, 146, 1444, 28, C.blue);
  if (title) text(title, 78, 221, 1444, 64, C.ink, true);
  slide.speakerNotes.text = notes;
  pages.push({ title: title || '让 AI 按你的方式工作', topic, parts });
}
function step(x, y, n, title, desc, w = 310) {
  line(x, y, w);
  text(n, x, y + 26, w, 32, C.blue);
  text(title, x, y + 91, w, 40, C.ink, true);
  text(desc, x, y + 162, w + 18, 31, C.muted);
}
// 1. The promise: a personal relationship with AI which continues through work.
begin(
  '',
  'KeeCo',
  `产品主张：以个人为中心，通过实际交付、反馈、可复用技能、记忆与自动任务形成持续使用。依据：${refs.create}；${refs.improve}；${refs.memory}；${refs.schedule}。这是产品价值主张，不是效果或成功率保证。`
);
text('让 AI', 78, 264, 1400, 104, C.ink, true);
text('按你的方式工作', 78, 407, 1440, 104, C.blue, true);
text('完成眼前的任务，留下经验，继续承担下一次', 82, 622, 1410, 39, C.muted);
text('你的目标、资料和做法，在 KeeCo 里连成一件事', 82, 752, 1410, 35, C.ink);
// 2. One recognizable job supplies narrative continuity.
begin(
  '一份报告背后，是一整条工作链',
  '故事从每周行业报告开始',
  `场景示例：${refs.case}。描述行业研究工作，不宣称已有客户效果或实录已完成交付。`
);
text('你想知道：这周有哪些变化，值得产品团队跟进？', 78, 341, 1430, 38, C.muted);
const flow = [
  ['找资料', '论文、产品和框架更新'],
  ['做判断', '筛选变化，核验依据'],
  ['写报告', '说明影响和适用限制'],
  ['持续跟进', '下周还要重新做一遍']
];
flow.forEach(([t, d], i) => {
  step(78 + i * 369, 452, String(i + 1).padStart(2, '0'), t, d, 318);
  if (i < 3) text('→', 399 + i * 369, 478, 44, 33, '#91a8d8');
});
text('KeeCo 要接住的，是这条连续的工作', 78, 779, 1430, 42, C.blue, true);
// 3. Capture the whole workflow as an assistant, not a technical construction tutorial.
begin(
  '这条流程，可以交给一个专属助手',
  '把工作交给 KeeCo',
  `创建能力：${refs.create}。自然语言是需求示例。创建产物需实际测试并经用户确认发布。`
);
rect(78, 364, 1444, 155, C.pale);
text('“按这些来源，每周给我一份有证据的行业判断。”', 114, 410, 1370, 42, C.blue, true);
text('你定义什么算做好', 78, 590, 660, 43, C.ink, true);
text('关注范围、判断标准、交付形式', 78, 664, 700, 34, C.muted);
text('KeeCo 组织怎么做', 846, 590, 650, 43, C.ink, true);
text('整理流程，配好技能，试跑后确认', 846, 664, 650, 34, C.muted);
text('一个专属智能体，承接你反复需要完成的工作', 78, 782, 1440, 36, C.blue);
// 4. Connect tools to the same story.
begin(
  '有了做法，助手还要能真正动手',
  '让助手具备工作所需',
  `依据：${refs.tools}。插件扩展已配置且获授权的工具和服务，实际可用性与读取结果以产品状态为准。`
);
text('指定资料', 78, 392, 660, 44, C.ink, true);
text('你的附件、文档和来源网站', 78, 467, 720, 36, C.muted);
line(78, 555, 700);
text('按需扩充工具', 78, 603, 710, 44, C.ink, true);
text('通过插件加入检索、文档处理等能力', 78, 678, 790, 32, C.muted);
rect(940, 377, 582, 391, C.pale);
text('围绕同一个任务', 975, 424, 518, 43, C.blue, true);
text('读取真实材料', 975, 527, 500, 36);
text('使用已授权工具', 975, 591, 500, 36);
text('保存可打开的成果', 975, 655, 510, 36);
// 5. First output gives a concrete picture of value.
begin(
  '第一次交付，让工作有了落点',
  '拿到可用的成果',
  `交付结构示意：${refs.case}。文件能力依据：${refs.tools}。此页不是已生成的行业报告，不包含虚构行业判断或客户案例。`
);
text('一份面向产品判断的报告', 78, 392, 790, 44, C.ink, true);
text('先看值得跟进的变化', 78, 488, 790, 38, C.muted);
text('再展开依据和限制', 78, 552, 790, 38, C.muted);
text('打开、检查，继续修改', 78, 704, 790, 42, C.blue, true);
rect(936, 367, 586, 416, C.pale);
text('报告交付示意', 975, 409, 510, 30, C.blue);
text('核心判断', 975, 478, 500, 43, C.ink, true);
line(975, 549, 503);
text('原文与证据', 975, 585, 510, 37);
text('适用边界与局限', 975, 660, 510, 37);
// 6. Feedback causes concrete improvement, with a real adoption boundary.
begin(
  '成果合不合用，你的一句话很关键',
  '用反馈校准助手',
  `依据：${refs.improve}。改进通过比较和验证评估，由用户确认采用。没有可信提升时保留原版本。`
);
rect(78, 375, 1444, 152, C.pale);
text('“摘要太长，先告诉我值不值得跟进。”', 115, 423, 1370, 45, C.blue, true);
[
  ['指出问题', '把期待说具体'],
  ['修改并验证', '比较调整前后的结果'],
  ['确认采用', '把改好的做法留下来']
].forEach(([a, b], i) => {
  step(78 + i * 505, 602, String(i + 1).padStart(2, '0'), a, b, 432);
  if (i < 2) text('→', 530 + i * 505, 628, 42, 32, '#91a8d8');
});
// 7. Distinguish personal memory from reusable skills in user language.
begin(
  '这次确认的，下次接着用',
  '让经验留在 KeeCo',
  `依据：${refs.memory}；${refs.create}；${refs.improve}。记忆保存与技能更新是不同产品操作，不暗示所有反馈自动永久保存或自动提高效果。`
);
rect(78, 380, 690, 370, C.pale);
text('记忆留下你的偏好', 112, 427, 625, 44, C.blue, true);
text('更关注产品判断', 112, 523, 625, 37);
text('先说结论，再展开依据', 112, 589, 625, 37);
text('减少重复交代背景和要求', 112, 682, 630, 32, C.muted);
rect(817, 380, 705, 370, C.lav);
text('技能留下可复用的做法', 850, 427, 645, 44, C.purple, true);
text('如何筛选与核验', 850, 523, 630, 37);
text('按什么结构交付报告', 850, 589, 630, 37);
text('让确认过的方法持续发挥作用', 850, 682, 636, 31, C.muted);
// 8. Recurrence closes the running scenario.
begin(
  '到了下一周，工作可以接着开始',
  '从一次完成到持续执行',
  `依据：${refs.schedule}；${refs.memory}。每周一 09:00 是配置示例，不代表该演示任务已经启用。自动任务可能因权限、资源、预算或外部服务失败，执行结果和异常可查看。`
);
text('周一 09:00', 78, 408, 730, 91, C.blue, true);
text('按你确认的计划发起任务', 82, 553, 730, 36, C.muted);
text('运行结果和异常，都能回看', 82, 627, 750, 34, C.muted);
rect(939, 377, 583, 390, C.pale);
text('同一个专属助手', 976, 424, 510, 42, C.ink, true);
text('读取这一周的新资料', 976, 522, 510, 36);
text('沿用你的偏好和方法', 976, 588, 510, 36);
text('生成新一期报告', 976, 654, 510, 36, C.blue, true);
// 9. Expand by reusing one coherent product approach, not listing disconnected modules.
begin(
  '跑通一件事，就多了一种工作能力',
  '一份周报，延伸到更多日常工作',
  `依据：${refs.create}；${refs.tools}。以下是基于现有文档与研究能力的使用场景示例，不宣称预置助手已经安装、所有场景通过验收或存在实测收益。`
);
text('同一个 KeeCo，承接不同的目标', 78, 351, 1440, 38, C.muted);
const more = [
  ['研究与追踪', '把资料变成判断'],
  ['方案与写作', '把想法变成文稿'],
  ['文件与表格', '把材料整理成可用成果']
];
more.forEach(([a, b], i) => {
  const x = 78 + i * 506;
  line(x, 470, 432);
  text(a, x, 516, 450, 44, C.ink, true);
  text(b, x, 604, 467, 35, C.muted);
});
rect(78, 733, 1444, 89, C.pale);
text('继续使用已有助手，也能用自然语言建立新的助手', 112, 751, 1370, 36, C.blue);
// 10. Ownership and user agency are the distinguishing product principle.
begin(
  '这些积累，始终围绕你',
  'KeeCo 的产品理念',
  `个人优先原则依据：AGENTS.md。人先是自己，再是员工；组织关系扩展授权资源，不代表个人数据自动转移。该页表达产品原则，不将企业退出、治理等全量行为宣称为已经验收。具体控制依据：${refs.memory}；${refs.improve}；${refs.tools}；${refs.schedule}。`
);
text('你的资料、偏好和做法', 78, 386, 1430, 67, C.blue, true);
text('共同塑造适合你的 AI 工作方式', 78, 482, 1430, 50, C.ink, true);
line(78, 624, 1444);
text('你选择', 78, 665, 330, 39, C.ink, true);
text('用哪些资料和工具', 78, 730, 460, 33, C.muted);
text('你确认', 580, 665, 330, 39, C.ink, true);
text('采用哪些成果和改进', 580, 730, 460, 33, C.muted);
text('你掌握', 1082, 665, 330, 39, C.ink, true);
text('偏好与持续任务的调整', 1082, 730, 450, 32, C.muted);
// 11. Return to the opening promise and close the entire product loop.
begin('', 'KeeCo');
slide.speakerNotes.text = `产品愿景总结，基于现有创建、交付、反馈、技能复用、记忆与自动任务能力：${refs.create}；${refs.tools}；${refs.improve}；${refs.memory}；${refs.schedule}。不承诺无限自主执行或每次改进均有效。`;
text('让每一次交付', 78, 267, 1430, 94, C.ink, true);
text('成为下一次工作的积累', 78, 397, 1450, 88, C.blue, true);
text('你提出目标，KeeCo 完成工作', 82, 576, 1410, 41, C.ink);
text('你确认做法，助手带着经验继续', 82, 649, 1410, 41, C.ink);
text('让每个人，拥有一套按自己方式工作的 AI', 82, 780, 1410, 39, C.purple, true);
await fs.writeFile(path.join(dir, 'content.json'), JSON.stringify(pages, null, 2));
await (await PresentationFile.exportPptx(p)).save(path.join(dir, 'candidate.pptx'));
for (const [i, s] of p.slides.items.entries()) {
  const blob = await p.export({ slide: s, format: 'png', scale: 1.2 });
  await fs.writeFile(
    path.join(dir, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`),
    new Uint8Array(await blob.arrayBuffer())
  );
  console.log(`Rendered ${i + 1}/${p.slides.items.length}`);
}
