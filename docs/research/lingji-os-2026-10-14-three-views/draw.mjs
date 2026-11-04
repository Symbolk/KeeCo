import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(
  '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/'
);
const { chromium } = require('playwright');
const root = new URL('./', import.meta.url);
const W = 1920,
  H = 1200;
const C = {
  ink: '#183149',
  muted: '#597084',
  line: '#CDD9E3',
  blue: '#326CBA',
  blueBg: '#EDF4FD',
  teal: '#137E78',
  tealBg: '#EAF6F3',
  amber: '#A36B26',
  amberBg: '#FCF4E7',
  violet: '#7551A3',
  violetBg: '#F4EFFA',
  bg: '#F7F9FC',
  white: '#FFFFFF'
};
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
let p = [];
function rect(x, y, w, h, fill = C.white, stroke = C.line, r = 16, extra = '') {
  p.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" ${extra}/>`
  );
}
function text(x, y, s, size = 24, color = C.ink, weight = 400, anchor = 'start') {
  p.push(
    `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${esc(s)}</text>`
  );
}
function lines(x, y, ss, size = 22, color = C.muted, gap = 32, anchor = 'start') {
  ss.forEach((s, i) => text(x, y + i * gap, s, size, color, 400, anchor));
}
function path(d, color = C.blue, arrow = true, both = false, dashed = false) {
  p.push(
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" ${dashed ? 'stroke-dasharray="7 6"' : ''} ${arrow ? `marker-end="url(#${color.slice(1)})"` : ''} ${both ? `marker-start="url(#${color.slice(1)})"` : ''}/>`
  );
}
function card(x, y, w, h, title, body = [], accent = C.blue, fill = C.white, opts = {}) {
  p.push(`<g data-card="${esc(title)}" data-bounds="${x},${y},${w},${h}">`);
  rect(x, y, w, h, fill, opts.stroke ?? C.line, 12);
  const cx = opts.center ? x + w / 2 : x + 24,
    anchor = opts.center ? 'middle' : 'start';
  text(cx, y + (opts.titleY ?? 39), title, opts.size ?? 26, accent, 600, anchor);
  lines(cx, y + (opts.bodyY ?? 75), body, opts.bodySize ?? 21, C.muted, opts.gap ?? 30, anchor);
  p.push('</g>');
}
function panel(x, y, w, h, title, subtitle, color, fill) {
  rect(x, y, w, h, fill, color, 18);
  text(x + 26, y + 42, title, 29, color, 600);
  if (subtitle) text(x + 26, y + 77, subtitle, 20, C.muted);
}
function label(x, y, s, color = C.muted, size = 20) {
  text(x, y, s, size, color, 500, 'middle');
}
function base(n, title, subtitle) {
  p = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="title desc"><title id="title">${esc(title)}</title><desc id="desc">${esc(subtitle)}。灵玑 OS 目标架构，按职责表达，不代表全部能力已实现。</desc><defs>`
  ];
  for (const color of [C.blue, C.teal, C.amber, C.violet, C.muted])
    p.push(
      `<marker id="${color.slice(1)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9" fill="none" stroke="${color}" stroke-width="1.6"/></marker>`
    );
  p.push('</defs><g font-family="PingFang SC, Microsoft YaHei, Noto Sans CJK SC, sans-serif">');
  rect(0, 0, W, H, C.bg, 'none', 0);
  text(64, 50, 'LINGJI OS  /  ARCHITECTURE', 18, C.blue, 600);
  text(64, 113, title, 46, C.ink, 600);
  text(64, 158, subtitle, 24, C.muted);
  text(1856, 111, n, 70, '#D8E3EF', 500, 'end');
  path('M64 1138 H1856', C.muted, false);
  text(64, 1174, '灵玑 OS · 目标架构 / 职责视图', 18, C.muted);
  text(1856, 1174, `2026.10.14  ·  ${n} / 03`, 18, C.muted, 400, 'end');
}
async function save(name) {
  p.push('</g></svg>');
  await fs.writeFile(new URL(`${name}.svg`, root), p.join('\n'));
}

// 01 — Deployment and user continuity.
base(
  '01',
  '多端应用与端云协同架构',
  '以个人为中心，在不同入口使用同一套能力，按资源和任务选择存储与执行位置。'
);
rect(64, 198, 1792, 90, C.ink, C.ink, 16);
text(94, 252, '一个人 · 一个统一账号', 30, C.white, 600);
text(
  650,
  252,
  '个人资源保持独立；企业成员关系扩展资源与授权，策略跟随具体资源和操作',
  24,
  '#DCE8F2'
);
text(64, 333, '多端入口', 24, C.ink, 600);
const devices = [
  ['桌面端', '持续工作 · 文件与本机工具'],
  ['移动端 / 平板', '随身交互 · 本地能力逐步增强'],
  ['Web', '经授权 API 或受控宿主桥接'],
  ['穿戴设备', '感知 · 通知 · 轻量交互'],
  ['IoT / 其他设备', '采集 · 控制 · 专用场景']
];
devices.forEach((d, i) =>
  card(64 + i * 363, 354, 340, 108, d[0], [d[1]], C.blue, C.white, { center: true, bodySize: 19 })
);
devices.forEach((_, i) => path(`M${234 + i * 363} 462 V486`, C.blue, false));
path('M234 486 H1686', C.blue, false);
path('M960 486 V510', C.blue);
rect(64, 510, 1792, 62, C.blueBg, C.blue, 12);
label(960, 550, '统一应用契约  ·  会话与交互  /  资源访问  /  任务状态  /  结果与审批', C.blue, 25);
path('M390 572 V626', C.blue);
path('M1488 572 V626', C.blue);
panel(64, 626, 652, 350, '本地宿主', '桌面 / 移动等受信宿主，按实际能力装配', C.teal, C.tealBg);
card(88, 725, 292, 92, '本地数据', ['会话 · 文件 · 记忆'], C.teal, C.white, {
  size: 24,
  bodySize: 20,
  bodyY: 70
});
card(400, 725, 292, 92, '本地执行', ['Agent · 模型访问 · 工具'], C.teal, C.white, {
  size: 24,
  bodySize: 20,
  bodyY: 70
});
rect(88, 840, 604, 55, C.white, '#B4D9D0', 10);
label(390, 876, 'SQLite / 本地文件 / 系统密钥库', C.teal, 22);
text(90, 944, '单机即可开始；模型是否联网取决于实际调用路径', 21, C.muted);
panel(1204, 626, 652, 350, '服务端节点', '部署于个人服务器、公有云或企业环境', C.blue, C.blueBg);
[
  ['连接服务', '发现 · 会合 · 中继'],
  ['数据服务', '同步 · 保存 · 备份'],
  ['执行服务', '受托任务 · 持续执行']
].forEach((d, i) =>
  card(1228 + i * 202, 725, 188, 92, d[0], [d[1]], C.blue, C.white, {
    center: true,
    size: 23,
    bodySize: 17,
    bodyY: 70
  })
);
rect(1228, 840, 604, 55, C.white, '#BACEE9', 10);
label(1530, 876, 'PostgreSQL / 对象存储 / 受控密钥管理', C.blue, 21);
text(1230, 944, '三类职责可共部署；数据、执行与费用分别授权', 21, C.muted);
rect(768, 674, 384, 254, C.white, C.line, 16);
label(960, 719, '授权端云协同', C.ink, 27);
lines(
  960,
  762,
  ['会话接续 · 选择性资源同步', '有限任务委托 · 状态与结果回传', '明确来源、写入权威与执行负责人'],
  20,
  C.muted,
  39,
  'middle'
);
path('M716 802 H768', C.teal, true, true);
path('M1152 802 H1204', C.blue, true, true);
label(960, 964, '同类节点之间也可按授权互联', C.muted, 19);
[
  ['入口 ≠ 执行位置', '从任意获准入口查看与继续任务'],
  ['同步 ≠ 移交权威', '资源由明确的负责方确认修改'],
  ['连接 ≠ 获得权限', '访问、同步与任务执行分别授权']
].forEach((d, i) =>
  card(64 + i * 605, 1014, 582, 91, d[0], [d[1]], C.ink, C.white, {
    size: 23,
    bodySize: 20,
    bodyY: 69
  })
);
await save('01-application');

// 02 — Business capability and governance.
base(
  '02',
  '智能应用能力与治理架构',
  '围绕用户意图组织任务、上下文和资源，将一次执行沉淀为成果与可复用能力。'
);
panel(64, 198, 1792, 162, '贯穿全程的业务治理', '', C.violet, C.violetBg);
[
  ['身份与主体', '人 · 设备 · 服务 · Agent'],
  ['权限与委托', '资源范围 · 操作 · 有效期'],
  ['执行与数据边界', '沙箱 · 凭据 · 外发 · 预算'],
  ['生命周期', '评测 · 版本 · 发布 · 撤销'],
  ['生态与分发', '发现 · 安装 · 组合 · 复用']
].forEach((d, i) =>
  card(88 + i * 350, 259, 328, 79, d[0], [d[1]], C.violet, C.white, {
    size: 22,
    bodySize: 18,
    titleY: 29,
    bodyY: 58
  })
);
text(64, 412, '任务与流程协同  /  Flow', 25, C.ink, 600);
const steps = [
  ['01', '用户意图', '目标 · 范围 · 验收'],
  ['02', '任务组织', '规划 · 分工 · 流程'],
  ['03', '上下文准备', '资料 · 记忆 · 能力'],
  ['04', '执行与交互', '调用 · 协作 · 人工确认'],
  ['05', '成果交付', '结果 · 文件 · 应用'],
  ['06', '沉淀与演进', '经验 · 组件 · 改进']
];
steps.forEach((d, i) => {
  const x = 64 + i * 303;
  rect(x, 442, 277, 137, C.white, C.line, 14);
  text(x + 21, 474, d[0], 18, C.blue, 600);
  text(x + 21, 514, d[1], 27, C.ink, 600);
  text(x + 21, 552, d[2], 20, C.muted);
  if (i < 5) path(`M${x + 277} 510 H${x + 303}`, C.blue);
});
path('M1717 579 V606 H202 V579', C.teal, true, false, true);
rect(694, 591, 530, 31, C.bg, 'none', 0);
label(960, 613, '运行反馈持续改进任务与可复用能力', C.teal, 20);
rect(64, 650, 1792, 98, C.tealBg, C.teal, 14);
text(90, 691, '上下文与记忆协同', 27, C.teal, 600);
text(90, 725, 'Context & Memory', 19, C.teal);
text(495, 691, '选择必要信息 → 维护过程状态 → 管理产物与来源 → 提炼和复用经验', 26, C.ink, 500);
text(495, 725, '个人记忆按授权使用；企业资源及其衍生结果保留来源约束', 21, C.muted);
path('M960 748 V797', C.teal, true, true);
label(1178, 780, '按需调用 · 返回状态与结果', C.teal, 19);
text(64, 806, '统一组织的七类资源与能力', 25, C.ink, 600);
const resources = [
  ['系统与设备', ['计算 · 文件 · 网络', '设备操作 · 系统权限']],
  ['应用', ['用户入口 · 业务交互', '应用调用与操作']],
  ['服务', ['本地 / 远程接口', '存量业务系统']],
  ['智能体与工作流', ['目标 · 角色 · 步骤', '协作 · 行为策略']],
  ['插件 / 技能 / 工具', ['扩展 · 配置 · 组合', '能力封装与复用']],
  ['数据 / 知识 / 记忆', ['事实 · 资料 · 经验', '来源 · 归属 · 生命周期']],
  ['模型', ['推理 · 多模态', '访问 · 路由 · 费用']]
];
resources.forEach((d, i) =>
  card(64 + i * 258, 838, 244, 149, d[0], d[1], C.blue, C.white, {
    size: 21,
    bodySize: 18,
    bodyY: 83,
    gap: 31
  })
);
rect(64, 1024, 1792, 81, C.ink, C.ink, 14);
text(90, 1073, '运行质量', 27, C.white, 600);
text(340, 1073, '可靠：状态与恢复', 23, '#DCE8F2');
text(825, 1073, '可观测：轨迹、结果与成本', 23, '#DCE8F2');
text(1410, 1073, '可运维：诊断、升级与处置', 23, '#DCE8F2');
await save('02-business');

// 03 — Logical runtime responsibility; not a process topology.
base(
  '03',
  '灵玑 OS 开发与执行技术架构',
  'Harness 组织行为，执行运行时承载真实任务，开发运行时生产并迭代可用能力。'
);
rect(64, 198, 1792, 76, C.ink, C.ink, 14);
text(90, 245, '应用与客户端', 27, C.white, 600);
text(
  480,
  245,
  'AtomUI / Agent-UI   ·   会话与交互接口   ·   资源服务接口   ·   管理接口',
  25,
  '#DCE8F2'
);
path('M950 274 V330', C.blue);
label(1103, 310, '统一应用契约', C.blue, 19);
panel(64, 330, 426, 285, '开发运行时', 'Agent Development Runtime', C.amber, C.amberBg);
lines(
  90,
  449,
  [
    '需求分析 → 设计 → 生成与能力转化',
    '构建 → 调试 → 验证 → 迭代',
    '基于 Harness 开发 Agent 与组件'
  ],
  21,
  C.ink,
  39
);
text(90, 581, '产物：Agent / Skill / Plugin / Workflow / UI', 18, C.amber);
panel(550, 330, 800, 285, '灵玑 OS Harness', '智能体行为框架与扩展契约', C.blue, C.blueBg);
const hs = [
  ['意图与规划', 'Intent / Planner'],
  ['执行编排与评价', 'Orchestrator / Evaluator'],
  ['上下文与记忆策略', 'Context / Memory'],
  ['协作与恢复策略', '协作 · 中断 · 业务恢复']
];
hs.forEach((d, i) =>
  card(574 + (i % 2) * 384, 431 + Math.floor(i / 2) * 82, 368, 70, d[0], [d[1]], C.blue, C.white, {
    size: 22,
    bodySize: 17,
    titleY: 31,
    bodyY: 58
  })
);
path('M490 490 H550', C.amber);
panel(1410, 330, 446, 285, '产物评测与灵玑 Hub', '执行运行时的平台服务', C.teal, C.tealBg);
lines(
  1436,
  449,
  [
    '候选 → 类型评测 → 注册与发布',
    '版本 · 依赖 · 发现 · 分发',
    'Agent / Skill / Plugin / Workflow / GenUI'
  ],
  20,
  C.ink,
  39
);
text(1436, 581, '工作区交付物可直接交付用户', 20, C.teal);
path('M1410 490 H1350', C.teal);
label(1380, 469, '装载', C.teal, 17);
path('M277 615 V690', C.amber, true, true);
label(402, 658, '研发 / 调试与回执', C.amber, 18);
path('M950 615 V690', C.blue, true, true);
label(1100, 658, '任务 / 事件与状态', C.blue, 18);
path('M1633 615 V690', C.teal, true, true);
label(1747, 658, '评测 / 组件供给', C.teal, 18);
panel(64, 690, 1792, 250, '执行运行时 · 统一任务与资源服务', '', C.blue, C.blueBg);
text(1828, 733, 'Agent Execution Runtime', 20, C.blue, 500, 'end');
const rt = [
  ['运行与控制', 'Agent 实例 · Session / Run · 调度 · 事件 · 检查点'],
  ['模型与能力', '模型网关 · 工具与技能调用 · 协议接入'],
  ['数据与资产', '会话 · 记忆治理 · 资源检索 · 工作区与产物'],
  ['身份与安全', '统一账号 · 授权与委托 · 凭据 · 沙箱'],
  ['组件装配与生命周期', 'Cordis / Bundle / Profile / Loader · 版本绑定'],
  ['运行保障', '持久回执 · 预算与成本 · 审计 · 可观测性']
];
rt.forEach((d, i) =>
  card(88 + (i % 3) * 582, 754 + Math.floor(i / 3) * 83, 558, 71, d[0], [d[1]], C.blue, C.white, {
    size: 22,
    bodySize: 18,
    titleY: 31,
    bodyY: 58
  })
);
path('M960 940 V984', C.blue);
rect(64, 984, 1792, 117, C.white, C.line, 14);
text(90, 1023, '协议与宿主适配', 26, C.ink, 600);
text(90, 1064, '按宿主能力装配与验收', 19, C.muted);
text(438, 1023, '外部能力接入', 23, C.violet, 600);
text(438, 1064, 'MCP / HTTP / CLI / A2A', 21, C.muted);
text(936, 1023, '系统与执行适配', 23, C.violet, 600);
text(936, 1064, '文件 · 设备 · 进程 · 凭据 · 移动生命周期', 20, C.muted);
text(1481, 1023, '数据与存储适配', 23, C.violet, 600);
text(1481, 1064, 'SQLite / 文件 · PG / 对象存储', 20, C.muted);
await save('03-technical');

const names = ['01-application', '02-business', '03-technical'];
const titles = ['多端应用与端云协同架构', '智能应用能力与治理架构', '灵玑 OS 开发与执行技术架构'];
await fs.writeFile(
  new URL('index.html', root),
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>灵玑 OS · 三个架构视图</title><style>body{margin:0;background:#edf1f6;color:#183149;font-family:system-ui,"PingFang SC",sans-serif}header,main{max-width:1440px;margin:32px auto;padding:0 24px}h1{font-size:30px}p{color:#597084}nav{display:flex;gap:20px}a{color:#326cba;text-decoration:none}figure{margin:32px 0;background:white;border-radius:16px;overflow:hidden;box-shadow:0 6px 32px #1831490b}img{width:100%;display:block}figcaption{padding:16px 24px;display:flex;justify-content:space-between}span a{margin-left:24px}</style><header><h1>灵玑 OS · 三个架构视图</h1><p>应用架构 / 业务架构 / 技术架构 · 2026.10.14 · 目标设计，待分阶段实现与验收</p><nav>${titles.map((t, i) => `<a href="#view${i + 1}">${i + 1}. ${t}</a>`).join('')}</nav></header><main>${names.map((n, i) => `<figure id="view${i + 1}"><img src="${n}.svg" alt="${titles[i]}"><figcaption><b>${titles[i]}</b><span><a href="${n}.png" download>下载 PNG</a><a href="${n}.svg" download>下载可编辑 SVG</a></span></figcaption></figure>`).join('')}</main></html>`
);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const checks = [];
for (const name of names) {
  await page.goto(new URL(`${name}.svg`, root).href);
  await page.evaluate(() => document.fonts.ready);
  const check = await page.evaluate(() => {
    const overflow = [];
    for (const el of document.querySelectorAll('text')) {
      const b = el.getBBox();
      if (b.x < 0 || b.y < 0 || b.x + b.width > 1920 || b.y + b.height > 1200)
        overflow.push({ text: el.textContent, issue: 'canvas' });
      const card = el.closest('[data-card]');
      if (card) {
        const [x, y, w, h] = card.dataset.bounds.split(',').map(Number);
        if (b.x < x + 8 || b.y < y + 6 || b.x + b.width > x + w - 8 || b.y + b.height > y + h - 6)
          overflow.push({ text: el.textContent, card: card.dataset.card, issue: 'card' });
      }
    }
    const texts = [...document.querySelectorAll('text')];
    const collisions = [];
    for (let i = 0; i < texts.length; i++)
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i].getBBox(),
          b = texts[j].getBBox();
        if (
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 2 &&
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 2
        )
          collisions.push([texts[i].textContent, texts[j].textContent]);
      }
    return { overflow, collisions, textCount: texts.length };
  });
  checks.push({ name, ...check });
  await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, root)) });
  await page.setViewportSize({ width: 960, height: 600 });
  await page.evaluate(() => {
    document.documentElement.style.width = '960px';
    document.documentElement.style.height = '600px';
  });
  await page.screenshot({
    path: fileURLToPath(new URL(`${name}-preview.png`, root)),
    scale: 'css'
  });
  await page.setViewportSize({ width: W, height: H });
}
await browser.close();
await fs.writeFile(new URL('validation.json', root), JSON.stringify(checks, null, 2));
console.log(JSON.stringify(checks, null, 2));
if (checks.some((c) => c.overflow.length || c.collisions.length)) process.exitCode = 1;
