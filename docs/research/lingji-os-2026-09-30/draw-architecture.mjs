import fs from 'node:fs/promises';
const root = new URL('./', import.meta.url);
const C = {
  ink: '#172f38',
  muted: '#526871',
  line: '#cbd6d8',
  paper: '#f6f7f3',
  white: '#ffffff',
  teal: '#086c70',
  tealLight: '#e5f3f0',
  gold: '#996218',
  goldLight: '#faf0dc',
  blue: '#355d90',
  blueLight: '#eaf0f8',
  purple: '#69538a',
  purpleLight: '#f0edf6'
};
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
let svg = [],
  serial = 0;
const rect = (x, y, w, h, fill = C.white, stroke = C.line, r = 14, extra = '') =>
  svg.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2" ${extra}/>`
  );
const txt = (x, y, s, size = 26, fill = C.ink, weight = 400, extra = '') =>
  svg.push(
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" ${extra}>${esc(s)}</text>`
  );
const line = (x1, y1, x2, y2, color = C.teal, width = 3, extra = '') =>
  svg.push(
    `<path d="M${x1} ${y1} L${x2} ${y2}" fill="none" stroke="${color}" stroke-width="${width}" ${extra}/>`
  );
function wrap(s, width, size) {
  const out = [];
  let l = '',
    v = 0;
  for (const ch of s) {
    const cw = /[\u0000-\u00ff]/.test(ch) ? size * 0.54 : size;
    if (v + cw > width && l) {
      out.push(l);
      l = '';
      v = 0;
    }
    l += ch;
    v += cw;
  }
  if (l) out.push(l);
  return out;
}
function card(
  x,
  y,
  w,
  h,
  title,
  lines,
  { fill = C.white, accent = C.teal, foot = '', size = 24 } = {}
) {
  const id = 'box-' + ++serial;
  svg.push(`<g id="${id}" data-box="${x},${y},${w},${h}">`);
  rect(x, y, w, h, fill, C.line, 12);
  rect(x + 18, y + 20, 5, 27, accent, accent, 2);
  txt(x + 36, y + 43, title, 28, C.ink, 600);
  const leading = size >= 25 ? 38 : 32;
  let yy = y + 83;
  for (const raw of lines) {
    for (const l of wrap(raw, w - 40, size)) {
      txt(x + 20, yy, l, size, C.muted);
      yy += leading;
    }
  }
  if (foot) txt(x + 20, y + h - 18, foot, 20, accent, 500);
  svg.push('</g>');
  if (yy - leading + size * 0.3 > y + h - (foot ? 26 : 5))
    console.log('CHECK vertical', title, yy, y + h);
}
function start(w, h, title, desc) {
  svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="title desc"><title id="title">${esc(title)}</title><desc id="desc">${esc(desc)}</desc><defs><pattern id="down-hatch" width="18" height="18" patternUnits="userSpaceOnUse"><path d="M-4 18 L18 -4 M14 22 L22 14" stroke="#086c70" opacity=".10" stroke-width="2"/></pattern><pattern id="up-hatch" width="18" height="18" patternUnits="userSpaceOnUse"><path d="M-4 0 L18 22 M14 -4 L22 4" stroke="#996218" opacity=".12" stroke-width="2"/></pattern><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="${C.teal}"/></marker><marker id="gold-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="${C.gold}"/></marker></defs><g font-family="'PingFang SC','Noto Sans CJK SC','Microsoft YaHei',sans-serif"><rect width="100%" height="100%" fill="${C.paper}"/>`
  ];
}
async function save(name) {
  svg.push('</g></svg>');
  await fs.writeFile(new URL(name, root), svg.join('\n'));
}

start(
  3200,
  3440,
  '灵玑 OS · 开放智能体操作系统全景',
  '根据用户手绘图扩展。保留 Harness 共性能力下沉、传统 OS 资源能力上提两个重叠带；虚线表示 Agent OS 责任范围。展示应用、智能体策略、五组核心服务、治理、评价、基础设施和目标到成果的工作闭环。全部为目标架构，参考生态不表示已接入。'
);
txt(70, 102, '灵玑 OS', 76, C.ink, 650);
txt(425, 102, '开放智能体操作系统', 57, C.ink, 500);
txt(72, 159, '向上承接 Agent 应用与 Harness，向下组织模型、工具、数据与执行资源', 31, C.muted);
txt(3128, 79, 'ARCHITECTURE ATLAS  /  2026.09.30', 23, C.teal, 600, 'text-anchor="end"');
txt(
  3128,
  120,
  '目标架构 · 依据手绘图扩展 · 53 个官方仓库研究',
  23,
  C.muted,
  400,
  'text-anchor="end"'
);
line(70, 182, 3130, 182, C.line, 2);

