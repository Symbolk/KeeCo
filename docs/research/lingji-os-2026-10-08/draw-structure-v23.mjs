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
  H = 2784,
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
  ink: '#21354D',
  muted: '#5D6D7E',
  white: '#FFFFFF',
  blue: { fill: '#FFFFFF', stroke: '#B9CEE5', strong: '#35679C', band: '#EAF1FA' },
  amber: { fill: '#FFFDFA', stroke: '#E3D1AF', strong: '#996D2E', band: '#F8F0E1' },
  green: { fill: '#F5FAF7', stroke: '#BED5C8', strong: '#407760', band: '#EAF4EE' },
  slate: { fill: '#FFFFFF', stroke: '#CBD5E0', strong: '#64768C', band: '#EFF3F7' },
  violet: { fill: '#FBF9FE', stroke: '#D7CDE7', strong: '#796399', band: '#F0EAF8' },
  rose: { fill: '#FFF9FA', stroke: '#E3C9D0', strong: '#9C6679', band: '#F7EBEF' }
};
const p = [];
const text = (x, y, s, size = 32, opts = {}) =>
  p.push(
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${opts.weight ?? 400}" text-anchor="${opts.anchor ?? 'middle'}" fill="${opts.color ?? C.ink}">${esc(s)}</text>`
  );
const rect = (x, y, w, h, fill, stroke = 'none', r = 14, extra = '') =>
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
<title id="title">灵玑 OS 架构：智能体服务、能力转化与操作系统适配</title>
<desc id="desc">灵玑 OS 向下管理资源，向上提供应用接口。应用接口按交互、资源服务、管理分组，内部模块管理资源的归属、访问和生命周期；底部通过执行环境、文件工作区、设备操作、系统授权与凭据四类适配连接宿主。内部按关联程度排列职责，不表示逐层调用。运行控制、协议与组件、模型与能力靠上，数据资产、安全治理和执行资源靠下，衔接操作系统适配层。能力转化引擎单独成区，继续将存量业务系统转化为候选 Skill。右侧 Skill 生产流程由下向上：候选 Skill、Skill 评测平台、Skill Hub。Hub 顶部设置内部技能发现和应用技能服务两个标准接口，分别连接工具与技能服务、整个通用智能体应用区域；箭头表示 Hub 向使用方提供技能服务。保留顶部统一接口符号及 AtomUI 到客户端的专属连接。</desc>
<defs>
 <pattern id="hatch-up" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#EEF4FC"/><path d="M-5,26 L26,-5 M21,31 L31,21" stroke="#B2C6E1" stroke-width="1.5"/></pattern>
 <pattern id="hatch-down" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#FBF4E6"/><path d="M-5,-5 L31,31" stroke="#D7BF96" stroke-width="1.5"/></pattern>
 <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#59738F"/></marker>
 <marker id="service-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#35679C"/></marker>
 <marker id="host-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#64768C"/></marker>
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
const appUnit = 1672 / 6.5;
let appX = 1976;
[
  ['MiClaw', 1],
  ['CoClaw', 1],
  ['OpenClaw', 1],
  ['自建 Agent / 应用', 1.5],
  ['外部智能体服务', 1.5],
  ['……', 0.5]
].forEach(([name, weight], i) => {
  const w = appUnit * weight;
  card(
    name === '外部智能体服务' ? 'external-agent-consumer' : `application-${i}`,
    appX,
    120,
    w,
    122,
    name,
    [],
    C.green,
    { ts: 38 }
  );
  appX += w + 16;
});

const lingjiShape = 'M40,508 H3800 V2574 H40 Z';
p.push(`<path d="${lingjiShape}" fill="#FDFCF9"/>`);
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

