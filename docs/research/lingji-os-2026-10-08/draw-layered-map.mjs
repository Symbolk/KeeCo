import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Native vector drawing; no generated raster is modified or embedded.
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
  ink: '#132B46',
  muted: '#4A6078',
  white: '#FFFFFF',
  border: '#BAC6D2',
  blue: { fill: '#F0F6FF', stroke: '#91B7E8', strong: '#3068AF', band: '#DFECFB' },
  amber: { fill: '#FFF9EC', stroke: '#DFC38A', strong: '#9E6412', band: '#F9EAC8' },
  green: { fill: '#EFF8F5', stroke: '#A7CFC0', strong: '#28745D', band: '#DEEEE7' },
  slate: { fill: '#F3F5F8', stroke: '#B0BECD', strong: '#53677F', band: '#E6EBF1' }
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
const line = (x1, y1, x2, y2, stroke, extra = '') =>
  p.push(
    `<path d="M${x1},${y1} L${x2},${y2}" fill="none" stroke="${stroke}" stroke-width="3" ${extra}/>`
  );
function group(id, x, y, w, h, fn, extra = '') {
  p.push(`<g id="${id}" data-box="${x},${y},${w},${h}" ${extra}>`);
  fn();
  p.push('</g>');
}
function card(id, x, y, w, h, title, body, pal, options = {}) {
  const short = h <= 142;
  if (short && body.length > 1) body = [body.join(' · ')];
  const ts = options.ts ?? (h === 110 ? 34 : short ? 38 : 40);
  const bs = options.bs ?? (h === 110 ? 28 : short ? 30 : 32);
  const ty = y + (h === 110 ? 44 : short ? 48 : 52);
  const ys = body.length === 1 ? [y + (h === 110 ? 92 : short ? 103 : 120)] : [y + 111, y + 161];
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
    options.grid ? `data-grid="${options.grid}" data-column="${options.column}"` : ''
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
    card(`${id}-${i + 1}`, col(i), y, CW, h, d[0], d[1], pal, { grid: id, column: i })
  );
}

p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="title desc">
<title id="title">灵玑 OS 分层能力与场景大图</title>
<desc id="desc">概念设计。Harness 策略层与传统 OS 基础层在中间的灵玑 OS 边界各有一条重叠区。中间展开交互接口、个人及企业场景、运行时、资源、能力生态和承载方式。所有卡片沿六列网格对齐。</desc>
<defs>
 <pattern id="hatch-up" width="22" height="22" patternUnits="userSpaceOnUse"><rect width="22" height="22" fill="#EAF2FD"/><path d="M-5,22 L22,-5 M17,27 L27,17" stroke="#8EAFDB" stroke-width="2"/></pattern>
 <pattern id="hatch-down" width="22" height="22" patternUnits="userSpaceOnUse"><rect width="22" height="22" fill="#FAF0DB"/><path d="M-5,-5 L27,27" stroke="#CCAD73" stroke-width="2"/></pattern>
 <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#526780"/></marker>
</defs>
<g font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif">`);
rect(0, 0, W, H, '#FFFFFF', 'none', 0);
text(80, 93, '灵玑 OS｜分层能力与场景大图', 64, { weight: 600, anchor: 'start' });
text(3760, 87, '概念设计 v2 · 候选能力，非实现清单', 30, { anchor: 'end', color: C.muted });

rect(80, 164, 3680, 88, C.green.band, C.green.stroke);
text(268, 219, 'Agent Application', 37, { weight: 600 });
[
  ['MiClaw', 0, 1],
  ['CoClaw', 1, 1],
  ['OpenClaw', 2, 1],
  ['自建 Agent / 应用', 3, 3]
].forEach(([s, c, n], i) => {
  group(`application-${i}`, col(c), 177, span(n), 62, () => {
    rect(col(c), 177, span(n), 62, C.white, C.green.stroke, 7);
    text(col(c) + span(n) / 2, 221, s, 36, { weight: 500 });
  });
});

// Backgrounds and hatch bands precede outlines, keeping the exact intersections visible.
rect(80, 280, 3680, 284, C.blue.band, 'none', 10);
rect(40, 564, 3760, 1450, '#FFFCF4', 'none', 0);
rect(80, 2014, 3680, 318, C.slate.band, 'none', 10);
rect(80, 512, 3680, 52, 'url(#hatch-up)', 'none', 0);
rect(80, 2014, 3680, 62, 'url(#hatch-down)', 'none', 0);

text(267, 351, 'Agent Harness', 44, { weight: 600 });
text(267, 405, 'Runtime / Context', 32, { color: C.blue.strong });
text(267, 451, '任务策略与内部语义', 30, { color: C.blue.strong });
text(2100, 329, 'Agent Harness / Runtime / Context', 42, { weight: 600 });
row(
  'harness',
  354,
  134,
  [
    ['决策推进', ['规划 · 反思', '停止判断']],
    ['上下文策略', ['组装 · 压缩', '记忆选择']],
    ['工具策略', ['选择 · 参数', '结果解释']],
    ['协作编排', ['角色 · 委派', '结果汇总']],
    ['领域流程', ['任务模板 · 业务逻辑', '结果验收']],
    ['恢复语义', ['会话 · 业务恢复', '重试判断']]
  ],
  C.blue
);

