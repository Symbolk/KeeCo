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
  H = 2600,
  TOP = 0,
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
  const ts = options.ts ?? 40;
  group(
    id,
    x,
    y,
    w,
    h,
    () => {
      rect(x, y, w, h, pal.fill, pal.stroke);
      text(x + w / 2, y + h / 2 + ts * 0.35, title, ts, { weight: 600 });
    },
    options.grid !== undefined ? `data-grid="${options.grid}" data-column="${options.column}"` : ''
  );
}
function rail(id, y, h, titles, caption, pal) {
  group(id, 236, y, 220, h, () => {
    rect(236, y, 220, h, pal.band, pal.stroke);
    const first = y + h / 2 - (titles.length - 1) * 26 + 12;
    titles.forEach((s, i) => text(346, first + i * 52, s, 34, { weight: 600, color: pal.strong }));
  });
}
function row(id, y, h, data, pal) {
  data.forEach((d, i) =>
    card(`${id}-${i}`, col(i), y, CW, h, d[0], d[1], pal, { grid: id, column: i })
  );
}
function deviceIcon(name, cx, cy) {
  p.push(
    `<g transform="translate(${cx} ${cy})" fill="none" stroke="${C.amber.strong}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">`
  );
  if (name === 'Web')
    p.push(
      '<rect x="-30" y="-19" width="60" height="40" rx="4"/><path d="M-30,-7 H30 M-20,-13 H-18 M-10,-13 H-8 M0,-13 H2"/>'
    );
  if (name === 'Desktop')
    p.push(
      '<rect x="-30" y="-22" width="60" height="38" rx="3"/><path d="M0,16 V24 M-16,24 H16"/>'
    );
  if (name === '手机')
    p.push('<rect x="-13" y="-25" width="26" height="50" rx="5"/><path d="M-5,-18 H5 M-4,18 H4"/>');
  if (name === 'Pad')
    p.push('<rect x="-23" y="-25" width="46" height="50" rx="4"/><path d="M-5,18 H5"/>');
  if (name === '车载设备')
    p.push(
      '<path d="M-34,17 V2 L-23,-5 L-15,-20 H16 L24,-5 L34,2 V17 Z M-23,-5 H24 M-21,17 V23 M21,17 V23 M-24,7 H-15 M15,7 H24"/>'
    );
  if (name === '穿戴设备')
    p.push(
      '<path d="M-9,-16 V-28 H9 V-16 M-9,16 V28 H9 V16"/><rect x="-17" y="-16" width="34" height="32" rx="7"/><path d="M0,-8 V1 L7,6"/>'
    );
  if (name === '……')
    p.push(
      '<circle cx="-16" cy="0" r="3"/><circle cx="0" cy="0" r="3"/><circle cx="16" cy="0" r="3"/>'
    );
  p.push('</g>');
}

p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 ${TOP} ${W} ${H}" role="img" aria-labelledby="title desc">
<title id="title">灵玑OS架构：客户端形态、通用智能体应用与共性基础服务</title>
<desc id="desc">灵玑 OS 标准应用接口层包含交互、会话任务、数据记忆、能力资源、身份授权、事件观测六类应用接口。交互接口下包含 AtomUI 与 Agent-UI 两种形式。API / SDK 是各类接口的调用与封装方式，不作为第三种交互接口。下方共性基础服务及独立 Skill 评测与 Hub 保持原有结构与高度。AtomUI 与客户端连接保留。</desc>
<defs>
 <pattern id="hatch-up" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#EEF4FC"/><path d="M-5,26 L26,-5 M21,31 L31,21" stroke="#B2C6E1" stroke-width="1.5"/></pattern>
 <pattern id="hatch-down" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#FBF4E6"/><path d="M-5,-5 L31,31" stroke="#D7BF96" stroke-width="1.5"/></pattern>
 <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#59738F"/></marker>
 <marker id="skill-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#396D58"/></marker>
 <marker id="compile-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#986519"/></marker>
</defs>
<g font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif">`);
rect(0, 0, W, TOP + H, C.white, 'none', 0);