// A single provided-interface symbol serves the complete interface layer.
rect(80, 516, 3680, 344, '#F0F5FB', C.blue.stroke, 18, 'data-application-interface-layer="true"');
p.push(
  '<circle data-interface="provided" data-interface-name="application-layer" cx="1920" cy="494" r="12" fill="white" stroke="' +
    C.blue.strong +
    '" stroke-width="3"/>'
);
path('M1920,506 V516', C.blue.strong);
group('application-interface-layer-label', 112, 540, 344, 296, () => {
  rect(112, 540, 344, 296, C.blue.band, 'none', 14);
  text(284, 704, '应用接口', 42, { weight: 600, color: C.blue.strong });
});
// These are three access surfaces, not additional processing layers.
const accessSurfaces = [
  ['interaction', col(0), CW, '交互接口'],
  ['resource', col(1), span(4), '资源服务接口'],
  ['management', col(5), CW, '管理接口']
];
accessSurfaces.forEach(([key, x, w, label]) => {
  rect(x - 8, 532, w + 16, 308, C.blue.band, 'none', 14, 'data-access-surface="' + key + '"');
  text(x + w / 2, 560, label, 34, { weight: 600, color: C.blue.strong });
});
p.push(
  '<circle data-interface="provided" data-interface-name="AtomUI" cx="740" cy="576" r="10" fill="white" stroke="' +
    C.blue.strong +
    '" stroke-width="3"/>'
);
path('M740,586 V596', C.blue.strong, 'data-atomui-stem="true"');
const interfaceRows = [
  [
    ['atomui', 'AtomUI'],
    ['task-session', '任务与会话'],
    ['agent-communication', '智能体通信'],
    ['model-inference', '模型推理'],
    ['tools-skills', '工具与技能'],
    ['identity-authorization', '身份与授权']
  ],
  [
    ['agent-ui', 'Agent-UI'],
    ['memory-search', '记忆与检索'],
    ['workspace-artifact', '工作区与产物'],
    ['environment-device', '环境与设备'],
    ['event-subscription', '事件订阅'],
    ['audit-usage', '审计与用量']
  ]
];
interfaceRows.forEach((items, ri) => {
  const y = 596 + ri * 132;
  items.forEach(([key, label], i) => {
    const x = col(i),
      cx = x + CW / 2;
    group(
      'protocol-' + key,
      x,
      y,
      CW,
      104,
      () => {
        rect(x, y, CW, 104, C.white, C.blue.stroke, 14);
        text(cx, y + 52 + 14, label, 40, { weight: 600, color: i === 0 ? C.blue.strong : C.ink });
      },
      'data-grid="interfaces-' +
        ri +
        '" data-column="' +
        i +
        '" data-protocol-point="' +
        key +
        '" data-access-group="' +
        (i === 0 ? 'interaction' : i === 5 ? 'management' : 'resource') +
        '"'
    );
  });
});

text(135, 1402, '灵玑', 52, { weight: 600, color: C.amber.strong });
text(135, 1480, 'OS', 52, { weight: 600, color: C.amber.strong });
// Order expresses affinity to agents vs. the host OS, not a dependency stack.
rail('runtime-label', 916, 112, ['运行与控制'], '', C.amber);
row(
  'runtime',
  916,
  112,
  [
    ['Agent 实例管理', []],
    ['任务调度与唤醒', []],
    ['执行状态与检查点', []],
    ['消息与事件', []]
  ],
  C.amber
);
rail('component-management-label', 1100, 136, ['协议与组件', '管理'], '', C.blue);
const managedComponents = [
  ['协议适配', 'A2A · MCP · ACP 兼容'],
  ['Agent Plugins', '装载与生命周期'],
  ['组件注册与发现'],
  ['版本与依赖管理']
];
managedComponents.forEach((labels, i) => {
  const x = col(i),
    y = 1100,
    h = 136;
  group(
    'component-management-' + i,
    x,
    y,
    CW,
    h,
    () => {
      rect(x, y, CW, h, C.blue.fill, C.blue.stroke);
      if (labels.length === 2)
        labels.forEach((label, j) => text(x + CW / 2, y + 48 + j * 56, label, 38, { weight: 600 }));
      else text(x + CW / 2, y + h / 2 + 14, labels[0], 40, { weight: 600 });
    },
    'data-grid="component-management" data-column="' + i + '"'
  );
});
rail('model-tools-label', 1308, 112, ['模型与能力'], '', C.amber);
card('model-gateway', col(0), 1308, span(2), 112, '模型访问网关', [], C.amber);
card('tool-skill-service', col(2), 1308, span(2), 112, '工具与技能服务', [], C.amber);

