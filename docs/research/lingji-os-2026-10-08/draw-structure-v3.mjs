import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// A new revision of the editable vector source, not an edit of a raster image.
const root = new URL('./', import.meta.url);
const require = createRequire(
  '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/'
);
const { chromium } = require('playwright');
const W = 3840,
  H = 2400,
  X = 480,
  CW = 520,
  GAP = 24;
const col = (i) => X + i * (CW + GAP);
const span = (n) => n * CW + (n - 1) * GAP;
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const C = {
  ink: '#172E49',
  muted: '#52667B',
  white: '#FFFFFF',
  blue: { fill: '#F3F7FD', stroke: '#A5BFDF', strong: '#3267A6', band: '#E4EEF9' },
  amber: { fill: '#FFFAF0', stroke: '#DCC493', strong: '#986519', band: '#F6ECD5' },
  green: { fill: '#F2F8F5', stroke: '#B2CDBE', strong: '#396D58', band: '#E4EFE9' },
  slate: { fill: '#F5F7F9', stroke: '#BAC5D1', strong: '#5D7186', band: '#E9EDF2' }
};
const p = [];
const text = (x, y, s, size = 32, opts = {}) =>
  p.push(
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${opts.weight ?? 400}" text-anchor="${opts.anchor ?? 'middle'}" fill="${opts.color ?? C.ink}">${esc(s)}</text>`
  );
const rect = (x, y, w, h, fill, stroke = 'none', r = 10, extra = '') =>
  p.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2" ${extra}/>`
  );
const path = (d, color, extra = '') =>
  p.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="3" ${extra}/>`);
function group(id, x, y, w, h, fn, extra = '') {
  p.push(`<g id="${id}" data-box="${x},${y},${w},${h}" ${extra}>`);
  fn();
  p.push('</g>');
}
function card(id, x, y, w, h, title, body, pal, options = {}) {
  const compact = h <= 140;
  const ts = options.ts ?? (compact ? 34 : 40);
  const bs = options.bs ?? (compact ? 28 : 32);
  const ty = y + (compact ? 47 : 56);
  const ys = body.length === 1 ? [y + (compact ? 101 : 121)] : [y + 114, y + 164];
  group(
    id,
    x,
    y,
    w,
    h,
    () => {
      rect(x, y, w, h, pal.fill, pal.stroke);
      text(x + w / 2, ty, title, ts, { weight: 600 });
      body.forEach((s, i) => text(x + w / 2, ys[i], s, bs));
    },
    options.grid !== undefined ? `data-grid="${options.grid}" data-column="${options.column}"` : ''
  );
}
function rail(id, y, h, titles, caption, pal) {
  group(id, 236, y, 220, h, () => {
    rect(236, y, 220, h, pal.band, pal.stroke);
    const total = 47 + (titles.length - 1) * 52 + (caption ? 41 : 0);
    const first = y + (h - total) / 2 + 36;
    titles.forEach((s, i) => text(346, first + i * 52, s, 34, { weight: 600, color: pal.strong }));
    if (caption)
      text(346, first + (titles.length - 1) * 52 + 45, caption, 22, { color: pal.strong });
  });
}
function row(id, y, h, data, pal) {
  data.forEach((d, i) =>
    card(`${id}-${i}`, col(i), y, CW, h, d[0], d[1], pal, { grid: id, column: i })
  );
}

p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="title desc">
<title id="title">灵玑 OS 分层结构与系统承载</title>
<desc id="desc">修订结构图。应用开放扩展；交互接口面向上方应用。Harness 与灵玑 OS 共享区包含四组候选机制。ToC、ToB 为靠近底层的系统承载或发行形态。Skill Hub 与评测在右侧独立区域。底部共享区包含四组传统 OS 能力的 Agent 化适配。</desc>
<defs>
 <pattern id="hatch-up" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#EEF4FC"/><path d="M-5,26 L26,-5 M21,31 L31,21" stroke="#B2C6E1" stroke-width="1.5"/></pattern>
 <pattern id="hatch-down" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#FBF4E6"/><path d="M-5,-5 L31,31" stroke="#D7BF96" stroke-width="1.5"/></pattern>
 <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#59738F"/></marker>
</defs>
<g font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif">`);
rect(0, 0, W, H, C.white, 'none', 0);
text(80, 92, '灵玑 OS｜分层结构与系统承载', 64, { weight: 600, anchor: 'start' });
text(3760, 88, '结构修订 v3 · 概念设计，候选能力待确认', 30, { anchor: 'end', color: C.muted });