// Application plane: intentionally outside the Agent OS responsibility boundary.
const apps = [
  ['研究与知识工作', ['调研 · 证据 · 报告', '知识检索与持续研究']],
  ['软件工程', ['需求 · 代码 · 测试', '仓库、环境与交付物']],
  ['文档与数据', ['文档 · 表格 · 演示', '分析、图表与可编辑成果']],
  ['业务运营', ['会议 · 流程 · 事项', '连接业务系统与人工审阅']],
  ['行业 Agent 应用', ['教育 · 科研 · 企业服务', '领域知识、规则与验收']]
];
txt(100, 228, '01  AGENT APPLICATIONS', 23, C.muted, 600);
apps.forEach((a, i) =>
  card(100 + i * 606, 250, 582, 142, a[0], a[1], { size: 23, accent: C.blue })
);
line(1172, 400, 1172, 430, C.teal, 2, 'marker-end="url(#arrow)"');
line(1204, 430, 1204, 400, C.teal, 2, 'marker-end="url(#arrow)"');
txt(1235, 420, '目标 / 输入 ↓     成果 / 事件 ↑', 22, C.teal);

rect(100, 440, 2180, 382, C.white, C.blue, 16);
txt(132, 490, '02  AGENT HARNESS / FRAMEWORK', 33, C.blue, 650);
txt(
  132,
  533,
  '应用专属策略：角色与提示词 · 模型循环 · 任务规划 · 专业编排 · 领域评价 · 交互风格',
  27,
  C.ink
);
txt(
  132,
  575,
  'SDK / 图编排：LangGraph · MAF · ADK · Pydantic AI · CrewAI · AgentScope · Mastra · AG2',
  23,
  C.muted
);
txt(
  132,
  610,
  'Harness / 产品：Deep Agents · Codex · DSH · OpenHands · OpenClaw · Letta · Hermes · DeerFlow',
  23,
  C.muted
);

// Dashed Agent OS boundary overlaps the bottom of Harness and the top of the traditional OS box.
rect(60, 642, 3080, 1998, 'none', C.teal, 22, 'stroke-dasharray="17 11" stroke-width="3"');
rect(100, 650, 2180, 172, C.tealLight, C.teal, 12);
rect(100, 650, 2180, 172, 'url(#down-hatch)', 'none', 12);
txt(132, 694, 'A  从 Harness 下沉：把重复机制变为共享系统服务', 31, C.teal, 650);
txt(
  132,
  740,
  '会话与输入事实   /   持久运行与控制   /   上下文和记忆   /   工具与协议接入   /   成本与轨迹',
  27,
  C.ink
);
txt(
  132,
  785,
  '下沉的是通用契约与治理；任务策略仍可保留在上层。框架通过受控 adapter 接入，按边界确认结果。',
  25,
  C.muted
);
line(1188, 828, 1188, 855, C.teal, 4, 'marker-end="url(#arrow)"');

rect(2330, 440, 770, 382, C.ink, C.ink, 16);
txt(2364, 494, '一张图的核心判断', 32, '#ffffff', 600);
txt(2364, 545, '共性机制向下沉，资源能力向上提。', 31, '#ffffff', 500);
txt(2364, 592, '在中间形成稳定的 Agent 系统服务。', 29, '#d7e7e7');
txt(2364, 642, '用户价值：工作持续 · 执行可信', 28, '#d7e7e7');
txt(2364, 686, '成果积累 · 能力开放', 28, '#d7e7e7');
line(2366, 718, 3064, 718, '#47616a', 2);
txt(2364, 754, '青色斜纹 = 下沉     琥珀斜纹 = 上提', 23, '#d7e7e7');
txt(2364, 793, '虚线 = Agent OS 责任边界，非进程隔离边界', 22, '#d7e7e7');