// Business capability conversion is an independent production area inside Lingji OS.
p.push('<g id="capability-conversion-area" data-independent-area="conversion">');
rect(224, 1476, 2420, 200, '#FFF8EC', C.amber.stroke, 18);
rail('engine-label', 1516, 112, ['能力转化', '引擎'], '', C.amber);
row(
  'engine',
  1516,
  112,
  [
    ['存量业务系统', []],
    ['静态编译', []],
    ['动态编译', []],
    ['Skill 封装', []]
  ],
  C.amber
);
path('M740,1516 V1500 H1828 V1513', C.amber.strong, 'marker-end="url(#compile-arrow)"');
path('M1284,1500 V1513', C.amber.strong, 'marker-end="url(#compile-arrow)"');
path('M1284,1628 V1648 H2372 V1631', C.amber.strong, 'marker-end="url(#compile-arrow)"');
path('M1828,1628 V1648', C.amber.strong);
p.push('</g>');

rail('information-label', 1740, 112, ['数据与资产'], '', C.violet);
row(
  'information',
  1740,
  112,
  [
    ['会话记录管理', []],
    ['记忆存取与治理', []],
    ['资源检索接入', []],
    ['工作区与产物管理', []]
  ],
  C.violet
);
rail('governance-label', 1924, 112, ['安全与治理'], '', C.rose);
row(
  'governance',
  1924,
  112,
  [
    ['身份与空间', []],
    ['授权与委托', []],
    ['凭据与数据保护', []],
    ['审计与可观测性', []]
  ],
  C.rose
);
rail('execution-label', 2108, 112, ['执行与资源'], '', C.slate);
card('sandbox-environment', col(0), 2108, span(2), 112, '沙箱与执行环境', [], C.slate);
card('device-resources', col(2), 2108, span(2), 112, '设备与资源管理', [], C.slate);

rect(col(4), 890, span(2), 1346, C.green.fill, C.green.stroke, 14);
text(3188, 954, 'Skill Hub 与评测', 44, { weight: 600, color: C.green.strong });
const sx = 2864,
  sw = 760;
card('skill-hub', sx, 1150, sw, 204, 'Skill Hub', [], C.green);
card('skill-evaluation', sx, 1580, sw, 204, 'Skill 评测平台', [], C.green);
card('skill-candidate', sx, 2010, sw, 204, '候选 Skill', [], C.green);
// Skill production flows upward into the published Hub.
path(
  'M3244,1992 V1804',
  C.green.strong,
  'data-skill-flow="candidate-evaluation" marker-end="url(#skill-arrow)"'
);
path(
  'M3244,1562 V1374',
  C.green.strong,
  'data-skill-flow="evaluation-hub" marker-end="url(#skill-arrow)"'
);
text(3302, 1908, '提交评测', 34, { anchor: 'start', color: C.green.strong });
text(3302, 1478, '通过后发布', 34, { anchor: 'start', color: C.green.strong });
// Production inputs merge before candidate review; they never bypass evaluation.
path(
  'M2632,972 H2700 V2112 H2856',
  C.green.strong,
  'data-skill-source="runtime" marker-end="url(#skill-arrow)"'
);
text(2748, 944, '经验沉淀', 34, { color: C.green.strong });
path('M2632,1572 H2700', C.green.strong, 'data-skill-source="conversion"');
p.push('<circle cx="2700" cy="1572" r="5" fill="' + C.green.strong + '"/>');

