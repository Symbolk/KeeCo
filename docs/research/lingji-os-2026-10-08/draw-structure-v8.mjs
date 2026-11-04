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
  H = 3078,
  TOP = 136,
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
  slate: { fill: '#F5F7F9', stroke: '#BAC5D1', strong: '#5D7186', band: '#E9EDF2' },
  violet: { fill: '#F7F4FB', stroke: '#C9BEDD', strong: '#69558C', band: '#EEE7F6' },
  rose: { fill: '#FCF3F4', stroke: '#D7B9C0', strong: '#915367', band: '#F5E7EC' }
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

p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 ${TOP} ${W} ${H}" role="img" aria-labelledby="title desc">
<title id="title">灵玑 OS 客户端、系统服务与操作系统连接器</title>
<desc id="desc">灵玑 OS 呈凸字形，顶部是 Web、Desktop、手机、Pad、车载设备、穿戴设备等客户端形态，主体包含共享系统服务和独立的 Skill 评测与 Hub。底部通过 Android、Linux、Windows、macOS、iOS 连接器对接传统操作系统。能力转化由织语、开物等以静态和动态编译将存量业务系统转为可调用 Skill。Harness 保留应用任务策略，通过共享契约接入灵玑 OS。</desc>
<defs>
 <pattern id="hatch-up" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#EEF4FC"/><path d="M-5,26 L26,-5 M21,31 L31,21" stroke="#B2C6E1" stroke-width="1.5"/></pattern>
 <pattern id="hatch-down" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#FBF4E6"/><path d="M-5,-5 L31,31" stroke="#D7BF96" stroke-width="1.5"/></pattern>
 <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#59738F"/></marker>
 <marker id="skill-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#396D58"/></marker>
 <marker id="compile-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#986519"/></marker>
</defs>
<g font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif">`);
rect(0, 0, W, TOP + H, C.white, 'none', 0);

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

// The client crown and the wider service body share one continuous boundary.
const lingjiShape = 'M620,620 H3220 V880 H3800 V2970 H40 V880 H620 Z';
rect(80, 296, 3680, 264, C.blue.band, 'none', 10);
p.push(`<path d="${lingjiShape}" fill="#FFFCF6"/>`);
rect(80, 2790, 3680, 400, C.slate.band, 'none', 10);
rect(80, 880, 3680, 210, 'url(#hatch-up)', 'none', 0);
rect(80, 2790, 3680, 180, 'url(#hatch-down)', 'none', 0);

text(1920, 684, '灵玑 OS 客户端形态', 44, { weight: 600, color: C.amber.strong });
['Web', 'Desktop', '手机', 'Pad', '车载设备', '穿戴设备', '……'].forEach((name, i) => {
  const x = 662 + i * 362;
  group(`client-${i}`, x, 732, 344, 88, () => {
    rect(x, 732, 344, 88, C.white, C.amber.stroke, 10);
    text(x + 172, 790, name, 38, { weight: 500 });
  });
});

text(268, 470, 'Agent Harness', 42, { weight: 600 });
row(
  'harness',
  383,
  150,
  [
    ['决策推进', ['规划 · 反思 · 停止判断']],
    ['上下文策略', ['组装 · 压缩 · 记忆选择']],
    ['工具与技能策略', ['选择 · 参数 · 结果解释']],
    ['协作编排', ['角色 · 委派 · 结果汇总']],
    ['领域流程', ['模板 · 业务逻辑 · 验收']],
    ['恢复语义', ['会话 · 业务恢复 · 重试判断']]
  ],
  C.blue
);

p.push('<g transform="translate(0 310)">');
rail('harness-overlap-label', 586, 178, ['公共机制', '下沉'], '', C.blue);
row(
  'harness-overlap',
  624,
  124,
  [
    ['运行契约', ['Agent · Session · Run']],
    ['检查点协议', ['状态导出 · 恢复钩子']],
    ['中断控制协议', ['取消 · 暂停 · 人工接管']],
    ['调用回执协议', ['调用标识 · 结果 · 副作用']],
    ['授权上下文', ['主体 · 委托 · 资源范围']],
    ['运行遥测接口', ['事件 · 轨迹 · 用量']]
  ],
  C.blue
);
p.push('</g>');

p.push('<g transform="translate(0 280)">');
text(135, 1570, '灵玑', 52, { weight: 600, color: C.amber.strong });
text(135, 1660, 'OS', 52, { weight: 600, color: C.amber.strong });