txt(104, 882, '灵玑 Agent OS', 42, C.teal, 650);
txt(520, 881, '统一工作身份、执行事实、能力契约与成果关系', 28, C.muted);
txt(2310, 880, '贯穿所有服务 →', 24, C.teal, 500);

const rows = [
  {
    y: 907,
    h: 232,
    id: '03',
    title: '持续工作与成果',
    en: 'WORK & SESSION',
    color: C.blue,
    fill: C.blueLight,
    cards: [
      [
        '工作入口与空间',
        ['桌面 / Web / 移动 / IM', '语音、多模态、API / CLI / IDE', '统一入口与工作空间']
      ],
      [
        'Session 工作主线',
        ['输入、目标、约束与验收', 'followup / steer / inject', '暂停、等待、继续与停止']
      ],
      [
        '人机参与与协同',
        ['参与者、委托、指派与审阅', '子任务预算与权限继承', '共享进展、原位反馈与接手']
      ],
      [
        '产物与动态界面',
        ['文档 / 表格 / 代码 / 设计', '可编辑版本、引用与交付校验', '白名单 Surface 与动作契约']
      ]
    ]
  },
  {
    y: 1163,
    h: 278,
    id: '04',
    title: '可靠执行内核',
    en: 'AGENT OS RUNTIME',
    color: C.teal,
    fill: C.tealLight,
    cards: [
      [
        '调度与有界编排',
        [
          '单 Agent / DAG / 多 Agent',
          '同会话主线串行，跨会话并发',
          '事件唤醒、资源冲突与背压',
          '子任务额度、时限与公平性'
        ]
      ],
      [
        '准入与执行管线',
        [
          '精确能力绑定、版本 pin',
          '输入校验 → 授权 → 预算',
          '持久 intent → 派发 → receipt',
          '所有调用共用一条治理路径'
        ]
      ],
      [
        '持久事实与恢复',
        [
          'Run / Step / Call / Attempt',
          '事务、outbox、checkpoint',
          'lease / fence、接管与对账',
          'unknown 显式保留，幂等重试'
        ]
      ],
      [
        '生命周期与控制',
        [
          '实时补充、问题、人工批准',
          '取消传播、stopEpoch、超时',
          '恢复 / 分支 / 补偿 / 终态',
          '外部效果不随回放自动撤销'
        ]
      ]
    ]
  },
  {
    y: 1465,
    h: 232,
    id: '05',
    title: '上下文与数据',
    en: 'CONTEXT & MEMORY',
    color: C.blue,
    fill: C.blueLight,
    cards: [
      [
        '知识与检索',
        ['连接 / 解析 / 切片 / 索引', '混合检索、重排、引用溯源', '多模态、时效与 ACL 过滤']
      ],
      [
        '请求上下文工程',
        ['实际读取版本与权限快照', '工具按需发现、预算与缓存', '摘要 / 压缩 / 文件卸载']
      ],
      [
        '多层记忆与经验',
        ['工作记忆、长期偏好、经验', '时态关系、来源与冲突处理', '可查、可改、可删、可回滚']
      ],
      [
        '事实与成果存储',
        ['执行账本 ≠ 摘要 ≠ 记忆', '产物版本、来源依赖与血缘', '索引 / 缓存由事实派生']
      ]
    ]
  },
  {
    y: 1721,
    h: 232,
    id: '06',
    title: '能力与开放生态',
    en: 'CAPABILITIES',
    color: C.purple,
    fill: C.purpleLight,
    cards: [
      [
        'Cordis 插件装配',
        ['服务贡献、作用域与依赖', 'Profile / generation / dispose', '发布闭包、升级与回滚']
      ],
      [
        '技能、工具与应用',
        ['Skill：版本化指导与模板', 'Tool：schema、效果与回执', '发现 → 安装 → 绑定 → 授权']
      ],
      [
        '协议与专业 Agent',
        ['MCP：工具、资源与提示', 'A2A：独立 Agent 服务委托', 'ACP：编辑器与编程 Agent']
      ],
      [
        '工作生态与界面',
        ['企业连接器、业务 API / SaaS', 'AG-UI：前端事件适配', 'A2UI：声明式界面候选']
      ]
    ]
  },
  {
    y: 1977,
    h: 232,
    id: '07',
    title: '模型与执行资源',
    en: 'RESOURCE FABRIC',
    color: C.gold,
    fill: C.goldLight,
    cards: [
      [
        '模型网关',
        ['多厂商 / 开源权重 / 本地', '路由、fallback、缓存与限流', '凭据隔离、成本归属与预算']
      ],
      [
        '实际执行环境',
        ['进程 / 容器 / microVM', '代码、浏览器、桌面操作', '网络出口、文件范围与销毁']
      ],
      [
        '设备与部署拓扑',
        ['本机 / 远端 worker / 云', '设备能力、在线状态与租约', '会话接续、产物同步与冲突']
      ],
      [
        '持久化与资源运维',
        ['PostgreSQL / 对象存储', '向量 / 全文 / 图索引按需', '备份、配额、健康与容量']
      ]
    ]
  }
];
for (const r of rows) {
  rect(100, r.y, 2180, r.h, r.fill, 'none', 14);
  txt(126, r.y + 48, r.id, 28, r.color, 600);
  txt(126, r.y + 99, r.title, 30, C.ink, 600);
  txt(126, r.y + 136, r.en, 19, r.color, 500);
  const cy = r.y + 18,
    ch = r.h - 36;
  r.cards.forEach((c, i) =>
    card(375 + i * 469, cy, 449, ch, c[0], c[1], { accent: r.color, size: 23 })
  );
}
// Structural dependency spine; the work sequence is specified separately below.
for (const [y1, y2] of [
  [1139, 1163],
  [1441, 1465],
  [1697, 1721],
  [1953, 1977]
])
  line(1188, y1, 1188, y2, C.line, 3);