text(135, 1260, '灵玑', 52, { weight: 600, color: C.amber.strong });
text(135, 1350, 'OS', 52, { weight: 600, color: C.amber.strong });

rail('interface-label', 600, 142, ['交互接口'], '连接客户端与运行时', C.blue);
[
  ['Agent-UI｜交互契约', '用户输入与事件 · 状态同步 · 中断确认'],
  ['AtomUI｜呈现与回传', '组件与表单 · 成果预览 · 操作回传']
].forEach(([a, b], i) => {
  const x = col(i * 3),
    w = span(3);
  group(`interface-${i}`, x, 600, w, 142, () => {
    rect(x, 600, w, 142, C.blue.fill, C.blue.stroke, 30);
    // Ports indicate an interface surface; no misleading service dependency arrow.
    [x + 14, x + w - 28].forEach((px) => rect(px, 648, 14, 46, C.blue.strong, 'none', 3));
    text(x + w / 2, 655, a, 46, { weight: 600 });
    text(x + w / 2, 707, b, 34);
  });
});

rail('scenario-label', 778, 382, ['使用场景'], '共用运行时与资源', C.green);
[
  ['ToC｜个人独立使用', 0],
  ['ToB｜成员关系扩展', 3]
].forEach(([s, c]) => {
  group(`scenario-heading-${c}`, col(c), 778, span(3), 62, () => {
    rect(col(c), 778, span(3), 62, C.green.band, C.green.stroke);
    text(col(c) + span(3) / 2, 822, s, 36, { weight: 600, color: C.green.strong });
  });
});
row(
  'scenes-top',
  852,
  110,
  [
    ['个人助理', ['日程 · 提醒 · 消息']],
    ['知识学习', ['检索 · 笔记 · 个人记忆']],
    ['内容创作', ['文档 · 演示 · 图像']],
    ['知识协作', ['知识库 · 会议 · 项目']],
    ['业务运营', ['客服 · 销售 · 营销']],
    ['办公流程', ['财务 · 人事 · 审批']]
  ],
  C.green
);
row(
  'scenes-bottom',
  974,
  110,
  [
    ['研究决策', ['调研 · 对比 · 总结']],
    ['编程自动化', ['代码 · 浏览器 · 重复任务']],
    ['跨端生活', ['手机 · 桌面 · 家庭设备']],
    ['研发运维', ['开发 · 测试 · 运维']],
    ['行业任务', ['报表 · 巡检 · 生产作业']],
    ['组织治理', ['成员 · 授权 · 审计 · 预算']]
  ],
  C.green
);
group('ownership-principle', X, 1100, span(6), 60, () => {
  rect(X, 1100, span(6), 60, C.green.band, C.green.stroke);
  text(
    X + span(6) / 2,
    1141,
    '个人独立可用｜企业通过成员关系扩展资源｜策略随任务、数据与资源归属',
    32,
    { weight: 500, color: C.green.strong }
  );
});

rail('runtime-label', 1196, 184, ['Agent OS', '运行时'], '共享运行机制', C.amber);
row(
  'runtime',
  1196,
  184,
  [
    ['Run 生命周期', ['启动 · 状态', '取消与终止']],
    ['状态与恢复', ['检查点存储', '恢复信号']],
    ['事件与通信', ['事件流 · 投递', '订阅与重连']],
    ['执行与隔离', ['工具执行 · 沙箱', '副作用记录']],
    ['身份与授权', ['主体 · 空间', '策略校验']],
    ['观测与计量', ['日志 · 追踪', '费用账本']]
  ],
  C.amber
);

rail('resources-label', 1416, 184, ['资源接入', '与调度'], '统一接入与资源管理', C.amber);
row(
  'resources',
  1416,
  184,
  [
    ['模型网关', ['协议适配 · 渠道', '额度与计量']],
    ['工具连接', ['连接器 · 凭证', '健康检查']],
    ['数据与知识', ['文件 · 检索', '索引与访问控制']],
    ['记忆存储', ['持久化 · 版本', '来源记录']],
    ['设备与算力', ['本地 · 边缘 · 云', '容量与可用性']],
    ['任务资源调度', ['队列 · 并发', '优先级与限额']]
  ],
  C.amber
);

