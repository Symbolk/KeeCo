import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Presentation, PresentationFile } from '@oai/artifact-tool';
import { GlobalFonts, createCanvas } from '@napi-rs/canvas';

const BUILD = fileURLToPath(new URL('./', import.meta.url));
const FONT = 'Hiragino Sans GB';
if (!GlobalFonts.families.some((f) => f.family === FONT)) throw new Error('Missing reference font');
const p = Presentation.create({ slideSize: { width: 2560, height: 1856 } });
const s = p.slides.add();
s.background.fill = '#FFFFFF';
const C = {
  ink: '#19324E',
  blue: '#356FAF',
  blueLine: '#B5CDE8',
  blueBg: '#F3F7FC',
  blueHead: '#E7F0FA',
  amber: '#A26918',
  amberLine: '#DEC59B',
  amberBg: '#FFFCF6',
  amberHead: '#F8EFDF',
  green: '#39795F',
  greenLine: '#B6D6C9',
  greenBg: '#F3F9F6',
  purple: '#7B62A5',
  purpleLine: '#D9CEEB',
  purpleBg: '#FAF7FE',
  gray: '#647B94',
  grayLine: '#C4D0DC',
  grayBg: '#F2F5F8'
};
const shapes = [],
  texts = [],
  anchors = new Map();
const metrics = createCanvas(1, 1).getContext('2d');
function rect(name, x, y, w, h, fill = '#FFFFFF', stroke = C.blueLine, opts = {}) {
  const sh = s.shapes.add({
    name,
    geometry: 'rect',
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { fill: stroke, width: opts.lineWidth ?? 1.8, style: opts.dashed ? 'dashed' : 'solid' },
    borderRadius: opts.radius ?? 9
  });
  shapes.push({ name, id: sh.id, x, y, w, h, shape: sh });
  return sh;
}
function text(
  name,
  label,
  x,
  y,
  w,
  h,
  size = 30,
  color = C.ink,
  bold = true,
  fill = 'none',
  align = 'center'
) {
  const sh = s.shapes.add({
    name,
    geometry: 'textbox',
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { fill: 'none', width: 0 }
  });
  sh.text = label;
  sh.text.style = {
    typeface: FONT,
    fontSize: size,
    bold,
    color,
    alignment: align,
    verticalAlignment: 'middle',
    autoFit: 'none',
    wrap: 'none',
    insets: { left: 0, right: 0, top: 0, bottom: 0 }
  };
  metrics.font = `${bold ? 'bold ' : ''}${size}px "${FONT}"`;
  const measured = Math.max(...label.split('\n').map((t) => metrics.measureText(t).width));
  texts.push({ name, label, x, y, w, h, size, measured });
  if (measured > w + 2) throw new Error(`Text too wide ${name}: ${measured} > ${w}`);
  return sh;
}
function card(name, label, x, y, w, h, theme = 'blue', size = 30, fill = '#FFFFFF') {
  const sh = rect(name, x, y, w, h, fill, C[theme + 'Line']);
  sh.text = label;
  sh.text.style = {
    typeface: FONT,
    fontSize: size,
    bold: true,
    color: C.ink,
    alignment: 'center',
    verticalAlignment: 'middle',
    autoFit: 'none',
    wrap: 'none',
    insets: { left: 8, right: 8, top: 4, bottom: 4 }
  };
  metrics.font = `bold ${size}px "${FONT}"`;
  const measured = Math.max(...label.split('\n').map((t) => metrics.measureText(t).width));
  texts.push({ name, label, x, y, w: w - 16, h, size, measured });
  if (measured > w - 14) throw new Error(`Card text too wide ${name}: ${measured} > ${w - 16}`);
  return sh;
}
function dot(name, x, y, r = 8, color = C.blue) {
  const sh = s.shapes.add({
    name,
    geometry: 'ellipse',
    position: { left: x - r, top: y - r, width: 2 * r, height: 2 * r },
    fill: '#FFFFFF',
    line: { fill: color, width: 2.5 }
  });
  return sh;
}
function anchor(x, y) {
  const key = `${x},${y}`;
  if (anchors.has(key)) return anchors.get(key);
  for (const t of shapes) {
    for (const [side, xx, yy] of [
      ['top', t.x + t.w / 2, t.y],
      ['bottom', t.x + t.w / 2, t.y + t.h],
      ['left', t.x, t.y + t.h / 2],
      ['right', t.x + t.w, t.y + t.h / 2]
    ])
      if (Math.hypot(xx - x, yy - y) < 0.01) return { shape: t.shape, side };
  }
  const sh = s.shapes.add({
    name: '路由点 ' + key,
    geometry: 'ellipse',
    position: { left: x - 0.01, top: y - 0.01, width: 0.02, height: 0.02 },
    fill: 'none',
    line: { fill: 'none', width: 0 }
  });
  const out = { shape: sh, side: 'right' };
  anchors.set(key, out);
  return out;
}
let connectorCount = 0;
function route(name, pts, color = C.blue, arrow = true, width = 2.5) {
  for (let i = 1; i < pts.length; i++) {
    const a = anchor(...pts[i - 1]),
      b = anchor(...pts[i]);
    const sh = s.shapes.connect(a.shape, b.shape, {
      kind: 'straight',
      fromSide: a.side,
      toSide: b.side,
      line: { fill: color, width },
      ...(arrow && i === pts.length - 1
        ? { tail: { type: 'triangle', width: 'med', length: 'med' } }
        : {})
    });
    sh.name = name + ' ' + i;
    sh.bringToFront();
    connectorCount++;
  }
}