// Two equal top-level groups share a baseline.
rect(
  80,
  40,
  1816,
  230,
  '#FFFCF6',
  C.amber.strong,
  14,
  'data-client-region="true" stroke-dasharray="18 12"'
);
text(988, 95, '灵玑OS客户端形态', 44, { weight: 600, color: C.amber.strong });
const clientWidth = (1752 - 6 * 16) / 7;
['Web', 'Desktop', '手机', 'Pad', '车载设备', '穿戴设备', '……'].forEach((name, i) => {
  const x = 112 + i * (clientWidth + 16);
  group(`client-${i}`, x, 120, clientWidth, 122, () => {
    rect(x, 120, clientWidth, 122, C.white, C.amber.stroke);
    deviceIcon(name, x + clientWidth / 2, 156);
    text(x + clientWidth / 2, 222, name, 34, { weight: 500 });
  });
});
rect(1944, 40, 1816, 230, C.green.band, C.green.stroke, 14, 'data-applications-region="true"');
text(2852, 95, '通用智能体应用', 44, { weight: 600, color: C.green.strong });
const appUnit = 1688 / 5;
let appX = 1976;
[
  ['MiClaw', 1],
  ['CoClaw', 1],
  ['OpenClaw', 1],
  ['自建 Agent / 应用', 1.5],
  ['……', 0.5]
].forEach(([name, weight], i) => {
  const w = appUnit * weight;
  card(`application-${i}`, appX, 120, w, 122, name, [], C.green, { ts: 38 });
  appX += w + 16;
});