rect(80, 160, 3680, 100, C.green.band, C.green.stroke);
text(268, 222, 'Agent Application', 37, { weight: 600 });
[
  ['MiClaw', 0, 1],
  ['CoClaw', 1, 1],
  ['OpenClaw', 2, 1],
  ['自建 Agent / 应用', 3, 2],
  ['……', 5, 1]
].forEach(([s, c, n], i) => {
  group(`application-${i}`, col(c), 178, span(n), 64, () => {
    rect(col(c), 178, span(n), 64, C.white, C.green.stroke, 7);
    text(col(c) + span(n) / 2, 224, s, 36, { weight: 500 });
  });
});

// Three real regions. The patterned strips are their actual intersections.
rect(80, 296, 3680, 484, C.blue.band, 'none', 10);
rect(40, 780, 3760, 1170, '#FFFCF6', 'none', 0);
rect(80, 1950, 3680, 400, C.slate.band, 'none', 10);
rect(80, 570, 3680, 210, 'url(#hatch-up)', 'none', 0);
rect(80, 1950, 3680, 180, 'url(#hatch-down)', 'none', 0);

text(268, 393, 'Agent Harness', 42, { weight: 600 });
text(268, 451, 'Runtime / Context', 32, { color: C.blue.strong });
text(2100, 352, '任务策略与内部运行语义', 40, { weight: 500, color: C.blue.strong });
row(
  'harness',
  383,
  150,
  [
    ['决策推进', ['规划 · 反思 · 停止判断']],
    ['上下文策略', ['组装 · 压缩 · 记忆选择']],
    ['工具策略', ['选择 · 参数 · 结果解释']],
    ['协作编排', ['角色 · 委派 · 结果汇总']],
    ['领域流程', ['模板 · 业务逻辑 · 验收']],
    ['恢复语义', ['会话 · 业务恢复 · 重试判断']]
  ],
  C.blue
);

rail('harness-overlap-label', 586, 178, ['公共机制', '下沉'], '候选内容', C.blue);
row(
  'harness-overlap',
  624,
  124,
  [
    ['运行标识与状态接口', ['运行标识 · 状态记录']],
    ['检查点持久化', ['保存 · 读取']],
    ['取消与恢复接口', ['信号 · 适配钩子']],
    ['工具执行记录', ['调用 · 结果 · 执行事实']]
  ],
  C.blue
);
text(3188, 659, 'Harness 可共享的公共机制', 36, { weight: 500, color: C.blue.strong });
text(3188, 716, '规划、上下文与业务策略仍留在上层', 29, { color: C.muted });

text(135, 1320, '灵玑', 52, { weight: 600, color: C.amber.strong });
text(135, 1410, 'OS', 52, { weight: 600, color: C.amber.strong });

// Upward-facing interface ports; intentionally no detailed protocol interpretation.
rail('interface-label', 830, 180, ['应用接口'], '向上提供给应用', C.blue);
[
  ['Agent-UI', 0],
  ['AtomUI / UI SDK', 3]
].forEach(([name, c], i) => {
  const x = col(c),
    w = span(3),
    cx = x + w / 2;
  text(cx, 864, '面向上方应用', 30, { color: C.blue.strong });
  path(`M${cx},918 L${cx},882`, C.blue.strong, 'marker-end="url(#arrow)"');
  group(`interface-${i}`, x, 918, w, 84, () => {
    rect(x, 918, w, 84, C.blue.fill, C.blue.stroke, 30);
    rect(cx - 8, 918, 16, 12, C.blue.strong, 'none', 2);
    text(cx, 975, name, 44, { weight: 600 });
  });
});

rail('runtime-label', 1060, 190, ['Agent OS', '运行时'], '共享运行能力', C.amber);
row(
  'runtime',
  1060,
  190,
  [
    ['运行承载', ['生命周期 · 并发', '执行上下文']],
    ['状态与事件', ['状态保存 · 事件流', '取消与恢复接口']],
    ['执行与隔离', ['工具执行 · 沙箱', '执行事实记录']],
    ['授权与观测', ['主体 · 空间 · 权限', '日志 · 用量']]
  ],
  C.amber
);