text('页面标题', '灵玑 OS 开发与执行架构', 65, 35, 2000, 70, 48, C.ink, true, 'none', 'left');

// Top: development inputs and the whole application layer.
rect('研发输入区域', 65, 135, 1070, 110, C.amberBg, C.amberLine);
text('研发输入标题', '研发输入', 85, 143, 1030, 32, 28, C.amber);
['用户需求', '能力缺口', '存量业务系统', '运行反馈'].forEach((v, i) =>
  card('研发输入 ' + v, v, 92 + i * 258, 184, 240, 48, 'amber', 28)
);
rect('通用应用区域', 1320, 135, 1175, 110, C.greenBg, C.greenLine);
text('通用应用标题', '通用智能体应用', 1340, 143, 1135, 32, 30, C.green);
['MiClaw', 'CoClaw', 'OpenClaw', '自建 / 外部 Agent', '……'].forEach((v, i) => {
  const widths = [180, 180, 180, 335, 156],
    xs = [1345, 1538, 1731, 1924, 2272];
  card('通用应用 ' + v, v, xs[i], 184, widths[i], 48, 'green', 27);
});

// Both responsibility domains remain inside Lingji OS.
rect('灵玑 OS 边界', 40, 296, 2480, 1413, 'none', C.amberLine, {
  dashed: true,
  radius: 0,
  lineWidth: 2
});
rect('开发运行时区域', 65, 315, 1070, 1375, C.amberBg, C.amberLine);
rect('执行运行时区域', 1320, 315, 1175, 1375, C.blueBg, C.blueLine);
text('开发运行时标题', '开发运行时', 85, 332, 1030, 48, 39, C.amber);
text('开发运行时英文', 'Agent Dev Runtime', 85, 380, 1030, 32, 28, C.amber, false);
text('执行运行时标题', '执行运行时', 1340, 332, 1135, 48, 39, C.blue);
text('执行运行时英文', 'Agent Run Runtime', 1340, 380, 1135, 32, 28, C.blue, false);

card('需求与契约', '需求与契约', 92, 435, 497, 70, 'amber', 31);
card('资产发现与复用', '资产发现与复用', 612, 435, 497, 70, 'amber', 31);
card('研发 Agent', '研发 Agent\n基于灵玑 OS Harness', 92, 550, 1017, 108, 'amber', 34, C.amberHead);

// Interface and Harness on the execution side.
rect('应用接口区域', 1350, 435, 1115, 70, C.blueHead, C.blueLine);
text('应用接口标题', '应用接口', 1364, 443, 160, 54, 29, C.blue);
card('AtomUI 交互接口', 'AtomUI', 1537, 444, 163, 52, 'blue', 27);
card('Agent-UI 交互接口', 'Agent-UI', 1712, 444, 163, 52, 'blue', 27);
card('资源接口', '任务与资源', 1887, 444, 285, 52, 'blue', 28);
card('管理接口', '身份与观测', 2184, 444, 266, 52, 'blue', 28);
rect('Harness 框架', 1350, 550, 1115, 108, C.blueHead, C.blueLine);
text('Harness 名称', '灵玑 OS Harness', 1370, 556, 1075, 43, 35, C.blue);
['规划决策', '上下文策略', '工具选择', '协作编排', '恢复语义'].forEach((v, i) =>
  text('Harness ' + v, v, 1370 + i * 215, 604, 215, 37, 27, C.ink)
);