// Provided interfaces attach to the service boundary, without directional arrows.
rail('interface-label', 830, 180, ['应用接口'], '', C.blue);
rect(X, 1008, span(4), 1212, '#FFFDFA', C.amber.stroke, 10);
rect(X, 1008, span(4), 64, C.amber.band, C.amber.stroke, 10);
text(X + span(4) / 2, 1053, '系统服务 API / SDK', 34, { weight: 600, color: C.amber.strong });
[
  ['Agent-UI', 0],
  ['AtomUI / UI SDK', 2]
].forEach(([name, c], i) => {
  const x = col(c),
    w = span(2),
    cx = x + w / 2;
  group(`interface-${i}`, x, 830, w, 190, () => {
    text(cx, 884, name, 44, { weight: 600, color: C.blue.strong });
    p.push(
      `<circle data-interface="provided" cx="${cx}" cy="934" r="19" fill="white" stroke="${C.blue.strong}" stroke-width="4"/>`
    );
    path(`M${cx},953 L${cx},1008`, C.blue.strong);
    rect(cx - 9, 999, 18, 18, C.white, C.blue.strong, 0);
  });
});

rail('runtime-label', 1110, 190, ['Agent OS', '运行时'], '', C.amber);
row(
  'runtime',
  1110,
  190,
  [
    ['运行与调度', ['实例 · 任务 · 生命周期', '队列 · 并发 · 定时唤醒']],
    ['状态与恢复', ['Run · Step · 检查点', '暂停 · 取消 · 恢复']],
    ['事件与通信', ['事件流 · Agent 消息', '订阅 · 路由 · 投递确认']],
    ['调用与回执', ['调用标识 · 幂等 · 对账', '执行结果 · 外部副作用']]
  ],
  C.amber
);

rail('information-label', 1340, 190, ['信息与资产'], '', C.violet);
row(
  'information',
  1340,
  190,
  [
    ['会话与上下文', ['消息 · 工作状态 · 快照', '预算 · 引用 · 装配接口']],
    ['记忆服务', ['提取 · 检索 · 整合 · 遗忘', '来源 · 版本 · 归属 · 有效性']],
    ['知识与检索', ['资料 · 索引 · 检索', '引用 · 来源权限过滤']],
    ['工作区与产物', ['文件 · 文档 · 代码 · 媒体', '版本 · 血缘 · 交付记录']]
  ],
  C.violet
);

rail('resources-label', 1570, 190, ['资源与环境'], '', C.amber);
row(
  'resources',
  1570,
  190,
  [
    ['模型网关', ['模型接入 · 路由 · 配额', '推理 · Embedding · 用量']],
    ['工具与连接', ['注册 · 发现 · 协议适配', '工具 · Skill · 连接器']],
    ['沙箱与环境', ['进程 · 容器 · 虚拟机', '文件挂载 · 网络出口 · 销毁']],
    ['设备与配额', ['本地 · 云端 · 设备接入', 'CPU / GPU · 内存 · 租约']]
  ],
  C.amber
);

rail('governance-label', 1800, 190, ['安全与治理'], '跨层执行', C.rose);
row(
  'governance',
  1800,
  190,
  [
    ['身份与委托', ['用户 · Agent · 空间', '成员关系 · 委托范围']],
    ['策略与审批', ['资源授权 · 风险门禁', '确认 · 撤权 · 执行前复验']],
    ['凭据与数据保护', ['密钥托管 · 短期凭据', '脱敏 · 来源标记 · 出域控制']],
    ['审计与用量', ['操作审计 · Trace · 回执引用', '成本 · 预算 · 告警']]
  ],
  C.rose
);

rail('engine-label', 2030, 190, ['能力转化', '引擎'], '织语 · 开物', C.amber);
row(
  'engine',
  2030,
  190,
  [
    ['存量业务系统', ['业务能力 · 业务流程', '接口 · 页面 · 操作入口']],
    ['静态编译', ['接口描述 · 代码 · 元数据', '静态分析 · 编译生成']],
    ['动态编译', ['运行态信息 · 交互行为', '动态解析 · 编译生成']],
    ['Skill 封装', ['能力描述 · 调用封装', '参数 · 权限 · 依赖 · 用例']]
  ],
  C.amber
);
// Two compilation routes share the source and package output; neither implies
// that one named product owns one route or that static must precede dynamic.
path(
  'M740,2030 L740,2010 L1828,2010 L1828,2027',
  C.amber.strong,
  'marker-end="url(#compile-arrow)"'
);
path('M1284,2010 L1284,2027', C.amber.strong, 'marker-end="url(#compile-arrow)"');
path(
  'M1284,2220 L1284,2240 L2372,2240 L2372,2223',
  C.amber.strong,
  'marker-end="url(#compile-arrow)"'
);
path('M1828,2220 L1828,2240', C.amber.strong);

// The side region spans the interface, runtime, resource and capability areas.
rect(col(4), 830, span(2), 1390, C.green.fill, C.green.stroke, 14);
text(3188, 914, 'Skill 评测与 Hub', 44, { weight: 600, color: C.green.strong });
const sx = 2864,
  sw = 760;