rect(2330, 907, 770, 626, C.white, C.teal, 16);
txt(2362, 955, 'G  身份、安全与组织治理', 34, C.teal, 650);
const gov = [
  ['身份与数据边界', '人 / Agent / 服务 / 设备；租户、团队与 ACL'],
  ['授权与委托链', '最小权限、原位审批、撤权；子任务不扩大权限'],
  ['凭据与执行隔离', '密钥代理、网络出口、文件范围；不向模型暴露凭据'],
  ['可信输入与供应链', '提示注入防护、来源标记、插件签名与版本 pin'],
  ['组织治理与数据生命周期', '策略、审计、留存、删除、驻留与可导出'],
  ['副作用与责任', '操作人、实施版本、intent/receipt 与补偿规则']
];
gov.forEach(([t, d], i) => {
  const yy = 1008 + i * 82;
  txt(2364, yy, t, 27, C.ink, 600);
  txt(2364, yy + 34, d, 23, C.muted);
  if (i < 5) line(2362, yy + 52, 3067, yy + 52, C.line, 1);
});
rect(2330, 1557, 770, 652, C.white, C.purple, 16);
txt(2362, 1605, 'E  可观测、评价与受控演进', 34, C.purple, 650);
const ev = [
  ['运行可观测', 'trace、事件、成本、时延、失败与用户干预'],
  ['成果质量与安全评价', '任务成功、引用、格式、实际回执、权限边界'],
  ['故障回放与调试', '输入 / 模型 / 工具 / 产物版本；复现与对账'],
  ['经验形成候选', '轨迹 → 记忆 / 技能 / 策略；保持来源和权限'],
  ['验证后发布', '留出评测 → 对照实验 → 灰度 → 监测 → 回滚'],
  ['前沿能力分级落地', '长期自治、上下文图、GenUI、电脑操作、模型路由']
];
ev.forEach(([t, d], i) => {
  const yy = 1658 + i * 83;
  txt(2364, yy, t, 27, C.ink, 600);
  txt(2364, yy + 34, d, 23, C.muted);
  if (i < 5) line(2362, yy + 53, 3067, yy + 53, C.line, 1);
});

txt(
  104,
  2251,
  '系统接口：输入与事件 · 能力发现与调用 · 上下文读取 · 执行控制 · 产物交付 · 身份与策略',
  27,
  C.teal,
  500
);
txt(
  104,
  2289,
  '本地单一执行权威；远端按责任边界对账。可组合能力不等于任意框架已兼容。',
  24,
  C.muted
);

