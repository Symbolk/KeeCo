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
begin(
  '让 AI 的能力，成为你的能力',
  refs + ' 产品定位与价值主张。素材为成果概念视觉，不对应特定场景或实测报告。'
);
await pic('outputs', 630, 165, 970, 647);
brand();
t('让 AI 的能力，', 76, 234, 1110, 94, C.ink, true);
t('成为你的能力', 76, 369, 1110, 94, C.blue, true);
t('KeeCo，你的专属 AI 工作伙伴', 82, 635, 790, 35, C.ink);
t('做成事情，积累经验，持续使用', 82, 704, 770, 32, C.gray);
begin(
  '强大的 AI，怎样真正为你所用？',
  refs + ' 以用户问题引出产品机会，不作为行业统计、竞品评测或市场趋势事实。'
);
brand();
t('强大的 AI，', 78, 207, 900, 88, C.ink, true);
t('怎样真正为你所用？', 78, 327, 1300, 88, C.blue, true);
t('从“能回答”走到“能承担工作”，用户还需要：', 83, 503, 1440, 37, C.gray);
[
  ['按我的标准', '理解目标，也知道怎样算做好'],
  ['把事情做完', '组织所需能力，交付可用成果'],
  ['下次接着用', '留下方法，减少重复准备']
].forEach(([a, b], i) => {
  const x = 83 + i * 504;
  t(a, x, 629, 480, 47, C.ink, true);
  t(b, x, 717, 475, 28, C.gray);
});
begin(
  'KeeCo，把 AI 组织成围绕你的工作能力',
  refs +
    ' 顶层产品关系图。模型选择依赖已授权目录，工具通过插件提供；创建、运行、记忆和优化是不同操作，不表示无条件自动发生。另依据 packages/model-gateway/README.md。'
);
brand();
t('KeeCo，把 AI 组织在你身边', 78, 166, 1450, 68, C.ink, true);
t('你的目标与标准', 573, 290, 730, 50, C.blue, true);
box(798, 362, 2, 46, C.line);
box(80, 408, 390, 219, C.pale);
t('你可用的资源', 112, 443, 340, 39, C.ink, true);
t('模型、插件与资料', 112, 527, 350, 31, C.gray);
line(487, 514, 101, C.blue);
box(605, 408, 390, 219, '#315ded');
t('你的专属助手', 637, 443, 340, 39, '#ffffff', true);
t('智能体组织任务，技能提供做法', 635, 530, 355, 23, '#ffffff');
line(1012, 514, 101, C.blue);
box(1130, 408, 390, 219, C.pale);
t('你拿到的成果', 1162, 443, 340, 39, C.ink, true);
t('报告、文稿与文件', 1162, 527, 350, 31, C.gray);
box(277, 684, 1046, 98, '#f5f1fd');
t('偏好记下来，方法留下来，下一次继续用', 317, 707, 980, 37, C.purple, true);
box(797, 625, 2, 59, C.line);
t('反馈与记忆连接每一次工作，定时任务让能力持续发挥作用', 180, 818, 1310, 29, C.gray);
begin(
  '你说想怎么做，KeeCo 帮你建成能力',
  refs +
    ' 依据 agent-creator 与 skill-creator。草稿需测试并确认发布，不承诺零配置或所有需求自动完成。'
);
brand();
t('你说想怎么做，', 78, 204, 1250, 80, C.ink, true);
t('KeeCo 帮你建成能力', 78, 316, 1430, 80, C.blue, true);
t('自然语言', 82, 508, 520, 68, C.ink, true);
t('描述目标、流程与标准', 84, 610, 530, 35, C.gray);
line(603, 559, 124, C.blue);
t('专属智能体 + 配套技能', 792, 516, 740, 48, C.ink, true);
t('整理方法，分工执行，反复调用', 796, 610, 715, 33, C.gray);
t('把你熟悉的做事方式，变成可以反复使用的助手', 83, 768, 1420, 39, C.blue);
begin(
  '能力随需求扩展，工作始终围绕目标',
  refs + ' 能力来自已配置并获授权的模型、插件与资料。不得理解为任意服务均可接入。概念配图。'
);
await pic('tools', 600, 183, 1000, 667);
brand();
t('能做的事，', 78, 215, 1050, 88, C.ink, true);
t('随你的需求扩展', 78, 335, 1150, 88, C.blue, true);
t('按任务选择模型', 83, 534, 740, 38, C.ink, true);
t('用插件连接工具与服务', 83, 610, 790, 36, C.ink, true);
t('把资料带入实际工作', 83, 685, 740, 36, C.ink, true);
t('让已有资源，服务于同一个目标', 83, 783, 850, 32, C.gray);
begin(
  '一次交付，也可以是下一次的积累',
  refs +
    ' 依据 memory、agent-optimizer、skill-optimizer。偏好保存、技能复用和优化评测分别执行。未验证提升不替换原版，不暗示自动永久学习或效果保证。'
);
brand();
t('一次交付，', 78, 196, 1420, 88, C.ink, true);
t('也是下一次积累的起点', 78, 316, 1450, 79, C.blue, true);
t('你给反馈', 82, 526, 440, 49, C.ink, true);
t('指出期待与实际的差距', 84, 617, 440, 30, C.gray);
line(428, 563, 110);
t('KeeCo 验证改进', 581, 526, 480, 49, C.ink, true);
t('比较候选，用结果判断', 584, 617, 465, 30, C.gray);
line(1008, 563, 78);
t('确认后继续用', 1127, 526, 410, 49, C.ink, true);
t('保留偏好，复用方法', 1130, 617, 400, 30, C.gray);
box(82, 733, 1440, 95, C.pale);
t('记忆让助手更了解你，技能让好方法持续可用', 117, 756, 1360, 37, C.blue, true);
begin(
  '一次建立，持续派上用场',
  refs +
    ' 已有智能体可复用；定时任务需要配置和确认。执行可能受权限、预算和外部服务影响，可查执行记录和异常。'
);
brand();
t('一次建立，', 78, 198, 1440, 91, C.ink, true);
t('持续派上用场', 78, 320, 1440, 91, C.blue, true);
t('需要时，直接交办', 82, 533, 750, 50, C.ink, true);
t('沿用已有助手、方法和偏好', 85, 623, 740, 34, C.gray);
t('到时间，按计划运行', 873, 533, 690, 50, C.ink, true);
t('持续处理反复发生的工作', 876, 623, 665, 34, C.gray);
t('执行过程有记录，下一次不必从头准备', 85, 773, 1440, 38, C.blue);
begin(
  '从你出发，始终围绕你',
  refs +
    ' 个人优先理念依据AGENTS.md。此页是产品原则与已实现用户控制的归纳，不宣称企业退出、跨组织记忆等行为全量验收。'
);
brand();
t('从你出发，始终围绕你', 78, 181, 1450, 79, C.ink, true);
t('你', 100, 315, 480, 310, C.blue, true, 400);
t('目标由你定义', 756, 345, 760, 55, C.ink, true);
t('选择适合自己的模型与能力', 759, 431, 758, 32, C.gray);
t('做法由你确认', 756, 540, 760, 55, C.ink, true);
t('调整记忆、采用改进、管理持续任务', 759, 626, 758, 32, C.gray);
t('KeeCo 的起点，是让每个人先拥有自己的 AI 能力', 85, 791, 1450, 36, C.blue);
begin(
  '以行业研究为例，把产品逻辑跑成一份报告',
  refs +
    ' 示例用途，不是实录完成情况。七个技能为此场景配置：采集来源、筛选去重、论文初读、论文精读、产品框架案例研判、行业研判与写作、HTML呈现。'
);
brand();
t('这套能力，如何落到一件事上？', 78, 175, 1450, 68, C.ink, true);
t('以 Agent 行业报告为例', 82, 284, 1430, 37, C.blue);
t('建立', 82, 409, 360, 47, C.ink, true);
t('1 个智能体', 83, 493, 410, 42, C.blue, true);
t('7 个技能协作', 83, 564, 410, 38, C.purple, true);
t('把研究流程变成专属助手', 84, 665, 415, 28, C.gray);
line(466, 540, 115);
t('运行', 629, 409, 380, 47, C.ink, true);
t('采集与筛选', 630, 493, 450, 34);
t('论文解读与产品研判', 630, 557, 470, 34);
t('形成判断并生成 HTML', 630, 621, 470, 32);
line(1062, 540, 76);
box(1170, 395, 353, 324, C.pale);
t('交付', 1200, 428, 294, 40, C.ink, true);
t('可阅读的报告', 1201, 510, 295, 35, C.blue, true);
t('有依据的产品判断', 1201, 585, 296, 27, C.gray);
t('反馈改进做法，记忆保留偏好，再按周持续追踪', 83, 786, 1450, 36, C.blue);
begin(
  '让 AI 的进步，成为每个人持续可用的能力',
  refs + ' 产品愿景和商业价值总结，不代表量化收益、保证每次成功或无条件自动成长。'
);
brand();
t('AI 的进步，', 78, 200, 1440, 110, C.ink, true);
t('成为你的长期能力', 78, 349, 1450, 110, C.blue, true);
t('今天完成工作，明天带着经验继续', 84, 557, 1420, 43, C.gray);
const end = [
  ['更容易开始', '用语言建立助手'],
  ['经验可以积累', '把好方法留下来'],
  ['反复派上用场', '随时交办，按期运行']
];
end.forEach(([a, b], i) => {
  const x = 85 + i * 505;
  t(a, x, 714, 465, 43, C.ink, true);
  t(b, x, 788, 470, 29, C.gray);
});
const talks = [
  '我们想解决的，是一个很直接的问题：AI 不断进步，这些进步怎样进入普通人的实际工作？KeeCo 的目标，是让每个人能把自己的目标、资源和经验组织起来，建立长期可用的 AI 能力。',
  '用户需要的不只是一次不错的回答。工作有自己的标准，有要交付的成果，很多事情还会反复发生。KeeCo 从这几个连续的要求出发，设计整个产品。',
  '这就是 KeeCo 的整体逻辑。用户站在起点，提出目标和标准。模型、插件和资料围绕任务组合，专属智能体调用配套技能完成工作。交付之后，用户的反馈与确认过的偏好、方法进入后续使用，形成连续的关系。',
  '这套能力不要求用户先学会开发。用户用自然语言描述自己要做什么、希望怎样做。KeeCo 把需求整理成智能体和配套技能，经过测试和确认，留下一个可以再次调用的助手。',
  '助手也不应停留在固定能力里。需求变化时，用户可以选择适合任务的模型，通过插件加入工具，把自己的资料带进来。这些资源最终都服务于工作目标。',
  '交付带来反馈，反馈又能改进做法。但改进需要比较和验证，由用户确认采用。记忆保留偏好，技能保留可复用的方法，这样使用经验才有机会成为下一次工作的起点。',
  '当助手和方法建立起来，价值就延伸到了后续使用。临时有事可以直接交办，规律发生的工作可以设置计划。用户查看执行记录和结果，出现异常也有依据可查。',
  '这一切始终围绕用户展开。目标、资源选择和采用哪些改进由用户掌握。我们希望先把个人使用的闭环做好，让每个人有适合自己的 AI 能力。',
  '行业报告只是一个例子。用户把研究流程交给一个智能体，由七个技能分工完成资料采集、筛选、论文解读、产品研判和报告呈现。之后的反馈、记忆和定时任务把一次研究连接到持续追踪。',
  '回到最开始的问题，KeeCo 想让 AI 的进步成为用户长期可用的能力。用语言开始，靠交付验证，把好方法留下来，让今天完成的工作成为明天继续做事的基础。'
];
p.slides.items.forEach((v, i) => {
  v.speakerNotes.text = '讲述建议：' + talks[i] + '\n\n事实边界与依据：' + v.speakerNotes.text;
});
await fs.writeFile(path.join(dir, 'content.json'), JSON.stringify(pages, null, 2));
await fs.writeFile(
  path.join(dir, '讲述主线.md'),
  '# KeeCo 产品演讲主线\n\n核心主张：把 AI 的进步，变成每个人持续可用的能力。\n\n' +
    pages.map((v, i) => `${i + 1}. ${v.title}`).join('\n') +
    '\n\n前三页建立定位、用户需求和产品版图；第4到8页解释能力如何建立、扩展、积累、持续使用及由谁掌握；第9页用行业报告证明闭环；第10页回到长期价值。\n'
);
await (await PresentationFile.exportPptx(p)).save(path.join(dir, 'candidate.pptx'));
for (const [i, s] of p.slides.items.entries()) {
  const b = await p.export({ slide: s, format: 'png', scale: 1.2 });
  await fs.writeFile(
    path.join(dir, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`),
    new Uint8Array(await b.arrayBuffer())
  );
  console.log(`Rendered ${i + 1}/10`);
}