card(
  'skill-candidate',
  sx,
  1110,
  sw,
  190,
  '候选 Skill',
  ['来源 · 版本 · 依赖 · 权限', '适用条件 · 用例 · 运行环境'],
  C.green
);
card(
  'skill-evaluation',
  sx,
  1570,
  sw,
  190,
  'Skill 评测平台',
  ['功能 · 安全 · 回归 · 成本', '评测报告 · 发布准入'],
  C.green
);
card(
  'skill-hub',
  sx,
  2030,
  sw,
  190,
  'Skill Hub',
  ['已通过版本 · 注册 · 分发', '签名 · 依赖锁定 · 撤回'],
  C.green
);
path(
  `M${sx + sw / 2},1318 L${sx + sw / 2},1550`,
  C.green.strong,
  'data-skill-flow="candidate-evaluation" marker-end="url(#skill-arrow)"'
);
text(3310, 1450, '提交评测', 30, { anchor: 'start', color: C.green.strong });
path(
  `M${sx + sw / 2},1778 L${sx + sw / 2},2010`,
  C.green.strong,
  'data-skill-flow="evaluation-hub" marker-end="url(#skill-arrow)"'
);
text(3310, 1910, '通过后发布', 30, { anchor: 'start', color: C.green.strong });

// Both runtime integrations and conversion can submit versioned candidates.
path(
  `M2632,1205 L${sx - 8},1205`,
  C.green.strong,
  'data-skill-source="runtime" marker-end="url(#skill-arrow)"'
);
text(2748, 1177, '经验沉淀', 28, { color: C.green.strong });
const busX = 2760;
path(
  `M2632,2125 L${busX},2125 L${busX},1260 L${sx - 8},1260`,
  C.green.strong,
  'data-skill-source="conversion" marker-end="url(#skill-arrow)"'
);
p.push('</g>');

// Five platform connectors span the same outer alignment as the service grid.
rect(80, 2580, 3680, 170, C.slate.band, C.slate.stroke, 10);
rail('os-connectors-label', 2600, 130, ['操作系统', '连接器'], '', C.slate);
const connectorWidth = (span(6) - 4 * GAP) / 5;
['Android', 'Linux', 'Windows', 'macOS', 'iOS'].forEach((name, i) => {
  const x = X + i * (connectorWidth + GAP);
  card(`os-connector-${i}`, x, 2603, connectorWidth, 124, name, ['连接器'], C.slate, {
    ts: 38,
    bs: 28
  });
  path(`M${x + connectorWidth / 2},2750 V2790`, C.slate.strong);
});

p.push('<g transform="translate(0 310)">');
rail('os-overlap-label', 2494, 152, ['系统能力', '上浮适配'], '', C.amber);
row(
  'os-overlap',
  2512,
  124,
  [
    ['进程与资源', ['执行实例 · 限额 · 租约']],
    ['文件与存储', ['工作区 · 持久卷']],
    ['网络与 IPC', ['连接 · 消息通道']],
    ['设备与 I/O', ['设备句柄 · 受控操作']],
    ['身份与权限', ['系统身份 · 权限映射']],
    ['隔离与密钥', ['沙箱后端 · 密钥设施']]
  ],
  C.amber
);

text(268, 2770, '传统 OS', 46, { weight: 600 });
text(268, 2829, '基础能力', 34, { color: C.slate.strong });
row(
  'os',
  2704,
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
p.push('</g>');

p.push(
  '<rect data-region="harness" x="80" y="296" width="3680" height="264" rx="10" fill="none" stroke="#3267A6" stroke-width="4"/>'
);
p.push(
  '<rect data-region="os" x="80" y="2790" width="3680" height="400" rx="10" fill="none" stroke="#5D7186" stroke-width="4"/>'
);
p.push(
  `<path data-region="lingji" d="${lingjiShape}" fill="none" stroke="#B07B29" stroke-width="4" stroke-dasharray="18 12"/>`
);
p.push('</g></svg>');
const svg = p.join('\n');
await fs.writeFile(new URL('lingji-os-structure-v8.svg', root), svg);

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
    const texts = [...document.querySelectorAll('svg text')].map((t) => {
      const box = t.getBBox(),
        matrix = t.getCTM();
      const a = new DOMPoint(box.x, box.y).matrixTransform(matrix);
      const z = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(matrix);
      return { text: t.textContent, b: { x: a.x, y: a.y, width: z.x - a.x, height: z.y - a.y } };
    });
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
      [...document.querySelectorAll('[data-region]')].map((r) => {
        const b = r.getBBox();
        return [r.dataset.region, [b.y, b.y + b.height]];
      })
    );
    const inter = (a, b) => {
      const lo = Math.max(a[0], b[0]),
        hi = Math.min(a[1], b[1]);
      return hi > lo ? [lo, hi] : null;
    };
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
    new URL('structure-v8-check.json', root),
    JSON.stringify(checks, null, 2) + '\n'
  );
  if (checks.overflows.length || checks.collisions.length || !checks.aligned)
    throw new Error(JSON.stringify(checks));
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-structure-v8.png', root)),
    fullPage: true
  });
  await page.setViewportSize({ width: 1920, height: H / 2 });
  await page.addStyleTag({ content: `svg{width:1920px;height:${H / 2}px}` });
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-structure-v8-preview.png', root)),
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