rect(100, 2320, 3000, 610, C.white, C.gold, 16);
rect(100, 2320, 3000, 295, C.goldLight, C.gold, 16);
rect(100, 2320, 3000, 295, 'url(#up-hatch)', 'none', 16);
txt(132, 2368, 'B  从传统 OS 上提：将资源原语翻译为 Agent 的工作语义', 34, C.gold, 650);
txt(
  132,
  2408,
  '复用操作系统与云能力，通过 adapter 增加工作身份、授权、版本和恢复契约',
  25,
  C.muted
);
const lifts = [
  ['进程 / 线程 → 执行', ['Run 生命周期、调度与租约', '取消传播、资源限额、环境隔离']],
  ['文件系统 → 成果', ['工作空间、文件与产物版本', '来源、依赖、共享与交付']],
  ['用户 / 权限 → 主体', ['用户、Agent、服务和设备身份', '委托授权、审计与撤权']],
  ['内存 / 存储 → 状态', ['上下文预算、记忆与持久事实', '检查点、缓存与生命周期']],
  ['网络 / IPC → 能力', ['工具、Agent、模型与设备连接', '协议网关、凭据与出口策略']]
];
lifts.forEach((a, i) =>
  card(130 + i * 593, 2440, 568, 145, a[0], a[1], { accent: C.gold, size: 23 })
);
line(1600, 2672, 1600, 2633, C.gold, 4, 'marker-end="url(#gold-arrow)"');
txt(132, 2680, '08  TRADITIONAL OS / CLOUD / DEVICES', 29, C.gold, 600);
const infra = [
  ['操作系统与设备', ['Linux · macOS · Windows', 'CPU / GPU / 文件 / 网络 / 设备']],
  ['执行与云基础设施', ['容器 · Kubernetes · VM / microVM', '本机、私有云、公有云与远端主机']],
  ['保留原系统责任', ['进程隔离、驱动、内存、网络栈', '灵玑提供 Agent 语义与控制契约']]
];
infra.forEach((a, i) =>
  card(130 + i * 990, 2715, 962, 155, a[0], a[1], { accent: C.gold, size: 25 })
);
txt(
  132,
  2905,
  '上提是语义抽象与服务封装；既有 OS 内核、调度器和设备驱动仍承担其原有职责。',
  24,
  C.muted
);

// End-to-end lifecycle: concrete arrows distinguish this from a capability inventory.
rect(100, 2970, 3000, 268, C.ink, C.ink, 16);
txt(132, 3019, '工作闭环  /  一个目标，一条工作主线，持续产生可用成果', 32, '#ffffff', 600);
const steps = [
  '目标与验收',
  '上下文',
  '计划 / 策略',
  '授权与预算',
  '执行与回执',
  '验证成果',
  '交付与接续',
  '经验候选'
];
steps.forEach((s, i) => {
  const x = 132 + i * 371;
  rect(x, 3050, 337, 76, '#294650', '#577279', 10);
  txt(x + 168.5, 3099, s, 28, '#ffffff', 500, 'text-anchor="middle"');
  if (i < 7) line(x + 343, 3088, x + 362, 3088, '#bcd8d5', 3, 'marker-end="url(#arrow)"');
});
txt(
  132,
  3173,
  '验证不通过 → 有界修订     授权不足 → 等待人     状态不确定 → 查询/对账     用户停止 → 终止续行',
  26,
  '#d7e7e7'
);
txt(
  132,
  3215,
  '经验候选经评测与版本发布后再用于后续工作；记忆写入不等于模型训练，回放不等于撤销外部效果。',
  24,
  '#b9cccf'
);

txt(100, 3291, '研究参照', 25, C.teal, 600);
txt(
  260,
  3291,
  '内核 / 运行：AIOS · Agno · LangGraph · MAF · DSH     上下文：Letta · OpenViking · Mem0 · Graphiti',
  24,
  C.muted
);
txt(
  260,
  3331,
  '环境 / 评价：OpenHands · Agent S · Browser Use · OpenSandbox · E2B · Langfuse · DSPy',
  24,
  C.muted
);
txt(
  100,
  3386,
  '完整比较、维护状态、取舍、原图映射与一手来源：research.md  /  sources-lock.json  /  details-lock.json  /  os-sources-lock.json',
  22,
  C.muted
);
txt(
  3100,
  3419,
  '参考生态 ≠ 已接入  ·  目标架构 ≠ 当前验收状态',
  21,
  C.teal,
  500,
  'text-anchor="end"'
);
await save('lingji-os-architecture.svg');