rail('skills-label', 1636, 184, ['能力生态'], '封装、分发与评测', C.green);
[
  ['能力转化引擎（建议）', ['API、工具、流程 → Skill', '描述 · 封装 · 校验']],
  ['Skill Hub', ['注册 · 版本 · 分发', '回滚与依赖声明']],
  ['Skill 评测平台', ['功能 · 权限 · 成本', '回归评测']]
].forEach((d, i) => card(`skill-${i}`, col(i * 2), 1636, span(2), 184, d[0], d[1], C.green));
line(1547, 1728, 1564, 1728, C.slate.strong, 'marker-end="url(#arrow)"');
line(2635, 1710, 2652, 1710, C.slate.strong, 'marker-end="url(#arrow)"');
line(2652, 1750, 2635, 1750, C.slate.strong, 'marker-end="url(#arrow)"');

rail('delivery-label', 1856, 122, ['交付与承载'], '独立于使用场景', C.slate);
[
  ['客户端', ['Web · 桌面 · 移动端']],
  ['系统适配', ['Android · Linux（含统信）']],
  ['部署形态', ['本地 · 边缘 · 云 · 私有与混合']]
].forEach((d, i) => card(`delivery-${i}`, col(i * 2), 1856, span(2), 122, d[0], d[1], C.slate));

text(267, 2165, '传统 OS', 46, { weight: 600 });
text(267, 2221, '基础能力', 36, { color: C.slate.strong });
text(2100, 2132, '传统 OS 基础能力', 44, { weight: 600 });
row(
  'os',
  2160,
  136,
  [
    ['进程与线程', ['创建', '生命周期']],
    ['CPU 调度', ['执行', '时间片']],
    ['内存管理', ['分配', '保护']],
    ['文件与存储', ['文件系统', '持久化']],
    ['网络与 IPC', ['连接', '进程间通信']],
    ['设备与系统保护', ['I/O · 权限', '隔离与资源限制']]
  ],
  C.slate
);

// Three independently visible boundaries, with two mathematically nonempty intersections.
p.push(
  '<rect id="harness-boundary" data-region="harness" x="80" y="280" width="3680" height="284" rx="10" fill="none" stroke="#3068AF" stroke-width="4"/>'
);
p.push(
  '<rect id="os-boundary" data-region="os" x="80" y="2014" width="3680" height="318" rx="10" fill="none" stroke="#53677F" stroke-width="4"/>'
);
p.push(
  '<rect id="lingji-boundary" data-region="lingji" x="40" y="512" width="3760" height="1564" rx="0" fill="none" stroke="#B67A22" stroke-width="4" stroke-dasharray="18 12"/>'
);
group('upper-overlap-label', 1500, 514, 1120, 48, () => {
  rect(1500, 514, 1120, 48, C.white, C.blue.stroke, 7);
  text(2060, 547, 'Harness 可下沉的公共机制', 28, { weight: 500 });
});
group('lower-overlap-label', 1440, 2021, 1240, 48, () => {
  rect(1440, 2021, 1240, 48, C.white, C.amber.stroke, 7);
  text(2060, 2054, '传统 OS 能力的 Agent 化适配', 28, { weight: 500 });
});
text(80, 2378, '策略留在 Harness，公共机制按需共享；场景与部署分开表达。', 28, {
  anchor: 'start',
  color: C.muted
});
text(3760, 2378, '2026-10-08 · 概念架构，不代表已实现', 28, { anchor: 'end', color: C.muted });
p.push('</g></svg>');
const svg = p.join('\n');
await fs.writeFile(new URL('lingji-os-layered-map-v2.svg', root), svg);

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
        ) {
          collisions.push([texts[i].text, texts[j].text]);
        }
      }
    const grids = {};
    for (const el of document.querySelectorAll('[data-grid]')) {
      const [x, , w] = el.dataset.box.split(',').map(Number);
      (grids[el.dataset.grid] ??= []).push({ column: Number(el.dataset.column), x, w });
    }
    const gridAligned = Object.values(grids).every(
      (row) => JSON.stringify(row) === JSON.stringify(grids.harness)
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
    const intersection = (a, b) => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
    return {
      textCount: texts.length,
      overflows,
      collisions,
      gridAligned,
      grids,
      upperOverlap: intersection(bounds.harness, bounds.lingji),
      lowerOverlap: intersection(bounds.os, bounds.lingji)
    };
  });
  await fs.writeFile(new URL('layout-check.json', root), JSON.stringify(checks, null, 2) + '\n');
  if (checks.overflows.length || checks.collisions.length || !checks.gridAligned)
    throw new Error(JSON.stringify(checks));
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-layered-map-v2.png', root)),
    fullPage: true
  });
  await page.setViewportSize({ width: 1920, height: 1200 });
  await page.addStyleTag({ content: 'svg{width:1920px;height:1200px}' });
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-layered-map-v2-preview.png', root)),
    fullPage: true
  });
  console.log(
    JSON.stringify({
      output: fileURLToPath(root),
      textCount: checks.textCount,
      overflows: checks.overflows.length,
      collisions: checks.collisions.length,
      gridAligned: checks.gridAligned,
      upperOverlap: checks.upperOverlap,
      lowerOverlap: checks.lowerOverlap
    })
  );
} finally {
  await browser.close();
}