const devSteps = ['设计与规划', '生成与编译', '调试与验证', '反馈与修复'];
devSteps.forEach((v, i) => card('研发活动 ' + v, v, 92 + i * 258, 710, 243, 80, 'amber', 29));
rect('能力转化引擎', 92, 835, 1017, 110, C.amberHead, C.amberLine);
text('能力转化标题', '能力转化引擎', 110, 844, 316, 44, 32, C.amber);
text('能力转化产品', '织语 / 开物', 110, 891, 316, 38, 28, C.amber, false);
card('静态编译', '静态编译', 457, 858, 294, 62, 'amber', 32);
card('动态编译', '动态编译', 776, 858, 307, 62, 'amber', 32);

text('研发产物标题', 'Agentic Created 产物', 92, 987, 1017, 45, 34, C.amber);
const artifactLabels = [
  'Agent',
  'Skill',
  'Plugin',
  'Workflow',
  '工具与连接器',
  '上下文与记忆',
  'UI 与应用',
  '知识与数据',
  '评测资产',
  '环境与部署',
  '治理与运维',
  '平台扩展'
];
artifactLabels.forEach((v, i) =>
  card(
    '产物 ' + v,
    v,
    92 + (i % 4) * 258,
    1060 + Math.floor(i / 4) * 90,
    243,
    70,
    i < 4 ? 'amber' : i < 8 ? 'purple' : 'gray',
    29
  )
);
text('产物契约标题', '产物契约', 92, 1332, 1017, 36, 28, C.amber);
['版本与依赖', '来源与归属', '权限需求', '验证证据'].forEach((v, i) =>
  card('契约 ' + v, v, 92 + i * 258, 1378, 243, 55, 'amber', 27, C.amberHead)
);
card('开发候选产物', '可复用组件与资源', 92, 1470, 1017, 80, 'amber', 35, C.amberHead);
card('任务交付物', '任务交付物', 92, 1620, 440, 56, 'purple', 29);
card('工作区交付', '工作区交付', 680, 1620, 429, 56, 'purple', 29);

// Agent-related services first, OS-related services lower down.
const svc = [
  ['任务与状态', '消息与协议'],
  ['组件与依赖', '模型与技能'],
  ['记忆与资产', '身份与授权'],
  ['沙箱与环境', '设备与资源'],
  ['凭据与保护', '审计与观测']
];
svc.forEach((row, r) =>
  row.forEach((v, c) =>
    card(
      '执行服务 ' + v,
      v,
      1350 + c * 375,
      710 + r * 90,
      350,
      80,
      r === 2 ? 'purple' : r >= 3 ? 'gray' : 'blue',
      30
    )
  )
);
// Native protocol label is separate from the internal service labels.
text('协议名称', 'A2A / MCP / ACP', 1725, 680, 350, 26, 24, C.blue, false);

card('组件注册与版本管理', '组件注册与版本管理', 1350, 1190, 725, 80, 'blue', 32, C.blueHead);
card('组件与资源验证', '组件与资源验证', 1350, 1330, 725, 80, 'blue', 32);
card(
  '候选组件与资源',
  '候选 Agent / Plugin / Workflow\n候选资源与平台扩展',
  1350,
  1470,
  725,
  80,
  'blue',
  29
);

rect('Skill Hub 与评测区域', 2110, 710, 355, 860, C.greenBg, C.greenLine);
text('Skill Hub 与评测标题', 'Skill Hub 与评测', 2120, 730, 335, 48, 30, C.green);
text('内部技能发现标签', '内部发现', 2122, 776, 147, 38, 25, C.blue);
text('应用技能服务标签', '应用服务', 2298, 776, 147, 38, 25, C.blue);
card('Skill Hub', 'Skill Hub', 2130, 865, 315, 90, 'green', 35);
card('Skill 评测平台', 'Skill 评测平台', 2130, 1175, 315, 90, 'green', 31);
card('候选 Skill', '候选 Skill', 2130, 1470, 315, 80, 'green', 32);
// Port stems and standard provided-interface circles.
route(
  '内部发现接口杆',
  [
    [2200, 865],
    [2200, 827]
  ],
  C.blue,
  false,
  2.3
);
dot('内部发现接口', 2200, 819, 8);
route(
  '应用技能接口杆',
  [
    [2375, 865],
    [2375, 827]
  ],
  C.blue,
  false,
  2.3
);
dot('应用技能服务接口', 2375, 819, 8);