rail('resources-label', 1300, 190, ['资源管理'], '接入与调度', C.amber);
row(
  'resources',
  1300,
  190,
  [
    ['模型与算力', ['模型接入 · 额度', '本地 / 云端资源']],
    ['工具与连接', ['连接器 · 凭证', '可调用能力接入']],
    ['数据与存储', ['文件 · 检索 · 记忆存储', '来源与访问控制']],
    ['设备与调度', ['设备接入 · 资源配额', '队列与并发']]
  ],
  C.amber
);

rail('engine-label', 1540, 130, ['能力转化'], '沿用草图模块', C.amber);
group('capability-engine', X, 1540, span(4), 130, () => {
  rect(X, 1540, span(4), 130, C.amber.fill, C.amber.stroke);
  text(X + span(4) / 2, 1593, '能力转化引擎', 44, { weight: 600 });
  text(X + span(4) / 2, 1643, '内部职责暂不展开', 30, { color: C.muted });
});

// ToC / ToB are delivery forms near the OS, not business scenario catalogs.
rail('distribution-label', 1710, 190, ['系统承载', '发行形态'], '共用上方能力', C.slate);
[
  ['面向 ToC 的系统形态', ['Android', '沿用草图承载示例']],
  ['面向 ToB 的系统形态', ['Linux（统信）', '沿用草图承载示例']]
].forEach((d, i) =>
  card(`distribution-${i}`, col(i * 2), 1710, span(2), 190, d[0], d[1], C.slate, { ts: 42, bs: 34 })
);

// Independent right-hand region. Dotted links indicate relationships, not call order.
rect(col(4), 1060, span(2), 840, C.green.fill, C.green.stroke, 14);
text(3188, 1123, 'Skill Hub 与评测', 44, { weight: 600, color: C.green.strong });
text(3188, 1178, '右侧独立区域 · 按需关联各层', 30, { color: C.muted });
const sx = 2864,
  sw = 760;
card(
  'skill-hub',
  sx,
  1230,
  sw,
  190,
  'Skill Hub',
  ['技能注册 · 版本 · 分发', '具体职责待细化'],
  C.green
);
card(
  'skill-evaluation',
  sx,
  1580,
  sw,
  190,
  'Skill 评测平台',
  ['评测 · 回归 · 结果反馈', '具体职责待细化'],
  C.green
);
path(`M${sx + sw / 2},1436 L${sx + sw / 2},1560`, C.green.strong, 'marker-end="url(#arrow)"');
text(3330, 1508, '评测', 28, { anchor: 'start', color: C.muted });
const busX = 2760;
path(`M${busX},1203 L${busX},1605`, C.green.strong, 'stroke-dasharray="9 8"');
// At the runtime level, the route uses the gutter below its cards to avoid the side heading.
path(`M2632,1230 L${busX},1230`, C.green.strong, 'stroke-dasharray="9 8"');
path(`M2632,1395 L${busX},1395`, C.green.strong, 'stroke-dasharray="9 8"');
path(`M2632,1605 L${busX},1605`, C.green.strong, 'stroke-dasharray="9 8"');
path(`M${busX},1325 L${sx},1325`, C.green.strong, 'stroke-dasharray="9 8"');
[1230, 1395, 1605].forEach((y) =>
  p.push(`<circle cx="${busX}" cy="${y}" r="6" fill="${C.green.strong}"/>`)
);
text(3188, 1850, '虚线连接只表达关联，不规定调用链', 28, { color: C.muted });

rail('os-overlap-label', 1964, 152, ['系统能力', '上浮适配'], '候选内容', C.amber);
row(
  'os-overlap',
  1982,
  124,
  [
    ['进程与隔离', ['→ Agent 执行环境']],
    ['文件与存储', ['→ 工作区']],
    ['设备与 I/O', ['→ 可调用工具']],
    ['系统权限', ['→ 身份与权限映射']]
  ],
  C.amber
);
text(3188, 2024, '传统 OS 能力的 Agent 化适配', 36, { weight: 500, color: C.amber.strong });
text(3188, 2081, '底层基础机制仍由传统 OS 提供', 29, { color: C.muted });

text(268, 2240, '传统 OS', 46, { weight: 600 });
text(268, 2299, '基础能力', 34, { color: C.slate.strong });
row(
  'os',
  2174,
  150,
  [
    ['进程与线程', ['创建 · 生命周期']],
    ['CPU 调度', ['执行 · 时间片']],
    ['内存管理', ['分配 · 保护']],
    ['文件与存储', ['文件系统 · 持久化']],
    ['网络与 IPC', ['连接 · 进程间通信']],
    ['设备与系统保护', ['I/O · 权限 · 隔离']]
  ],
  C.slate
);

