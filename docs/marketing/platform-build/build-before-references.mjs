import fs from 'node:fs/promises';
import path from 'node:path';
import { Presentation, PresentationFile, FileBlob } from '@oai/artifact-tool';
const root = process.cwd(),
  dir = path.dirname(new URL(import.meta.url).pathname),
  assets = path.join(root, 'docs/marketing/visual-build/assets');
// Retain the source presentation's dimensions and theme; rebuild its narrative in the same editable design language.
const p = await PresentationFile.importPptx(
  await FileBlob.load(path.join(root, 'docs/marketing/pptx/KeeCo-产品故事-视觉版.pptx'))
);
p.slides.keep([]);
const assetBytes = new Map(
  await Promise.all(
    ['logo', 'hero'].map(async (n) => [n, await fs.readFile(path.join(assets, n + '.png'))])
  )
);
const pages = [];
let s, parts;
const C = {
  ink: '#122039',
  blue: '#315ded',
  purple: '#805bd5',
  gray: '#68758d',
  line: '#dae2f1',
  pale: '#f3f6fc',
  lav: '#f6f2fc'
};
function t(str, x, y, w, size = 36, color = C.ink, bold = false, h = size * 1.45) {
  let q = s.shapes.add({
    geometry: 'textbox',
    position: { left: x, top: y, width: w, height: h },
    fill: 'none',
    line: { width: 0, fill: 'none' }
  });
  q.text = str;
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
  parts.push({ text: str, x, y, w, h, size, color, bold });
  return q;
}
function box(x, y, w, h, fill, stroke = 'none') {
  return s.shapes.add({
    geometry: 'rect',
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { width: stroke === 'none' ? 0 : 1, fill: stroke }
  });
}
function line(x, y, w, color = C.line) {
  box(x, y, w, 2, color);
}
function vline(x, y, h, color = C.line) {
  box(x, y, 2, h, color);
}
function img(name, x, y, w, h) {
  s.images.add({
    blob: new Uint8Array(assetBytes.get(name)),
    contentType: 'image/png',
    alt: name === 'logo' ? 'KeeCo' : '工作成果概念视觉',
    position: { left: x, top: y, width: w, height: h },
    fit: 'contain'
  });
}
function begin(title, story, refs, status = '') {
  s = p.slides.add();
  s.background.fill = '#fff';
  parts = [];
  pages.push({ title, story, refs, status, parts });
  s.speakerNotes.text = `讲述：${story}\n\n依据：${refs.join('；')}\n\n内容口径：以2026-10-13当前工作区代码和实施记录为依据。代码及专项验证不代表全部场景、全部部署均已验收。建设与规划页有可见标记。商业价值是产品主张，不是量化收益承诺。`;
  img('logo', 76, 48, 184, 43);
  if (status) t(status, 1110, 53, 410, 26, C.purple);
}
function title(a, b = '') {
  t(a, 78, 174, 1450, 73, C.ink, true);
  if (b) t(b, 78, 273, 1450, 73, C.blue, true);
}
function sub(str, y = 390) {
  t(str, 82, y, 1430, 35, C.gray);
}
function row(y, a, b, col = C.blue) {
  t(a, 83, y, 430, 42, col, true);
  t(b, 541, y + 5, 970, 33, C.gray);
}
function steps(labels, y = 570, { x = 82, gap = 374, size = 42, desc = [] } = {}) {
  labels.forEach((a, i) => {
    const left = x + i * gap;
    t(a, left, y, gap - 25, size, i === labels.length - 1 ? C.blue : C.ink, true);
    if (desc[i]) t(desc[i], left, y + 78, gap - 20, 29, C.gray);
    if (i < labels.length - 1) line(left + gap - 92, y + 31, 61);
  });
}
const R = {
  principle: 'AGENTS.md',
  session: 'packages/session/src/domain.ts；packages/session/src/service.ts',
  work: 'docs/plans/2026-10-13-unified-file-workbench.md',
  h2h: 'docs/reviews/2026-10-13-h2h-intent-router.md',
  memory: 'packages/memory/README.md',
  highlights: 'docs/reviews/2026-10-11-highlights-acceptance.md',
  creator:
    'packages/development-runtime/README.md；packages/development-runtime/skill-creator/skills/skill-creator/references/workflow.md',
  optimizer:
    'packages/development-runtime/agent-optimizer/README.md；packages/development-runtime/agent-optimizer/skills/agent-optimizer/references/workflow.md',
  auto: 'packages/plugins/documentation/automation/README.md；packages/automation/src/dispatcher.ts',
  models:
    'packages/model-gateway/src/catalog/types.ts；docs/reviews/2026-10-12-model-pricing-display.md',
  plugins: 'docs/reviews/2026-10-12-cordis-session-composition.md',
  community: 'docs/plans/2026-10-12-community-cordis-composition-architecture.md',
  market: 'src/client/app/pages/MarketPage.tsx',
  teams: 'packages/plugins/documentation/team-spaces/README.md',
  budget: 'packages/plugins/documentation/budget/README.md',
  channels: 'docs/plans/2026-10-07-channel-messaging-design.md',
  devices: 'docs/reviews/2026-10-12-login-devices.md',
  multidevice: 'docs/plans/2026-09-23-cordis-device-network-design.md',
  lite: 'docs/reviews/2026-10-13-resource-remediation-continuation.md',
  case: 'docs/sucai/keeco-film/新版操作提示词.md',
  genui: 'packages/plugins/documentation/genui/README.md'
};
// 1 — Promise: a product for the whole person, not a single task.
begin(
  '你的 AI，和你一起把事情做成',
  '开场先讲人与AI的关系。KeeCo的目标是让每个人拥有一套能持续使用、逐步积累的AI工作能力。交流、交付和成长属于同一个产品，后面会逐步展开。',
  [R.principle, R.creator, R.session]
);
t('你的 AI，', 78, 225, 1450, 112, C.ink, true);
t('和你一起把事情做成', 78, 380, 1450, 96, C.blue, true);
t('KeeCo 个人 AI 工作平台', 84, 610, 1410, 43, C.ink, true);
t('从日常交流，到工作交付，再到能力积累', 84, 718, 1410, 37, C.gray);
// 2 — The strategic problem.
begin(
  '每一次使用，都应该留下点什么',
  '我们不把价值只放在当下的一次回答上。做完工作后，用户应能继续拥有成果、确认过的方法，以及下一次不必重新交代的背景。这个长期积累的视角，决定了KeeCo的整个产品结构。',
  [R.memory, R.work, R.creator]
);
title('每一次使用，', '都应该留下点什么');
[
  ['成果', '下次能继续修改'],
  ['方法', '下次能重复使用'],
  ['理解', '下次少从头交代']
].forEach(([a, b], i) => {
  let x = 83 + i * 505;
  t(a, x, 515, 470, 68, i === 1 ? C.blue : C.ink, true);
  t(b, x, 626, 470, 34, C.gray);
});
t('把一次次使用，变成属于你的长期积累', 83, 780, 1440, 42, C.blue, true);
// 3 — Product map: all surfaces serve the same person.
begin(
  '一个 KeeCo，围绕一个人持续工作',
  '这一页是整套产品版图。交心理解人，会话与项目承接工作，智能体与技能形成可复用能力，模型、插件及协作扩展资源。它们共享用户、任务和资源边界，不要求用户在一堆独立工具之间重新解释自己。',
  [R.principle, R.h2h, R.session, R.creator, R.market]
);
title('一个 KeeCo，围绕一个人持续工作');
const map = [
  { x: 82, y: 365, a: '理解你', b: '交心与个人记忆', c: C.blue },
  { x: 976, y: 365, a: '完成工作', b: '会话、项目与文件', c: C.blue },
  { x: 82, y: 633, a: '积累能力', b: '智能体、技能与优化', c: C.purple },
  { x: 976, y: 633, a: '扩展能力', b: '模型、插件与协作', c: C.purple }
];
map.forEach((q) => {
  box(q.x, q.y, 540, 178, q.c === C.blue ? C.pale : C.lav);
  t(q.a, q.x + 30, q.y + 25, 480, 43, q.c, true);
  t(q.b, q.x + 30, q.y + 101, 480, 31, C.gray);
});
line(622, 454, 354);
line(622, 722, 354);
vline(798, 454, 268);
box(699, 506, 200, 164, '#fff');
t('你', 758, 524, 150, 83, C.ink, true);
// 4 — Development and execution in user language.
begin(
  '一边完成工作，一边形成自己的能力',
  'KeeCo有两条相互推动的主线。使用已有能力完成任务，真实反馈又推动方法改进；把方法创建为智能体与技能后，它们进入下一次工作。开发与执行的衔接是整体产品成立的关键，而不是两个并列的技术模块。',
  [R.creator, R.optimizer, R.session, R.auto]
);
title('一边完成工作，', '一边形成自己的能力');
t('把方法做成能力', 83, 450, 1430, 35, C.purple, true);
steps(['说清需求', '创建助手', '测试改进', '确认使用'], 516, { size: 39 });
t('让能力完成工作', 83, 661, 1430, 35, C.blue, true);
steps(['提出目标', '调用能力', '交付成果', '反馈与积累'], 729, { size: 39 });
// 5 — Personal relationship before tasks.
begin(
  '先认识你，再进入你的工作',
  '交心提供长期交流的起点，理解用户的偏好、约束和协作方式。需要做具体任务时，系统给出合适的去向建议，由用户点击进入新对话或已有项目。交心不在背后偷偷创建或启动复杂任务。',
  [R.h2h, R.memory]
);
title('先认识你，', '再进入你的工作');
t('交心', 82, 478, 470, 93, C.blue, true);
t('了解偏好，也让你了解 KeeCo', 82, 623, 690, 33, C.gray);
t('任务与项目', 856, 486, 650, 55, C.ink, true);
t('该去哪里继续，给你清楚的建议', 856, 588, 660, 33, C.gray);
t('由你选择，再开始行动', 856, 681, 660, 39, C.blue, true);
// 6 — Output-oriented workbench.
begin(
  '对话里提出目标，工作台里完成交付',
  '进入工作后，交流和成果处于同一个工作环境。文件能直接打开，用户能继续编辑，AI修改也能查看和采用。这里既有文档与表格，也有报告、网页和代码材料，不把一段回复冒充最终交付。',
  [R.work, 'packages/plugins/documentation/office/README.md', R.genui]
);
title('对话里提出目标，', '工作台里完成交付');
box(82, 460, 555, 287, C.pale);
t('左边，一起推进', 116, 498, 490, 43, C.blue, true);
t('提要求、补资料、确认修改', 116, 596, 490, 31, C.gray);
box(686, 460, 832, 287, C.lav);
t('右边，直接处理成果', 723, 498, 750, 43, C.purple, true);
t('文档  /  表格  /  演示文稿', 723, 587, 740, 35);
t('网页  /  代码  /  文件阅读', 723, 652, 740, 35);
// 7 — Long-horizon projects.
begin(
  '值得长期做的事，有地方接着做',
  '一次任务结束不意味着所有背景都要消失。项目把相关对话、资料和文件组织起来，项目记忆保留适用背景，高光帮助找回关键决定。长期研究、产品筹备或学习，都可以在原有积累上继续。',
  [R.work, R.memory, R.highlights, 'packages/session/src/projects-pg.ts']
);
title('值得长期做的事，', '有地方接着做');
row(472, '项目组织工作', '相关对话与资料，围绕同一个目标');
row(593, '文件保留成果', '继续编辑，查看变更与历史版本');
row(714, '高光找回关键', '当时的判断、决定和原始依据');
// 8 — Scheduled work.
begin(
  '重要的事，也可以按计划继续',
  '有些价值来自持续，而不是一次完成。用户确认自动任务的时间、范围和要求，系统按计划发起，并留下下一次时间、结果和失败状态。持续执行仍受权限、预算和外部服务约束。',
  [R.auto]
);
title('重要的事，', '也可以按计划继续');
t('按时开始', 83, 510, 650, 78, C.blue, true);
t('到点发起已经确认的任务', 87, 634, 670, 34, C.gray);
t('有迹可循', 856, 510, 650, 78, C.ink, true);
t('下一次时间、执行结果、异常原因', 859, 634, 670, 33, C.gray);
t('从“想起来再做”，到有计划地持续推进', 86, 781, 1420, 39, C.ink);
// 9 — Natural-language creation.
begin(
  '你的专业做法，可以成为一个专属助手',
  '当一项工作需要反复完成，用户不必永远从空白对话开始。通过自然语言说明目标、材料、方法与标准，创建器把它整理为智能体和配套技能。用户保留确认权，后续也能继续修改和优化。',
  [R.creator]
);
title('你的专业做法，', '可以成为一个专属助手');
t('智能体', 83, 490, 650, 67, C.blue, true);
t('负责把整件事完成', 87, 599, 650, 39);
t('承接目标，组织步骤与所需能力', 87, 676, 680, 32, C.gray);
t('Skill', 858, 490, 650, 67, C.purple, true);
t('留下可复用的做事方法', 862, 599, 650, 39);
t('让特定环节有步骤、有标准', 862, 676, 650, 32, C.gray);
// 10 — Evaluation as credibility.
begin(
  '能不能用，要看实际结果',
  '创建后的评测要回答三个问题：任务是否完成，结果是否满足要求，遇到缺资料或失败时是否如实处理。测试通过只覆盖实际测试的案例，不等于万能保证。强调这件事，是为了让用户有依据地使用和发布。',
  [R.creator, 'docs/reviews/2026-10-12-creator-test-reliability.md']
);
title('能不能用，', '要看实际结果');
row(462, '做到了吗', '实际执行，核对工具与成果回执');
row(585, '做得对吗', '对照任务标准，检查依据与质量');
row(708, '遇到问题呢', '缺资料、读取失败，也纳入测试');
// 11 — Measured improvements, human adoption.
begin(
  '越用越好，靠比较和验证',
  '真正的优化需要原版本作为基线。KeeCo在固定依赖和预算内比较候选，再通过独立案例验证，最终让用户确认采用。创建时的失败修复也已接入，但有限修复与独立验证的增益实验不是一回事。',
  [R.optimizer, R.creator]
);
title('越用越好，', '靠比较和验证');
steps(['原版基线', '候选改进', '独立验证', '你确认采用'], 494, {
  size: 41,
  desc: ['先知道现在怎样', '围绕真实问题调整', '检查能否推广', '没有提升就保留原版']
});
box(83, 718, 1433, 91, C.pale);
t('改一段指令，也要看下一次能不能做得更好', 116, 738, 1360, 36, C.blue, true);
// 12 — Retained experience: distinct functions.
begin(
  '成果之外，你还留下了经验',
  '随着使用深入，用户积累的不只是一堆聊天。记忆保留长期背景，技能保留方法，高光保留值得再找到的决定与依据。三者各司其职，用户仍能更正或管理，并受到当前访问权限约束。',
  [R.memory, R.highlights, R.creator]
);
title('成果之外，', '你还留下了经验');
const keep = [
  ['记忆', '我是谁，关心什么'],
  ['技能', '这类事，应该怎么做'],
  ['高光', '当时为何这样决定']
];
keep.forEach(([a, b], i) => {
  const x = 83 + i * 505;
  line(x, 488, 432);
  t(a, x, 525, 455, 62, i === 1 ? C.purple : C.blue, true);
  t(b, x, 636, 460, 32, C.gray);
});
t('少重复交代，少重复摸索，重要的判断找得回来', 83, 779, 1440, 36, C.ink);
// 13 — Model choice supports ownership.
begin(
  '模型可以选择，工作仍在同一个地方',
  '用户可以配置自己的模型，也可以使用获授权的团队模型。KeeCo负责把可用能力、价格和用量放回同一个产品。用户长期留下的工作与方法不应依赖某一个聊天入口，但不同模型的具体能力仍要实际匹配。',
  [R.models, 'docs/plans/2026-10-07-model-onboarding-implementation.md']
);
title('模型可以选择，', '工作仍在同一个地方');
row(471, '个人接入', '按自己的需求配置模型');
row(592, '授权使用', '获得团队提供的模型资源');
row(713, '看清消耗', '价格、调用用量与额度有据可查');
// 14 — Tools and plugins.
begin(
  '需要什么能力，就扩充什么能力',
  '模型之外，真正完成工作还需要搜索、文件处理、业务工具和执行环境。KeeCo通过插件、工具接入与已有运行能力扩充助手。这里讲已存在的能力类型，不承诺所有第三方系统都已接通。',
  [
    R.plugins,
    'packages/plugins/documentation/websearch/README.md',
    'docs/plans/2026-10-09-agent-studio-simple-design.md',
    R.lite
  ]
);
title('需要什么能力，', '就扩充什么能力');
t('检索与资料', 83, 492, 650, 47, C.blue, true);
t('获取信息，回到原始依据', 87, 575, 680, 33, C.gray);
t('文档与办公', 856, 492, 650, 47, C.purple, true);
t('处理文件，形成可用成果', 860, 575, 680, 33, C.gray);
t('工具与服务', 83, 690, 650, 47, C.blue, true);
t('接入获授权的外部能力', 87, 773, 680, 33, C.gray);
t('受控执行', 856, 690, 650, 47, C.purple, true);
t('在适用环境中完成操作', 860, 773, 680, 33, C.gray);
// 15 — Store and ecosystem, visible maturity boundary.
begin(
  '好用的能力，应该容易找到和复用',
  '用户不应每次从零创建。应用商店已有智能体、技能、模型、插件等目录与使用入口。更开放的社区发布、安装和组合正在完善，未来让专业贡献与使用需求彼此连接。',
  [R.market, R.community],
  '社区组合持续建设'
);
title('好用的能力，', '应该容易找到和复用');
steps(['发现能力', '了解用途', '安装或授权', '用于工作'], 497, { size: 40 });
t('已有：统一目录与内置能力使用', 85, 681, 1400, 35, C.blue, true);
t('建设方向：让社区贡献进入同一套使用流程', 85, 755, 1400, 35, C.purple);
// 16 — People plus agents.
begin(
  '同一件事，可以让合适的人与助手参与',
  '个人工作可以延伸为协作。统一会话已有成员角色、历史可见性和智能体委派基础，参与者围绕同一件事推进。我们不把这种基础能力夸大成任意复杂工作都能自动组队完成。',
  [R.session],
  '协作基础已具备'
);
title('同一件事，', '让合适的人与助手参与');
box(83, 469, 1433, 113, C.pale);
t('同一个目标，共享必要背景', 120, 499, 1350, 44, C.blue, true);
t('人', 86, 638, 200, 64, C.ink, true);
t('补充信息、判断与确认', 86, 742, 650, 34, C.gray);
t('智能体', 858, 638, 550, 64, C.purple, true);
t('按分工执行，返回结果', 861, 742, 650, 34, C.gray);
// 17 — Personal-first is the product's strategic boundary.
begin(
  '人先是自己，然后才是员工',
  '这一页说明KeeCo与用户的基本关系。账号和个人积累始终围绕本人，企业成员关系扩展可用资源和协作规则，不要求把整个人切换为某种工作身份。产品原则不等于每项治理行为都完成验收。',
  [R.principle, R.teams],
  '产品原则'
);
title('人先是自己，', '然后才是员工');
t('个人积累持续属于个人', 83, 480, 1420, 47, C.blue, true);
t('账号、偏好与个人资源，保持连续', 86, 565, 1400, 36, C.gray);
t('加入团队，扩展可用资源', 83, 670, 1420, 47, C.ink, true);
t('模型、工具与协作权限，按具体资源授权', 86, 755, 1400, 35, C.gray);
// 18 — The business case for governability.
begin(
  '愿意长期交给 AI 的工作，需要看得清、管得住',
  '任务越多，组织越需要知道谁用了什么、花了多少、发生了什么。KeeCo已有资源授权、预算用量、执行回执和受控运行基础。这里只陈述机制，不许诺所有场景零风险或安全认证。',
  [R.budget, R.models, R.session, R.lite]
);
title('长期交给 AI 的工作，', '需要看得清、管得住');
row(467, '边界清楚', '谁能用哪些资料与能力');
row(589, '成本清楚', '预算、用量与实际消耗');
row(711, '过程清楚', '执行记录、结果与异常');
// 19 — Product reach without misrepresenting device-network readiness.
begin(
  '入口可以更多，个人积累保持连续',
  '当前Web与多设备登录已有能力，渠道适配代码覆盖飞书、企业微信、钉钉、微信和Telegram，但各渠道类型与第三方配置有所不同。原生客户端、扫码配对与跨设备执行仍属于后续方向，不能拿浏览器能访问作为完成证明。',
  [R.channels, R.devices, R.multidevice, R.lite]
);
title('入口可以更多，', '个人积累保持连续');
t('当前已有', 84, 475, 660, 32, C.blue, true);
t('Web 与多设备登录', 84, 545, 680, 45, C.ink, true);
t('渠道消息接入与回执', 84, 636, 680, 42, C.ink, true);
t('按各渠道配置及授权使用', 87, 729, 680, 30, C.gray);
t('正在推进与规划', 856, 475, 670, 32, C.purple, true);
t('轻量桌面与移动客户端', 856, 545, 680, 43, C.ink, true);
t('个人设备间的协作执行', 856, 636, 680, 42, C.ink, true);
t('独立客户端与设备互联尚未齐备', 859, 729, 680, 30, C.gray);
// 20 — Commercial logic, no invented commercial metrics.
begin(
  '先让一个人用好，再让更多人受益',
  '商业逻辑从真实使用价值开始。个人通过交付和经验积累获得持续使用的理由；团队复用有效方法并管理共享资源；开放生态让创作者贡献能力。这里是产品增长逻辑，不把订阅、付费市场或分成说成已上线。',
  [R.principle, R.creator, R.market, R.teams, R.community],
  '产品发展逻辑'
);
title('先让一个人用好，', '再让更多人受益');
const biz = [
  ['个人', '完成工作', '留下自己的积累'],
  ['团队', '复用有效方法', '共享资源与标准'],
  ['创作者', '贡献专业能力', '触达更多使用者']
];
biz.forEach(([a, b, c], i) => {
  const x = 84 + i * 505;
  t(a, x, 482, 470, 40, i === 2 ? C.purple : C.blue, true);
  t(b, x, 568, 470, 46, C.ink, true);
  t(c, x, 659, 470, 33, C.gray);
});
t('使用产生反馈，反馈推动改进，好用的能力获得更多复用', 85, 787, 1420, 34, C.ink);
// 21 — Honest breadth, not an implied complete roadmap delivery.
begin(
  '完整的产品版图，正在逐步展开',
  '用这一页收束成熟度。个人工作的主线已有多项实现。当前继续推进社区能力组合和轻量本地运行，并规划跨设备执行和更完整的客户端。具体交付应以验收为准，这里不给未经承诺的上线日期。',
  [R.creator, R.work, R.memory, R.auto, R.community, R.lite, R.multidevice]
);
title('完整的产品版图，', '正在逐步展开');
row(465, '当前能力', '交流、工作台、创建优化、记忆与自动任务', C.blue);
row(589, '持续建设', '社区插件组合、轻量本地运行', C.purple);
row(713, '规划方向', '原生多端、设备配对与跨设备执行', C.gray);
// 22 — Scenario only after platform logic.
begin(
  '以行业研究为例，把流程做成能力',
  '现在才进入行业报告。用户需要持续获取对产品判断有用的变化，创建一个总负责的智能体，再由七个技能覆盖从来源到交付的研究方法。七个是此场景的安排，不是平台约束。',
  [R.case, R.creator],
  '场景示例'
);
title('以行业研究为例，', '把流程做成能力');
t('1 个智能体', 84, 479, 590, 71, C.blue, true);
t('负责“Agent 行业发展报告”', 87, 594, 650, 33, C.gray);
t('先规划，再创建、测试与确认', 87, 709, 690, 33, C.gray);
t('7 个技能，接力完成研究', 853, 469, 675, 41, C.purple, true);
const sk = ['采集来源 · 筛选去重', '论文初读 · 重点精读', '产品研判 · 报告撰写', 'HTML 呈现'];
sk.forEach((a, i) => t(a, 856, 550 + i * 64, 655, 33, C.ink));
// 23 — Running scenario ends with observable user value.
begin(
  '交付报告，再把方法用于下一期',
  '这张图说明使用价值：先看少量值得跟进的判断，需要时展开证据与限制。反馈进入优化，偏好进入记忆，再按确认的计划生成下一期。图片是概念视觉，流程是场景设计，不宣称录屏已完成全部验证。',
  [R.case, R.auto, R.memory, R.optimizer],
  '场景示例'
);
img('hero', 823, 286, 777, 518);
title('交付报告，', '再把方法用于下一期');
t('先看产品判断', 83, 504, 820, 45, C.blue, true);
t('再看原文、证据与限制', 86, 583, 820, 34, C.gray);
t('反馈改方法，记忆留偏好', 84, 681, 830, 34, C.ink);
t('按周继续，持续获得新判断', 84, 748, 830, 34, C.ink);
// 24 — Close the big story, not the scenario.
begin(
  '让 AI 的能力，成为你的长期积累',
  '最后回到整个产品的主张。KeeCo从一个人的目标开始，通过工作交付形成经验，再把经验沉淀为可复用能力，并向团队与开放生态延伸。场景会变，围绕人的这条主线不变。',
  [R.principle, R.creator, R.memory, R.market]
);
t('让 AI 的能力，', 77, 214, 1450, 103, C.ink, true);
t('成为你的长期积累', 77, 359, 1450, 103, C.blue, true);
t('今天完成一件事，明天多一份能力', 84, 583, 1430, 44, C.ink);
steps(['理解你', '为你工作', '与你成长', '连接更多可能'], 731, { size: 39 });
await fs.writeFile(path.join(dir, 'content.json'), JSON.stringify(pages, null, 2));
await fs.writeFile(
  path.join(dir, '演讲提纲与依据.md'),
  '# KeeCo 产品全景商业演讲\n\n保留白底、蓝紫强调、大字和可编辑对象。场景置于产品全景之后。\n\n' +
    pages
      .map(
        (q, i) =>
          `## ${i + 1}. ${q.title}\n\n${q.story}\n\n状态：${q.status || '已有实现所支持的产品能力或价值主张'}\n\n依据：${q.refs.join('；')}\n`
      )
      .join('\n')
);
await (await PresentationFile.exportPptx(p)).save(path.join(dir, 'candidate.pptx'));
for (const [i, a] of p.slides.items.entries()) {
  const b = await p.export({ slide: a, format: 'png', scale: 1.2 });
  await fs.writeFile(
    path.join(dir, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`),
    new Uint8Array(await b.arrayBuffer())
  );
  console.log(`Rendered ${i + 1}/${p.slides.items.length}`);
}