rect('操作系统适配', 1350, 1620, 1115, 56, C.grayBg, C.grayLine);
text('操作系统适配标题', '操作系统适配', 1368, 1627, 230, 42, 28, C.gray);
['Android', 'Linux', 'Windows', 'macOS'].forEach((v, i) =>
  text('系统 ' + v, v, 1610 + i * 205, 1627, 205, 42, 28, C.ink)
);

rect('传统 OS', 65, 1760, 2430, 70, C.grayBg, C.grayLine);
text('传统 OS 标题', '传统 OS', 88, 1772, 310, 45, 32, C.gray);
['进程与内存', '文件与存储', '网络与 IPC', '设备与权限'].forEach((v, i) =>
  text('底层 ' + v, v, 455 + i * 490, 1772, 455, 45, 30, C.ink)
);

// Explicit relations, with labels on the lines.
route(
  '输入到开发',
  [
    [600, 245],
    [600, 315]
  ],
  C.amber,
  true
);
text('研发任务连线标签', '研发任务', 640, 250, 200, 40, 28, C.amber, false, '#FFFFFF');
route(
  '运行研发 Agent',
  [
    [1109, 604],
    [1350, 604]
  ],
  C.blue,
  true,
  3.2
);
text('研发执行连线标签', '研发与调试', 1148, 560, 166, 38, 28, C.blue, false, '#FFFFFF');
route(
  '调试结果返回',
  [
    [1350, 750],
    [1109, 750]
  ],
  C.blue,
  true,
  3.2
);
text('结果返回连线标签', '状态与结果', 1148, 706, 166, 38, 28, C.blue, false, '#FFFFFF');
route(
  '提交可复用产物',
  [
    [1109, 1510],
    [1350, 1510]
  ],
  C.amber,
  true,
  3.2
);
text('候选提交连线标签', '提交候选', 1148, 1464, 166, 40, 28, C.amber, false, '#FFFFFF');
route(
  '提交技能产物',
  [
    [1218, 1510],
    [1218, 1594],
    [2287.5, 1594],
    [2287.5, 1550]
  ],
  C.green,
  true,
  2.6
);
text('Skill 分支标签', 'Skill', 1932, 1557, 132, 36, 28, C.green, false, C.blueBg);
route(
  '组件提交验证',
  [
    [1712.5, 1470],
    [1712.5, 1410]
  ],
  C.blue,
  true
);
text('组件验证连线标签', '提交验证', 1760, 1420, 190, 38, 26, C.blue, false, C.blueBg);
route(
  '组件发布',
  [
    [1712.5, 1330],
    [1712.5, 1270]
  ],
  C.blue,
  true
);
text('组件发布连线标签', '通过后发布', 1760, 1280, 210, 38, 26, C.blue, false, C.blueBg);
route(
  '组件装载',
  [
    [1712.5, 1190],
    [1712.5, 840],
    [1700, 840]
  ],
  C.blue,
  true,
  2.5
);
text('组件装载标签', '组件装载', 1480, 1151, 220, 34, 26, C.blue, false, C.blueBg);
route(
  'Skill 评测',
  [
    [2287.5, 1470],
    [2287.5, 1265]
  ],
  C.green,
  true,
  2.8
);
text('Skill 评测连线标签', '提交评测', 2303, 1350, 139, 36, 26, C.green, false, C.greenBg);
route(
  'Skill 发布',
  [
    [2287.5, 1175],
    [2287.5, 955]
  ],
  C.green,
  true,
  2.8
);
text('Skill 发布连线标签', '通过后发布', 2300, 1041, 150, 42, 25, C.green, false, C.greenBg);
route(
  '技能发现到内部',
  [
    [2192, 819],
    [2096, 819],
    [2096, 840],
    [2075, 840]
  ],
  C.blue,
  true,
  2.4
);
route(
  'Hub 到通用应用',
  [
    [2383, 819],
    [2537, 819],
    [2537, 276],
    [2110, 276],
    [2110, 245]
  ],
  C.blue,
  true,
  2.5
);
text('Hub 应用连接标签', '技能服务', 2212, 249, 185, 32, 25, C.blue, false, '#FFFFFF');
route(
  '应用接口杆',
  [
    [1350, 470],
    [1281, 470]
  ],
  C.blue,
  false,
  2.5
);
dot('统一应用接口', 1273, 470, 8);
route(
  '应用接口到通用应用',
  [
    [1273, 462],
    [1273, 267],
    [1690, 267],
    [1690, 245]
  ],
  C.blue,
  true,
  2.5
);
text('应用连接标签', '应用接口', 1362, 248, 173, 33, 25, C.blue, false, '#FFFFFF');
route(
  '任务交付到工作区',
  [
    [532, 1648],
    [680, 1648]
  ],
  C.purple,
  true,
  2.5
);
text('工作区交付标签', '交付', 548, 1613, 114, 31, 25, C.purple, false, C.amberBg);
route(
  '资源管理到宿主',
  [
    [1907.5, 1676],
    [1907.5, 1760]
  ],
  C.gray,
  true,
  2.8
);
text('资源管理连线标签', '资源管理', 1950, 1715, 180, 35, 27, C.gray, false, '#FFFFFF');