// A compact, presentation-friendly narrative faithful to the same boundaries.
serial = 0;
start(
  2000,
  1570,
  '灵玑 OS · 双向汇聚的 Agent OS',
  '原图叙事重绘：Harness 共性下沉、传统 OS 能力上提，形成面向持续工作与可信交付的 Agent OS。'
);
txt(65, 92, '灵玑 OS', 62, C.ink, 650);
txt(358, 92, '智能体时代的工作与运行底座', 43, C.ink, 500);
txt(65, 145, '把目标交给灵玑，让工作持续推进，让成果持续积累。', 29, C.muted);
rect(130, 194, 1360, 107, C.blueLight, C.blue, 12);
txt(165, 238, 'AGENT APPLICATIONS', 23, C.blue, 600);
txt(165, 280, '研究 · 编程 · 文档与数据 · 业务运营 · 行业智能体', 31, C.ink, 500);
line(784, 307, 784, 342, C.teal, 2, 'marker-end="url(#arrow)"');
line(816, 342, 816, 307, C.teal, 2, 'marker-end="url(#arrow)"');
rect(130, 350, 1360, 265, C.white, C.blue, 14);
txt(165, 398, 'Agent Harness / Framework / Context', 33, C.blue, 600);
txt(165, 446, '保留应用专属策略：角色、提示词、计划、图编排与领域评价', 27, C.ink);
rect(80, 496, 1850, 778, 'none', C.teal, 19, 'stroke-dasharray="14 10"');
rect(130, 508, 1360, 107, C.tealLight, C.teal, 10);
rect(130, 508, 1360, 107, 'url(#down-hatch)', 'none', 10);
txt(165, 549, '↓ 共性下沉', 29, C.teal, 650);
txt(165, 589, '会话事实 · 执行控制 · 上下文服务 · 能力接口 · 成本与轨迹', 27, C.ink);
txt(148, 685, '灵玑 Agent OS', 44, C.teal, 650);
txt(148, 729, '统一工作身份、执行事实、资源契约与成果关系', 29, C.muted);
const core = [
  ['持续工作', ['Session · 目标 · 参与者', '审阅 · 产物 · 工作空间']],
  ['可靠执行', ['调度 · 预算 · 取消 · 恢复', '持久事实 · 回执 · 对账']],
  ['上下文与生态', ['知识 · 记忆 · 插件 · 技能', '模型 / Agent / 工具 adapter']]
];
core.forEach((a, i) =>
  card(130 + i * 460, 769, 440, 172, a[0], a[1], { accent: C.teal, size: 24 })
);
txt(148, 994, '横向贯穿：身份与权限  /  数据与隔离  /  可观测与评价  /  受控演进', 26, C.teal, 500);
rect(130, 1044, 1360, 380, C.white, C.gold, 14);
rect(130, 1044, 1360, 209, C.goldLight, C.gold, 12);
rect(130, 1044, 1360, 209, 'url(#up-hatch)', 'none', 12);
txt(165, 1091, '↑ 资源上提', 29, C.gold, 650);
txt(165, 1140, '进程 → 受控执行    文件 → 版本化成果    权限 → 委托授权', 27, C.ink);
txt(165, 1184, '内存 / 存储 → 上下文与持久状态    网络 / IPC → 受控能力连接', 27, C.ink);
txt(165, 1224, '复用底层原语，增加 Agent 的工作语义与生命周期', 25, C.muted);
txt(165, 1321, 'TRADITIONAL OS / CLOUD / DEVICES', 30, C.gold, 600);
txt(165, 1373, 'Linux · macOS · Windows · 容器 · 云 · 本机与远端设备', 28, C.ink);

