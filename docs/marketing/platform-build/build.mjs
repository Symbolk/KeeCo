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
    ['logo', 'hero', 'tools', 'outputs'].map(async (n) => [
      n,
      await fs.readFile(path.join(assets, n + '.png'))
    ])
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
// 1 — Product category and ambition.
begin(
  'KeeCo，让每个人拥有自己的 AI 工作能力',
  'KeeCo把交流、执行、成果和可复用的方法放在一个产品里。用户可以先完成眼前的工作，再把有效经验留下来，逐步拥有适合自己的AI工作能力。',
  [R.principle, R.creator, R.work]
);
t('让每个人拥有', 78, 223, 1460, 109, C.ink, true);
t('自己的 AI 工作能力', 78, 369, 1460, 109, C.blue, true);
t('KeeCo 个人 AI 工作平台', 84, 652, 1420, 43, C.ink, true);
t('认识你，完成工作，让经验继续发挥价值', 84, 740, 1410, 36, C.gray);
// 2 — Establish the problem before introducing features.
begin(
  '工作是一整件事',
  '一项工作的难点不只在某次生成。人还要准备资料、选择工具、检查结果，并在下一次重新组织这些步骤。KeeCo希望承接这段连续的工作，让用户把更多精力留给目标和判断。',
  [R.work, R.creator, R.auto]
);
t('工作是', 82, 196, 1400, 73, C.ink, true);
t('一整件事', 78, 287, 1420, 133, C.blue, true);
steps(['说清需求', '准备资料', '调用工具', '检查成果'], 534, { size: 43 });
t('下一次，还要重新来一遍？', 84, 740, 1410, 48, C.ink, true);
// 3 — The user-facing promise, before the product map.
begin(
  '完成这次工作，也为下一次留下能力',
  '用户拿到能打开和继续使用的成果，也能保存经过确认的方法与偏好。当前交付和长期积累共同构成KeeCo的价值。画面是成果概念视觉，不是虚构的客户交付记录。',
  [R.work, R.creator, R.memory]
);
img('outputs', 830, 210, 760, 506);
t('完成这次工作', 78, 207, 980, 81, C.ink, true);
t('也为下一次', 78, 322, 970, 81, C.blue, true);
t('留下能力', 78, 430, 970, 81, C.blue, true);
t('报告、文稿、表格与演示', 83, 627, 930, 35, C.ink);
t('可复用的助手、方法与偏好', 83, 706, 980, 35, C.gray);
// 4 — One layered platform, relationships are editable native objects.
begin(
  'KeeCo 产品全景',
  '顶层是用户每天接触的交心、对话、项目与成果。中间是相互连接的能力创建和任务执行，分别把方法做成智能体与技能、把这些能力用于具体工作。记忆与高光保存上下文和经验，模型、插件与工具提供资源。个人和团队的授权边界贯穿使用。',
  [R.principle, R.h2h, R.work, R.creator, R.memory, R.plugins, R.models]
);
title('一个 KeeCo，连接工作的全过程');
box(84, 324, 1432, 105, C.pale);
t('日常入口', 110, 352, 240, 35, C.blue, true);
t('交心     对话     项目     文件与成果', 377, 352, 1090, 37, C.ink, true);
box(84, 454, 697, 173, C.pale);
box(819, 454, 697, 173, C.lav);
t('把经验做成能力', 112, 477, 634, 45, C.blue, true);
t('智能体与 Skill 的创建、测试、优化', 112, 555, 634, 30, C.gray);
t('让能力完成工作', 846, 477, 635, 45, C.purple, true);
t('任务执行、持续协作与定时交付', 846, 555, 635, 30, C.gray);
line(781, 539, 38, C.blue);
box(84, 652, 1432, 81, C.pale);
t('长期积累', 110, 672, 240, 33, C.blue, true);
t('记忆、项目资料与高光', 377, 672, 1070, 33, C.ink);
box(84, 752, 1432, 81, C.lav);
t('能力与边界', 110, 772, 240, 33, C.purple, true);
t('模型     插件与工具     资源授权与用量', 377, 772, 1070, 33, C.ink);
// 5 — The two product engines.
begin(
  '工作与能力相互推动',
  '用户可以直接调用已有助手完成工作，也可以把自己的方法做成新助手。任务中的真实反馈进入优化，经过测试与确认的改进再用于下一次任务。创建与执行形成持续循环，用户始终决定采用什么。',
  [R.creator, R.optimizer, R.session, R.auto]
);
title('这次的工作，', '成为下次的能力');
t('创建与优化', 84, 480, 640, 64, C.purple, true);
t('把目标、方法与标准交给助手', 88, 585, 650, 33, C.gray);
t('运行与交付', 865, 480, 640, 64, C.blue, true);
t('用这套能力，完成真实任务', 869, 585, 650, 33, C.gray);
line(688, 526, 110, C.blue);
line(688, 676, 110, C.purple);
t('确认好的能力用于工作', 84, 714, 720, 36, C.blue, true);
t('真实工作反馈改进能力', 865, 714, 720, 36, C.purple, true);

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
// Scheduled work turns a one-off job into continuity.
begin(
  '值得持续做的事，按计划继续',
  '用户确认任务的时间、来源和要求后，KeeCo按计划发起任务。下一次运行时间、结果和失败状态都可以回看。示例时间不代表某个真实任务已经启用，执行仍受权限、预算和外部条件约束。',
  [R.auto]
);
title('值得持续做的事，按计划继续');
t('09:00', 72, 312, 1090, 232, C.blue, true, 285);
t('到点开始', 85, 641, 450, 45, C.ink, true);
t('完成后查看成果', 585, 641, 510, 45, C.ink, true);
t('异常有记录', 1151, 641, 400, 45, C.ink, true);
t('时间与范围由你确认', 85, 760, 1410, 34, C.gray);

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
// Experience accumulates in distinct, understandable forms.
begin(
  '越了解你，越容易按你的方式工作',
  '记忆保存长期背景，技能保存做事方法，高光保留值得再次找到的决定与依据。这些积累帮助下一次任务少重复解释和摸索，但并非每次对话都会自动变成永久记忆。用户可以管理和更正。',
  [R.memory, R.highlights, R.creator]
);
title('越了解你，', '越容易按你的方式工作');
t('记忆', 84, 471, 370, 56, C.blue, true);
t('你在意什么', 85, 564, 420, 34, C.gray);
t('Skill', 618, 471, 390, 56, C.purple, true);
t('你认可的做法', 620, 564, 440, 34, C.gray);
t('高光', 1165, 471, 370, 56, C.blue, true);
t('值得留下的判断', 1167, 564, 430, 34, C.gray);
line(84, 677, 1434);
t('下一次，带着这些积累继续', 84, 731, 1430, 55, C.ink, true);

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
// Extend the same product, rather than opening another story.
begin(
  '更大的能力，接入同一份工作',
  '检索、文件处理和业务工具通过插件与工具接入扩展任务能力。用户选择并授权适用资源，助手在当前任务中使用。画面为能力组合概念视觉，不表示所有第三方系统均已接通。',
  [R.plugins, R.lite, 'packages/plugins/documentation/websearch/README.md']
);
img('tools', 808, 253, 786, 524);
title('更大的能力，', '接入同一份工作');
t('查资料', 85, 492, 690, 43, C.blue, true);
t('处理文件', 85, 584, 690, 43, C.blue, true);
t('连接工具与服务', 85, 676, 750, 43, C.blue, true);
t('按任务选择，按授权使用', 85, 792, 1400, 33, C.gray);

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
// Value expansion is an explicit product strategy, not fabricated traction.
begin(
  '个人的经验，成为更多人的能力',
  '个人完成工作并积累方法，团队复用有效的助手和标准，创作者将专业方法贡献给更多使用者。KeeCo的产品发展围绕这条扩展路径展开。开放社区组合仍在建设，不把商业分成或付费市场说成已经上线。',
  [R.principle, R.teams, R.market, R.community],
  '产品发展方向'
);
title('个人的经验，', '成为更多人的能力');
t('个人', 84, 640, 400, 57, C.blue, true);
t('做好自己的工作', 87, 742, 430, 32, C.gray);
t('团队', 616, 510, 450, 70, C.blue, true);
t('复用有效的做法', 620, 625, 470, 32, C.gray);
t('生态', 1160, 367, 430, 87, C.purple, true);
t('让专业能力被更多人使用', 1036, 515, 510, 30, C.gray);
line(87, 708, 411);
line(620, 592, 411);
line(1070, 482, 445);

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
begin(
  '从一件你每周都要做的事开始',
  '先选择一项会反复发生、成果标准可以讲清楚的工作。把目标、资料和标准交给KeeCo，完成第一份成果，再决定哪些方法值得保存为助手。今天的投入，成为下一次工作的起点。',
  [R.creator, R.work, R.auto]
);
t('从一件你每周', 78, 221, 1440, 106, C.ink, true);
t('都要做的事开始', 78, 367, 1440, 106, C.blue, true);
t('说清目标，把第一份成果做出来', 85, 617, 1420, 47, C.ink, true);
t('再把有效的做法，变成自己的助手', 85, 716, 1420, 37, C.gray);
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