// Additional capability-flow arrows are kept local to the development domain.
route(
  '规划到研发',
  [
    [340.5, 505],
    [340.5, 550]
  ],
  C.amber,
  true,
  2.2
);
route(
  '复用到研发',
  [
    [860.5, 505],
    [860.5, 550]
  ],
  C.amber,
  true,
  2.2
);
route(
  '研发到活动主干',
  [
    [600.5, 658],
    [600.5, 685]
  ],
  C.amber,
  false,
  2.2
);
route(
  '研发活动总线',
  [
    [213.5, 685],
    [987.5, 685]
  ],
  C.amber,
  false,
  2.2
);
[213.5, 471.5, 729.5, 987.5].forEach((x, i) =>
  route(
    '研发活动分支 ' + i,
    [
      [x, 685],
      [x, 710]
    ],
    C.amber,
    true,
    2.2
  )
);
route(
  '直接生成产物',
  [
    [471.5, 790],
    [471.5, 813],
    [78, 813],
    [78, 1009],
    [92, 1009]
  ],
  C.amber,
  true,
  2.2
);
route(
  '能力转化生成产物',
  [
    [600.5, 945],
    [600.5, 987]
  ],
  C.amber,
  true,
  2.2
);

s.speakerNotes.textFrame.setText(
  [
    '设计依据：2026-10-09 用户确认的灵玑 OS 开发与执行运行时方向。',
    '开发运行时由智能体实际研发 Agent、Plugin、Skill、Workflow，以及上下文、知识、UI、评测、环境、治理和平台扩展等产物。能力转化引擎包含织语、开物等静态和动态编译路径。',
    '研发 Agent 基于灵玑 OS Harness 构建，其真实执行、调试和验证均由执行运行时承载。图中左右表示职责域，不要求独立进程或独立部署。',
    'Skill 的发布顺序为候选 Skill、Skill 评测平台、Skill Hub。Hub 分别提供内部技能发现和面向整个通用智能体应用层的技能服务。其他组件使用组件与资源验证、注册和版本管理。任务交付物可以直接交付工作区。',
    '现有组件的执行绑定不因候选发布而静默切换。运行事实与审计记录由执行运行时记录。A2A 用于智能体通信，MCP 用于工具与资源接入，ACP 在此指 Agent Communication Protocol 兼容。',
    '产物分类属于架构设计范围，不代表所有类型已实现。第一张保留原架构细节，第二张展开开发与执行关系。',
    '本地设计文档：docs/plans/2026-10-09-lingji-os-agentic-creation-design.md；docs/plans/2026-10-09-lingji-os-dev-execution-runtime-adr.md。',
    '参考：https://www.anthropic.com/engineering/writing-tools-for-agents；https://modelcontextprotocol.io/docs/2026-07-28/learn/server-concepts；https://a2a-protocol.org/latest/topics/what-is-a2a/。'
  ].join('\n')
);
await fs.writeFile(
  path.join(BUILD, 'font-policy.json'),
  JSON.stringify({
    basis: 'reference',
    families: [FONT],
    referencePath: path.join(path.dirname(BUILD.slice(0, -1)), 'pptx', '灵玑OS-架构图-v23.pptx')
  })
);
await fs.writeFile(
  path.join(BUILD, 'native-manifest.json'),
  JSON.stringify({ shapes: shapes.map(({ shape, ...q }) => q), texts, connectorCount }, null, 2)
);
await fs.writeFile(path.join(BUILD, 'new-page.json'), JSON.stringify(p.toProto()));
await (await PresentationFile.exportPptx(p)).save(path.join(BUILD, 'new-page.pptx'));
await fs.writeFile(
  path.join(BUILD, 'new-page.png'),
  new Uint8Array(await (await p.export({ slide: s, format: 'png', scale: 0.75 })).arrayBuffer())
);
await fs.writeFile(
  path.join(BUILD, 'new-page.layout.json'),
  await (await s.export({ format: 'layout' })).text()
);
console.log(JSON.stringify({ shapes: shapes.length, texts: texts.length, connectorCount }));