p.push(
  '<rect data-region="harness" x="80" y="296" width="3680" height="484" rx="10" fill="none" stroke="#3267A6" stroke-width="4"/>'
);
p.push(
  '<rect data-region="os" x="80" y="1950" width="3680" height="400" rx="10" fill="none" stroke="#5D7186" stroke-width="4"/>'
);
p.push(
  '<rect data-region="lingji" x="40" y="570" width="3760" height="1560" rx="0" fill="none" stroke="#B07B29" stroke-width="4" stroke-dasharray="18 12"/>'
);
text(80, 2385, '虚线边界：灵玑 OS 范围｜斜线区域：上下层交集｜ToC / ToB：系统承载或发行形态', 26, {
  anchor: 'start',
  color: C.muted
});
text(3760, 2385, '2026-10-08 · 概念设计，不代表已实现', 26, { anchor: 'end', color: C.muted });
p.push('</g></svg>');
const svg = p.join('\n');
await fs.writeFile(new URL('lingji-os-structure-v3.svg', root), svg);

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.setContent(
    '<!doctype html><meta charset="utf-8"><style>body{margin:0}svg{display:block}</style>' + svg
  );
  await page.evaluate(() => document.fonts.ready);
  const checks = await page.evaluate(() => {
    const overflows = [];
    for (const g of document.querySelectorAll('[data-box]')) {
      const [x, y, w, h] = g.dataset.box.split(',').map(Number);
      for (const t of g.querySelectorAll('text')) {
        const b = t.getBBox();
        if (b.x < x + 5 || b.x + b.width > x + w - 5 || b.y < y + 3 || b.y + b.height > y + h - 3) {
          overflows.push({
            id: g.id,
            text: t.textContent,
            bounds: [b.x, b.y, b.width, b.height],
            box: [x, y, w, h]
          });
        }
      }
    }
    const texts = [...document.querySelectorAll('svg text')].map((t) => ({
      text: t.textContent,
      b: t.getBBox()
    }));
    const collisions = [];
    for (let i = 0; i < texts.length; i++)
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i].b,
          b = texts[j].b;
        if (
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 3 &&
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 3
        )
          collisions.push([texts[i].text, texts[j].text]);
      }
    const grids = {};
    for (const g of document.querySelectorAll('[data-grid]')) {
      const [x, , w] = g.dataset.box.split(',').map(Number);
      (grids[g.dataset.grid] ??= []).push({ column: Number(g.dataset.column), x, w });
    }
    const aligned = Object.values(grids).every((row) =>
      row.every((c, i) => JSON.stringify(c) === JSON.stringify(grids.harness[i]))
    );
    const bounds = Object.fromEntries(
      [...document.querySelectorAll('[data-region]')].map((r) => [
        r.dataset.region,
        [
          Number(r.getAttribute('y')),
          Number(r.getAttribute('y')) + Number(r.getAttribute('height'))
        ]
      ])
    );
    const inter = (a, b) => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
    return {
      textCount: texts.length,
      overflows,
      collisions,
      aligned,
      grids,
      upperOverlap: inter(bounds.harness, bounds.lingji),
      lowerOverlap: inter(bounds.os, bounds.lingji)
    };
  });
  await fs.writeFile(
    new URL('structure-v3-check.json', root),
    JSON.stringify(checks, null, 2) + '\n'
  );
  if (checks.overflows.length || checks.collisions.length || !checks.aligned)
    throw new Error(JSON.stringify(checks));
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-structure-v3.png', root)),
    fullPage: true
  });
  await page.setViewportSize({ width: 1920, height: 1200 });
  await page.addStyleTag({ content: 'svg{width:1920px;height:1200px}' });
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-structure-v3-preview.png', root)),
    fullPage: true
  });
  console.log(
    JSON.stringify({
      output: fileURLToPath(root),
      textCount: checks.textCount,
      overflows: checks.overflows.length,
      collisions: checks.collisions.length,
      aligned: checks.aligned,
      upperOverlap: checks.upperOverlap,
      lowerOverlap: checks.lowerOverlap
    })
  );
} finally {
  await browser.close();
}