const lingjiShape = 'M40,508 H3800 V2390 H40 Z';
p.push(`<path d="${lingjiShape}" fill="#FFFCF6"/>`);
rect(80, 326, 3680, 150, C.blue.band, 'none');
text(268, 416, 'Agent Harness', 42, { weight: 600 });
row(
  'harness',
  352,
  98,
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

// Application interface categories; interaction contains two interface forms.
rect(80, 516, 3680, 344, '#EEF4FC', C.blue.stroke, 14, 'data-application-interface-layer="true"');
group('application-interface-layer-label', 112, 536, 344, 304, () => {
  rect(112, 536, 344, 304, C.blue.band, C.blue.stroke);
  ['灵玑 OS', '标准应用', '接口层'].forEach((label, i) =>
    text(284, 644 + i * 56, label, 40, { weight: 600, color: C.blue.strong })
  );
});
group(
  'application-api-sdk',
  X,
  528,
  span(6),
  64,
  () => {
    rect(X, 528, span(6), 64, C.white, C.blue.stroke, 8);
    text(X + span(6) / 2, 574, '应用 API / SDK', 40, { weight: 600, color: C.blue.strong });
  },
  'data-interface-binding="api-sdk"'
);
group(
  'interaction-interface',
  X,
  610,
  CW,
  174,
  () => {
    rect(X, 610, CW, 174, C.blue.fill, C.blue.stroke);
    text(X + CW / 2, 656, '交互接口', 40, { weight: 600 });
    [
      ['AtomUI', 616, 'atomui'],
      ['Agent-UI', 864, 'agent-ui']
    ].forEach(([name, cx, key]) => {
      group(
        'interaction-' + key,
        cx - 118,
        666,
        236,
        112,
        () => {
          text(cx, 710, name, 38, { weight: 600, color: C.blue.strong });
          p.push(
            '<circle data-interface="provided" data-interface-name="' +
              name +
              '" cx="' +
              cx +
              '" cy="746" r="14" fill="white" stroke="' +
              C.blue.strong +
              '" stroke-width="3"/>'
          );
          path('M' + cx + ',760 V784', C.blue.strong);
        },
        'data-interaction-form="' + key + '"'
      );
    });
  },
  'data-grid="application-contracts" data-column="0" data-interface-category="interaction"'
);
['会话与任务接口', '数据与记忆接口', '能力与资源接口', '身份与授权接口', '事件与观测接口'].forEach(
  (name, i) => {
    card('application-contracts-' + (i + 1), col(i + 1), 610, CW, 174, name, [], C.blue, {
      grid: 'application-contracts',
      column: i + 1
    });
  }
);
group('shared-application-contract', X, 796, span(6), 56, () => {
  rect(X, 796, span(6), 56, C.white, C.blue.stroke, 8);
  text(
    X + span(6) / 2,
    836,
    '统一契约：对象与状态 · 身份与作用域 · 请求与事件 · 错误与幂等 · 版本与能力协商',
    34,
    { weight: 500, color: C.blue.strong }
  );
});

text(135, 1402, '灵玑', 52, { weight: 600, color: C.amber.strong });
text(135, 1480, 'OS', 52, { weight: 600, color: C.amber.strong });
rect(X, 890, span(4), 1034, '#FFFDFA', C.amber.stroke);
rect(X, 890, span(4), 80, C.amber.band, C.amber.stroke);
text(X + span(4) / 2, 944, '共性基础服务', 40, { weight: 600, color: C.amber.strong });

rail('runtime-label', 1076, 112, ['运行与控制'], '', C.amber);
row(
  'runtime',
  1076,
  112,
  [
    ['Agent 实例管理', ['注册 · 版本 · 生命周期', '启动 · 停止 · 健康检查']],
    ['任务调度与唤醒', ['任务队列 · 并发控制', '定时触发 · 事件唤醒']],
    ['执行状态与检查点', ['运行状态 · 状态快照', '持久化 · 恢复适配']],
    ['消息与事件', ['Agent 寻址 · 消息投递', '订阅 · 路由 · 投递确认']]
  ],
  C.amber
);
rail('information-label', 1260, 112, ['数据与记忆'], '', C.violet);
row(
  'information',
  1260,
  112,
  [
    ['会话存储', ['消息历史 · 附件引用', '会话归属 · 保留与清理']],
    ['记忆服务', ['记忆读写 · 检索 · 遗忘', '来源 · 版本 · 作用范围']],
    ['资源索引与检索', ['资源索引 · 检索接口', '权限过滤 · 来源引用']],
    ['工作区与产物', ['文件 · 制品 · 资源引用', '版本 · 共享 · 保留策略']]
  ],
  C.violet
);
rail('resources-label', 1444, 112, ['资源与执行'], '', C.amber);
row(
  'resources',
  1444,
  112,
  [
    ['模型访问网关', ['模型接入 · 推理请求', '限流 · 配额 · 用量计量']],
    ['工具与技能服务', ['发现 · 装载 · 协议适配', '受控调用 · 结果回执']],
    ['沙箱与执行环境', ['创建 · 挂载 · 快照 · 回收', '文件隔离 · 网络约束']],
    ['设备与资源管理', ['本地 · 远端 · 设备接入', '资源分配 · 租约 · 回收']]
  ],
  C.amber
);
rail('governance-label', 1628, 112, ['安全与治理'], '', C.rose);
row(
  'governance',
  1628,
  112,
  [
    ['身份与空间', ['用户 · Agent · 个人空间', '成员关系 · 资源归属']],
    ['授权与委托', ['访问控制 · 最小权限', '人工授权 · 撤销 · 复验']],
    ['凭据与数据保护', ['密钥托管 · 受控注入', '数据标记 · 出域策略']],
    ['审计与可观测性', ['日志 · 指标 · Trace', '操作审计 · 用量 · 告警']]
  ],
  C.rose
);
rail('engine-label', 1812, 112, ['能力转化', '引擎'], '', C.amber);
row(
  'engine',
  1812,
  112,
  [
    ['存量业务系统', ['业务能力 · 业务流程', '接口 · 页面 · 操作入口']],
    ['静态编译', ['接口描述 · 代码 · 元数据', '静态分析 · 编译生成']],
    ['动态编译', ['运行态信息 · 交互行为', '动态解析 · 编译生成']],
    ['Skill 封装', ['能力描述 · 调用封装', '参数 · 权限 · 依赖 · 用例']]
  ],
  C.amber
);
path('M740,1812 V1796 H1828 V1809', C.amber.strong, 'marker-end="url(#compile-arrow)"');
path('M1284,1796 V1809', C.amber.strong, 'marker-end="url(#compile-arrow)"');
path('M1284,1924 V1944 H2372 V1927', C.amber.strong, 'marker-end="url(#compile-arrow)"');
path('M1828,1924 V1944', C.amber.strong);

rect(col(4), 890, span(2), 1162, C.green.fill, C.green.stroke, 14);
text(3188, 954, 'Skill 评测与 Hub', 44, { weight: 600, color: C.green.strong });
const sx = 2864,
  sw = 760;
card('skill-candidate', sx, 1030, sw, 204, '候选 Skill', [], C.green);
card('skill-evaluation', sx, 1398, sw, 204, 'Skill 评测平台', [], C.green);
card('skill-hub', sx, 1766, sw, 204, 'Skill Hub', [], C.green);
path(
  `M${sx + sw / 2},1252 V1378`,
  C.green.strong,
  'data-skill-flow="candidate-evaluation" marker-end="url(#skill-arrow)"'
);
path(
  `M${sx + sw / 2},1620 V1746`,
  C.green.strong,
  'data-skill-flow="evaluation-hub" marker-end="url(#skill-arrow)"'
);
path(
  `M2632,1132 H${sx - 8}`,
  C.green.strong,
  'data-skill-source="runtime" marker-end="url(#skill-arrow)"'
);
text(2748, 1100, '经验沉淀', 34, { color: C.green.strong });
text(3302, 1324, '提交评测', 34, { anchor: 'start', color: C.green.strong });
text(3302, 1692, '通过后发布', 34, { anchor: 'start', color: C.green.strong });
path(
  `M2632,1868 H2760 V1160 H${sx - 8}`,
  C.green.strong,
  'data-skill-source="conversion" marker-end="url(#skill-arrow)"'
);

rect(80, 2110, 3680, 250, '#F1F4F7', C.slate.stroke, 12);
rail('os-adaptation-label', 2128, 214, ['操作系统', '适配层'], '', C.slate);
const adapterWidth = (span(6) - 4 * GAP) / 5;
['Android', 'Linux', 'Windows', 'macOS', 'iOS'].forEach((name, i) => {
  const x = X + i * (adapterWidth + GAP);
  card(`os-adapter-${i}`, x, 2128, adapterWidth, 82, name, [], C.slate, { ts: 40 });
  path(`M${x + adapterWidth / 2},2210 V2230`, C.slate.stroke);
});
path(`M${X},2230 H${X + span(6)}`, C.slate.stroke);
for (let i = 0; i < 6; i++) path(`M${col(i) + CW / 2},2230 V2252`, C.slate.stroke);
row(
  'os-adaptation',
  2252,
  82,
  [
    ['进程与资源', ['执行实例 · 限额 · 租约']],
    ['文件与存储', ['工作区 · 持久卷']],
    ['网络与 IPC', ['连接 · 消息通道']],
    ['设备与 I/O', ['设备句柄 · 受控操作']],
    ['身份与权限', ['系统身份 · 权限映射']],
    ['隔离与密钥', ['沙箱后端 · 密钥设施']]
  ],
  C.slate
);
rect(80, 2420, 3680, 150, C.slate.band, C.slate.strong);
text(268, 2512, '传统 OS', 46, { weight: 600 });
row(
  'os',
  2446,
  98,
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
  '<rect data-region="harness" x="80" y="326" width="3680" height="150" rx="10" fill="none" stroke="#3267A6" stroke-width="4"/>'
);
p.push(
  '<rect data-region="os" x="80" y="2420" width="3680" height="150" rx="10" fill="none" stroke="#5D7186" stroke-width="4"/>'
);
p.push(
  `<path data-region="lingji" d="${lingjiShape}" fill="none" stroke="#B07B29" stroke-width="4" stroke-dasharray="18 12"/>`
);
// This connection uses the provided AtomUI port and routes outside cards.
path(
  'M602,746 H488 Q468,746 468,726 V516 Q468,496 448,496 H44 Q24,496 24,476 V175 Q24,155 44,155 H80',
  C.blue.strong,
  'data-client-connection="atomui" stroke-linejoin="round"'
);
rect(71, 146, 18, 18, C.white, C.blue.strong, 0, 'data-client-port="atomui"');
p.push('<g transform="translate(62 326) rotate(-90)">');
text(0, 0, '界面渲染 · 交互事件', 34, { color: C.blue.strong });
p.push('</g>');
p.push('</g></svg>');
const svg = p.join('\n');
await fs.writeFile(new URL('lingji-os-structure-v14.svg', root), svg);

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
    const smallText = [...document.querySelectorAll('svg text')]
      .filter((t) => Number(t.getAttribute('font-size')) < 34)
      .map((t) => t.textContent);
    const connection = document.querySelector('[data-client-connection="atomui"]');
    const length = connection.getTotalLength(),
      start = connection.getPointAtLength(0),
      end = connection.getPointAtLength(length);
    const atom = document.querySelector('[data-interface-name="AtomUI"]');
    const client = document.querySelector('[data-client-region]');
    const connected =
      Math.abs(start.x - (Number(atom.getAttribute('cx')) - Number(atom.getAttribute('r')))) <
        0.1 &&
      Math.abs(start.y - Number(atom.getAttribute('cy'))) < 0.1 &&
      Math.abs(end.x - Number(client.getAttribute('x'))) < 0.1 &&
      end.y > Number(client.getAttribute('y')) &&
      end.y < Number(client.getAttribute('y')) + Number(client.getAttribute('height'));
    const cardBoxes = [...document.querySelectorAll('[data-box]')]
      .filter((g) => !['interaction-interface', 'interaction-atomui'].includes(g.id))
      .map((g) => ({ id: g.id, box: g.dataset.box.split(',').map(Number) }));
    const crossed = new Set();
    for (let d = 0; d <= length; d += 2) {
      const point = connection.getPointAtLength(d);
      for (const {
        id,
        box: [x, y, w, h]
      } of cardBoxes) {
        if (point.x > x + 2 && point.x < x + w - 2 && point.y > y + 2 && point.y < y + h - 2)
          crossed.add(id);
      }
    }
    const interactionForms = [
      ...document.querySelectorAll('#interaction-interface [data-interaction-form]')
    ].map((g) => g.dataset.interactionForm);
    const hierarchyCorrect =
      interactionForms.join(',') === 'atomui,agent-ui' &&
      document.querySelectorAll('[data-interface="provided"]').length === 2 &&
      Boolean(document.querySelector('[data-interface-binding="api-sdk"]'));
    return {
      hierarchyCorrect,
      interactionForms,
      textCount: texts.length,
      overflows,
      collisions,
      aligned,
      grids,
      smallText,
      clientConnection: { connected, crossedCards: [...crossed] },
      upperOverlap: inter(bounds.harness, bounds.lingji),
      lowerOverlap: inter(bounds.os, bounds.lingji)
    };
  });
  await fs.writeFile(
    new URL('structure-v14-check.json', root),
    JSON.stringify(checks, null, 2) + '\n'
  );
  if (
    !checks.hierarchyCorrect ||
    checks.overflows.length ||
    checks.collisions.length ||
    !checks.aligned ||
    checks.smallText.length ||
    !checks.clientConnection.connected ||
    checks.clientConnection.crossedCards.length
  )
    throw new Error(JSON.stringify(checks));
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-structure-v14.png', root)),
    fullPage: true
  });
  await page.setViewportSize({ width: 1920, height: H / 2 });
  await page.addStyleTag({ content: `svg{width:1920px;height:${H / 2}px}` });
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-structure-v14-preview.png', root)),
    fullPage: true
  });
  console.log(
    JSON.stringify({
      output: fileURLToPath(root),
      hierarchyCorrect: checks.hierarchyCorrect,
      interactionForms: checks.interactionForms,
      textCount: checks.textCount,
      overflows: checks.overflows.length,
      collisions: checks.collisions.length,
      aligned: checks.aligned,
      smallText: checks.smallText.length,
      clientConnection: checks.clientConnection
    })
  );
} finally {
  await browser.close();
}