// Two provided interfaces share the Hub's authoritative published skill versions.
[
  ['skill-discovery', 3036, '内部技能发现接口'],
  ['skill-external', 3452, '应用技能服务接口']
].forEach(([key, cx, label]) => {
  text(cx, 1040, label, 34, { weight: 600, color: C.blue.strong });
  p.push(
    '<circle data-interface="provided" data-interface-name="' +
      key +
      '" cx="' +
      cx +
      '" cy="1080" r="12" fill="white" stroke="' +
      C.blue.strong +
      '" stroke-width="3"/>'
  );
  path('M' + cx + ',1092 V1150', C.blue.strong, 'data-hub-interface-stem="' + key + '"');
});
// A bridge distinguishes the internal discovery connection from the production input line.
const discoveryConnection = 'M3024,1080 H2798 V1364 H2712 Q2700,1342 2688,1364 H2632';
path(discoveryConnection, C.white, 'style="stroke-width:9" stroke-linejoin="round"');
path(
  discoveryConnection,
  C.blue.strong,
  'data-hub-consumer="internal" stroke-linejoin="round" marker-end="url(#service-arrow)"'
);

rect(80, 2294, 3680, 250, '#F1F4F7', C.slate.stroke, 12);
rail('os-adaptation-label', 2312, 214, ['操作系统', '适配层'], '', C.slate);
// Four capability adapters sit above the supported host targets.
const capabilityWidth = (span(6) - 3 * GAP) / 4;
['执行环境适配', '文件与工作区适配', '设备与系统操作适配', '系统授权与凭据适配'].forEach(
  (name, i) => {
    const x = X + i * (capabilityWidth + GAP);
    card('os-capability-' + i, x, 2312, capabilityWidth, 82, name, [], C.slate, { ts: 40 });
  }
);
// Group connection: target names do not imply feature parity between platforms.
rect(X, 2436, span(6), 82, C.white, C.slate.stroke, 14, 'data-host-target-region="true"');
path(
  'M2100,2394 V2436',
  C.slate.strong,
  'data-host-adaptation="true" marker-end="url(#host-arrow)"'
);
const adapterWidth = (span(6) - 3 * GAP) / 4;
['Android', 'Linux', 'Windows', 'macOS'].forEach((name, i) => {
  const x = X + i * (adapterWidth + GAP);
  group('os-adapter-' + i, x, 2436, adapterWidth, 82, () => {
    text(x + adapterWidth / 2, 2491, name, 40, { weight: 600 });
  });
  if (i < 3) path('M' + (x + adapterWidth + GAP / 2) + ',2454 V2500', C.slate.stroke);
});