rect(1540, 194, 360, 300, C.ink, C.ink, 14);
txt(1568, 242, '定位', 27, '#ffffff', 600);
txt(1568, 291, '开放的 Agent OS', 29, '#ffffff', 600);
['上接应用与 Harness', '下接 OS、云与设备', '中间统一系统服务', '产品呈现为工作 OS'].forEach(
  (s, i) => txt(1568, 337 + i * 39, s, 25, '#d7e7e7')
);
rect(1540, 545, 360, 695, C.white, C.line, 14);
txt(1568, 594, '为什么是这一层', 27, C.teal, 600);
[
  ['工作持续', '跨轮、跨入口、可恢复'],
  ['执行可信', '授权、预算、证据与回执'],
  ['成果积累', '可编辑、可追溯、可接续'],
  ['能力开放', '模型、工具与 Agent 组合']
].forEach(([t, d], i) => {
  let y = 661 + i * 124;
  txt(1568, y, t, 29, C.ink, 600);
  wrap(d, 301, 25).forEach((l, j) => txt(1568, y + 39 + j * 38, l, 25, C.muted));
});
txt(1568, 1179, '虚线：Agent OS 责任边界', 22, C.teal);
txt(1568, 1215, '斜纹：两端汇聚的重叠区域', 22, C.muted);
txt(65, 1490, '目标 → 上下文 → 策略 → 授权 → 执行 → 验证 → 交付 → 经验候选', 30, C.ink, 500);
txt(
  65,
  1542,
  '依据用户手绘图扩展 · 2026-09-30 · 目标定位建议，具体能力以实现和验收为准',
  22,
  C.muted
);
await save('lingji-os-positioning.svg');

const full = await fs.readFile(new URL('lingji-os-architecture.svg', root), 'utf8');
const short = await fs.readFile(new URL('lingji-os-positioning.svg', root), 'utf8');
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>灵玑 OS · 架构与定位</title><style>*{box-sizing:border-box}body{margin:0;background:#e9eeeb;color:#172f38;font:15px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif}header{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:10px;padding:12px 22px;background:#fff;border-bottom:1px solid #cbd6d8;flex-wrap:wrap}strong{font-size:18px;margin-right:15px}button,a{font:inherit;color:inherit;padding:8px 12px;border:1px solid #cbd6d8;background:#fff;border-radius:7px;text-decoration:none;cursor:pointer}button[aria-pressed=true]{background:#086c70;border-color:#086c70;color:#fff}#percent{min-width:45px;color:#526871}main{overflow:auto;padding:18px;min-height:80vh}#art{margin:auto;width:100%;line-height:0}#art svg{display:block;width:100%;height:auto;box-shadow:0 3px 20px #172f3810}.note{margin:0;padding:12px 24px;font-size:13px;color:#526871}button:focus-visible,a:focus-visible{outline:3px solid #996218;outline-offset:2px}@media print{header,.note{display:none}main{padding:0;overflow:visible}#art{width:100%!important}#art svg{box-shadow:none}}</style><header><strong>灵玑 OS</strong><button id="overview" aria-pressed="true">定位叙事图</button><button id="architecture" aria-pressed="false">详细架构总图</button><button id="minus" aria-label="缩小">−</button><button id="fit">适合宽度</button><button id="plus" aria-label="放大">＋</button><span id="percent">100%</span><a id="download" href="lingji-os-positioning.svg" download>下载 SVG</a><a id="png" href="lingji-os-positioning.png" download>下载 PNG</a><a href="research.md">完整研究报告</a><a href="original-sketch.jpg">原始手绘图</a></header><p class="note">目标架构 · 基于 53 个官方仓库与一手文档。虚线为 Agent OS 责任边界；参考生态不表示已完成集成。可切换详图并放大阅读。</p><main><div id="art">${short}</div></main><template id="full">${full}</template><template id="short">${short}</template><script>const art=document.getElementById('art');let zoom=100;let current='overview';function scale(){art.style.width=zoom+'%';document.getElementById('percent').textContent=zoom+'%'}function change(name){current=name;art.innerHTML=document.getElementById(name==='architecture'?'full':'short').innerHTML;document.getElementById('overview').setAttribute('aria-pressed',name==='overview');document.getElementById('architecture').setAttribute('aria-pressed',name==='architecture');const stem=name==='architecture'?'lingji-os-architecture':'lingji-os-positioning';document.getElementById('download').href=stem+'.svg';document.getElementById('png').href=stem+'.png';zoom=100;scale()}document.getElementById('overview').onclick=()=>change('overview');document.getElementById('architecture').onclick=()=>change('architecture');document.getElementById('plus').onclick=()=>{zoom=Math.min(300,zoom+25);scale()};document.getElementById('minus').onclick=()=>{zoom=Math.max(50,zoom-25);scale()};document.getElementById('fit').onclick=()=>{zoom=100;scale()};</script></html>`;
await fs.writeFile(new URL('index.html', root), html);
console.log('Generated architecture, positioning, and interactive viewer.');