rect(80, 2604, 3680, 150, C.slate.band, C.slate.strong);
text(268, 2696, '传统 OS', 46, { weight: 600 });
row(
  'os',
  2630,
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
  '<rect data-region="harness" x="80" y="326" width="3680" height="150" rx="10" fill="none" stroke="#8CAACB" stroke-width="2"/>'
);
p.push(
  '<rect data-region="os" x="80" y="2604" width="3680" height="150" rx="10" fill="none" stroke="#9AAABB" stroke-width="2"/>'
);
p.push(
  `<path data-region="lingji" d="${lingjiShape}" fill="none" stroke="#C09A61" stroke-width="2" stroke-dasharray="18 12"/>`
);
// The shared application-region boundary is the consumer, not an individual app card.
path(
  'M3464,1080 H3820 V296 H2852 V270',
  C.blue.strong,
  'data-hub-consumer="external" stroke-linejoin="round" marker-end="url(#service-arrow)"'
);
// AtomUI has a dedicated client connection; the layer retains its own shared symbol.
path(
  'M730,576 H488 Q468,576 468,556 V514 Q468,494 448,494 H44 Q24,494 24,474 V175 Q24,155 44,155 H80',
  C.blue.strong,
  'data-client-connection="atomui" stroke-linejoin="round"'
);
rect(71, 146, 18, 18, C.white, C.blue.strong, 0, 'data-client-port="atomui"');
p.push('<g transform="translate(62 326) rotate(-90)">');
text(0, 0, '界面渲染 · 交互事件', 34, { color: C.blue.strong });
p.push('</g>');
p.push('</g></svg>');
const svg = p.join('\n');
await fs.writeFile(new URL('lingji-os-structure-v23.svg', root), svg);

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
    const cardBoxes = [...document.querySelectorAll('[data-box]')].map((g) => ({
      id: g.id,
      box: g.dataset.box.split(',').map(Number)
    }));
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
    const interfacePoints = [...document.querySelectorAll('[data-protocol-point]')].map(
      (g) => g.dataset.protocolPoint
    );
    const hierarchyCorrect =
      interfacePoints.length === 12 &&
      document.querySelectorAll('[data-interface="provided"]').length === 4 &&
      Boolean(document.querySelector('[data-interface-name="application-layer"]')) &&
      Boolean(document.querySelector('[data-atomui-stem]')) &&
      document.querySelectorAll('[data-protocol-point] [data-interface]').length === 0 &&
      Boolean(document.querySelector('#protocol-atomui')) &&
      Boolean(document.querySelector('#protocol-agent-ui')) &&
      !document.querySelector('#interaction-interface') &&
      !document.querySelector('#application-api-sdk') &&
      !document.querySelector('#shared-application-contract');
    const box = (id) => document.getElementById(id).dataset.box.split(',').map(Number);
    const noUmbrella = !document.querySelector('svg').textContent.includes('共性基础');
    const affinityOrder =
      box('runtime-0')[1] < box('component-management-0')[1] &&
      box('component-management-0')[1] < box('model-gateway')[1] &&
      box('model-gateway')[1] < box('information-0')[1] &&
      box('information-0')[1] < box('governance-0')[1] &&
      box('governance-0')[1] < box('sandbox-environment')[1];
    const pairAligned =
      ['model-gateway', 'sandbox-environment'].every(
        (id) => box(id)[0] === 480 && box(id)[2] === 1064
      ) &&
      ['tool-skill-service', 'device-resources'].every(
        (id) => box(id)[0] === 1568 && box(id)[2] === 1064
      );
    const interfaceGroups = { interaction: 2, resource: 8, management: 2 };
    const providedSymbolsVisible = [
      ...document.querySelectorAll('[data-interface="provided"]')
    ].every(
      (c) =>
        document.elementFromPoint(Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))) === c
    );
    const accessGroupsCorrect = Object.entries(interfaceGroups).every(
      ([key, count]) =>
        document.querySelectorAll('[data-access-group="' + key + '"]').length === count
    );
    const osCapabilities = [...document.querySelectorAll('[id^="os-capability-"]')].map((g) =>
      g.dataset.box.split(',').map(Number)
    );
    const hostTargets = [...document.querySelectorAll('[id^="os-adapter-"]')].map((g) =>
      g.dataset.box.split(',').map(Number)
    );
    const adapterLayoutCorrect =
      osCapabilities.length === 4 &&
      hostTargets.length === 4 &&
      osCapabilities.every((b, i) => b[0] === 480 + i * 816 && b[1] === 2312 && b[2] === 792) &&
      hostTargets.every((b, i) => b[0] === 480 + i * 816 && b[1] === 2436 && b[2] === 792) &&
      osCapabilities[3][0] + osCapabilities[3][2] === hostTargets[3][0] + hostTargets[3][2];
    const engineIndependent = Boolean(
      document.querySelector('#capability-conversion-area #engine-0')
    );
    const skillOrder =
      box('skill-hub')[1] < box('skill-evaluation')[1] &&
      box('skill-evaluation')[1] < box('skill-candidate')[1];
    const upwardFlow = [...document.querySelectorAll('[data-skill-flow]')].every(
      (p) => p.getPointAtLength(0).y > p.getPointAtLength(p.getTotalLength()).y
    );
    const hubConnections = [...document.querySelectorAll('[data-hub-consumer]')].map((p) => {
      const side = p.dataset.hubConsumer,
        port = document.querySelector(
          '[data-interface-name="' +
            (side === 'internal' ? 'skill-discovery' : 'skill-external') +
            '"]'
        );
      const start = p.getPointAtLength(0),
        end = p.getPointAtLength(p.getTotalLength());
      const appRegion = document.querySelector('[data-applications-region]');
      const consumer =
        side === 'internal'
          ? box('tool-skill-service')
          : ['x', 'y', 'width', 'height'].map((key) => Number(appRegion.getAttribute(key)));
      const directed = p.getAttribute('marker-end') === 'url(#service-arrow)';
      const expectedStartX =
        Number(port.getAttribute('cx')) +
        (side === 'internal' ? -1 : 1) * Number(port.getAttribute('r'));
      const expectedEnd =
        side === 'internal'
          ? [consumer[0] + consumer[2], consumer[1] + consumer[3] / 2]
          : [consumer[0] + consumer[2] / 2, consumer[1] + consumer[3]];
      const connected =
        Math.abs(start.x - expectedStartX) < 0.1 &&
        Math.abs(start.y - Number(port.getAttribute('cy'))) < 0.1 &&
        Math.abs(end.x - expectedEnd[0]) < 0.1 &&
        Math.abs(end.y - expectedEnd[1]) < 0.1;
      const crossedCards = new Set();
      for (let d = 0; d <= p.getTotalLength(); d += 2) {
        const at = p.getPointAtLength(d);
        for (const {
          id,
          box: [x, y, w, h]
        } of cardBoxes)
          if (at.x > x + 2 && at.x < x + w - 2 && at.y > y + 2 && at.y < y + h - 2)
            crossedCards.add(id);
      }
      return { side, connected, directed, crossedCards: [...crossedCards] };
    });
    return {
      providedSymbolsVisible,
      accessGroupsCorrect,
      adapterLayoutCorrect,
      skillOrder,
      upwardFlow,
      hubConnections,
      noUmbrella,
      affinityOrder,
      pairAligned,
      engineIndependent,
      interfaceSymbolCount: document.querySelectorAll('[data-interface="provided"]').length,
      hierarchyCorrect,
      interfacePoints,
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
    new URL('structure-v23-check.json', root),
    JSON.stringify(checks, null, 2) + '\n'
  );
  if (
    !checks.providedSymbolsVisible ||
    !checks.accessGroupsCorrect ||
    !checks.adapterLayoutCorrect ||
    !checks.skillOrder ||
    !checks.upwardFlow ||
    checks.hubConnections.length !== 2 ||
    checks.hubConnections.some((c) => !c.connected || !c.directed || c.crossedCards.length) ||
    !checks.noUmbrella ||
    !checks.affinityOrder ||
    !checks.pairAligned ||
    !checks.engineIndependent ||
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
    path: fileURLToPath(new URL('lingji-os-structure-v23.png', root)),
    fullPage: true
  });
  await page.setViewportSize({ width: 1920, height: H / 2 });
  await page.addStyleTag({ content: `svg{width:1920px;height:${H / 2}px}` });
  await page.screenshot({
    path: fileURLToPath(new URL('lingji-os-structure-v23-preview.png', root)),
    fullPage: true
  });
  console.log(
    JSON.stringify({
      output: fileURLToPath(root),
      providedSymbolsVisible: checks.providedSymbolsVisible,
      accessGroupsCorrect: checks.accessGroupsCorrect,
      adapterLayoutCorrect: checks.adapterLayoutCorrect,
      skillOrder: checks.skillOrder,
      upwardFlow: checks.upwardFlow,
      hubConnections: checks.hubConnections,
      noUmbrella: checks.noUmbrella,
      affinityOrder: checks.affinityOrder,
      pairAligned: checks.pairAligned,
      engineIndependent: checks.engineIndependent,
      interfaceSymbolCount: checks.interfaceSymbolCount,
      hierarchyCorrect: checks.hierarchyCorrect,
      interfacePoints: checks.interfacePoints,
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
