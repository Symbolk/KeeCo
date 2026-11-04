import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(
  '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/runtime-entry.cjs'
);
const sharp = require('sharp');
const out = new URL('.', import.meta.url).pathname;
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (x, y, s, size = 28, color = '#18335A', weight = 400, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${esc(s)}</text>`;
const lines = (x, y, arr, size = 28, color = '#344D70', weight = 400, gap = 42) =>
  arr.map((s, i) => text(x, y + i * gap, s, size, color, weight)).join('');
const rect = (x, y, w, h, fill = '#fff', stroke = 'none', r = 20) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
const path = (d, c, w = 4, fill = 'none') =>
  `<path d="${d}" stroke="${c}" stroke-width="${w}" fill="${fill}" stroke-linecap="round" stroke-linejoin="round"/>`;
const circle = (x, y, r, fill, stroke = 'none', w = 3) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
const check = (x, y, c, s = 1) =>
  `<g transform="translate(${x} ${y}) scale(${s})">${path('M0 12 L9 21 L29 0', c, 4)}</g>`;
function agent(x, y, c, sz = 1) {
  return `<g transform="translate(${x} ${y}) scale(${sz})">${rect(-26, -21, 52, 42, 'white', c, 12)}${circle(-9, -2, 3, c)}${circle(9, -2, 3, c)}${path('M-9 10 H9 M0 -22 V-31', c, 3)}${circle(0, -33, 4, c)}</g>`;
}
function shield(x, y, c, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">${path('M0 -43 L36 -27 V8 C36 31 12 47 0 52 C-12 47 -36 31 -36 8 V-27 Z', c, 4, 'white')}${check(-16, -4, c, 1.05)}</g>`;
}
function building(x, y, c, w = 112, h = 164) {
  let s = rect(x, y, w, h, '#fff', c, 10);
  for (let a = 0; a < 3; a++)
    for (let b = 0; b < 3; b++) s += rect(x + 18 + a * 28, y + 22 + b * 32, 13, 15, c, 'none', 2);
  return s + rect(x + 43, y + h - 32, 28, 32, c, 'none', 2);
}
function illustration(kind, x, y, c) {
  let s = '';
  if (kind === 0) {
    s += rect(12, 24, 222, 182, '#FFFFFF', c, 20);
    s += text(123, 61, '共性能力', 26, c, 600, 'middle');
    [
      [36, 87],
      [132, 87],
      [36, 143],
      [132, 143]
    ].forEach(([a, b], i) => {
      s += rect(a, b, 76, 43, ['#E8F0FF', '#DBE8FF', '#DDEAFF', '#EDF3FF'][i], c, 9);
      s += text(a + 38, b + 29, ['接入', '执行', '授权', '运维'][i], 21, c, 500, 'middle');
    });
    s += path('M246 116 H292 M281 106 L293 116 L281 126', c, 4);
    s += rect(311, 49, 150, 144, '#FFFFFF', c, 16) + rect(325, 65, 122, 35, c, 'none', 7);
    s +=
      path('M333 124 H381 M333 145 H421 M333 166 H398', c, 4) +
      text(386, 229, '你的业务', 25, c, 600, 'middle');
  } else if (kind === 1) {
    s += rect(15, 30, 295, 176, '#fff', c, 13) + rect(32, 47, 261, 141, '#EEF9F8', 'none', 6);
    s += circle(71, 82, 17, '#C7EEEA') + check(60, 73, c, 0.68);
    s += path('M109 76 H250 M109 90 H210', c, 4);
    s += circle(71, 132, 17, '#C7EEEA') + check(60, 123, c, 0.68);
    s += path('M109 126 H240 M109 140 H192', c, 4);
    s += path('M2 211 H323 L307 227 H20 Z', c, 3, '#D9F2F0');
    s +=
      rect(352, 95, 121, 114, '#fff', c, 10) +
      path('M344 100 L362 58 H466 L482 100 Z', c, 3, '#E1F5F1');
    s += path('M370 61 V95 M395 61 V95 M420 61 V95 M445 61 V95', c, 3);
    s += rect(367, 123, 34, 43, '#E8F8F4', c, 4) + rect(422, 124, 33, 85, '#E8F8F4', c, 4);
  } else if (kind === 2) {
    s += building(14, 47, c, 120, 176);
    s += path('M148 129 H187 M178 119 L189 129 L178 139', c, 4);
    s += rect(210, 30, 85, 70, '#fff', c, 12) + text(252, 74, '申请', 23, c, 600, 'middle');
    s += rect(210, 152, 85, 70, '#fff', c, 12) + text(252, 196, '审批', 23, c, 600, 'middle');
    s += path('M252 102 V143 M244 135 L252 145 L260 135 M299 185 H351 V89 H387', c, 4);
    s +=
      shield(419, 82, c, 0.92) +
      rect(373, 172, 94, 50, '#EEE9FD', c, 10) +
      text(420, 206, '结果', 23, c, 600, 'middle');
  } else {
    const nodes = [
      [47, 52],
      [149, 12],
      [337, 12],
      [442, 52],
      [47, 182],
      [149, 225],
      [337, 225],
      [442, 182]
    ];
    for (const [a, b] of nodes) s += path(`M245 117 L${a} ${b}`, '#C4D2EE', 3);
    s +=
      circle(245, 117, 78, '#EFF3FF', c, 3) +
      shield(245, 99, c, 0.7) +
      text(245, 164, '统一管控', 25, c, 600, 'middle');
    for (const [a, b] of nodes) s += agent(a, b, c, 0.88);
  }
  return `<g transform="translate(${x} ${y})">${s}</g>`;
}
const cols = [
  {
    x: 80,
    c: '#2563DC',
    light: '#ECF3FF',
    aud: '软件服务商',
    head: ['复用共性底座', '专注行业业务'],
    sections: [
      ['少做重复建设', ['框架适配、能力接入和运行管控', '形成可集成的成套支撑']],
      ['你来定义业务', ['聚焦业务规则、行业流程', '以及自己的产品体验']],
      ['按需集成', ['通过组件与接口连接既有产品', '灵玑支撑运行，服务商交付业务']]
    ]
  },
  {
    x: 650,
    c: '#058C86',
    light: '#EAF8F5',
    aud: '个人与中小企业',
    head: ['开箱即用', '按需扩展'],
    sections: [
      ['直接使用', ['通过应用处理资料、办公', '以及日常任务']],
      ['按需增加能力', ['从灵玑 Hub 选择技能、插件', '和适合自己的智能体']],
      ['保留自主权', ['自己的账号与数据', '按授权使用云与企业服务']]
    ]
  },
  {
    x: 1220,
    c: '#7350BD',
    light: '#F2EEFA',
    aud: '大型企业',
    head: ['接入现有系统', '融入业务流程'],
    sections: [
      ['复用已有投入', ['连接既有 AI 平台、业务系统', '以及获授权的企业数据']],
      ['落实安全准入', ['明确能力准入、人员权限', '与数据使用边界']],
      ['支撑可靠运行', ['关键操作可审批，结果可核验', '支持高可用部署与故障恢复']]
    ]
  },
  {
    x: 1790,
    c: '#35579F',
    light: '#EEF2FA',
    aud: '大型企业集团',
    head: ['多来源智能体', '集中治理'],
    sections: [
      ['面向规模化需求', ['跨厂商、跨部门统一协同', '面向千级、万级智能体治理需求']],
      ['统一准入与授权', ['统一目录、版本、权限与责任', '按职责分配能力，按需撤销']],
      ['看得清，也管得住', ['运行监控、成本用量与异常处置', '全程留痕，支持核查与追溯']]
    ]
  }
];
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="3840" height="2400" viewBox="0 0 2400 1500"><defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="#F5F9FF"/><stop offset=".55" stop-color="#FFFFFF"/><stop offset="1" stop-color="#EDF5FF"/></linearGradient><linearGradient id="ribbon" x2="1" y2="0"><stop stop-color="#E3EEFF"/><stop offset=".52" stop-color="#E9F9F7"/><stop offset="1" stop-color="#EEE9FD"/></linearGradient><filter id="shadow" x="-10%" width="120%" y="-10%" height="125%"><feDropShadow dx="0" dy="7" stdDeviation="10" flood-color="#5577AC" flood-opacity=".07"/></filter></defs><g font-family="PingFang SC, Microsoft YaHei, STHeiti, sans-serif">${rect(0, 0, 2400, 1500, 'url(#bg)', 'none', 0)}`;
svg +=
  text(90, 130, '灵玑 OS', 76, '#163A79', 700) +
  text(505, 130, '应用与服务全景', 66, '#163A79', 600);
svg += text(94, 200, '面向个人与组织的智能体运行与治理基础软件', 33, '#536A8A', 400);
svg += text(2290, 120, '四类使用方式', 26, '#617693', 500, 'end');
svg += path('M92 247 H2308', '#D8E5F7', 2);
cols.forEach((o, i) => {
  svg += `<g filter="url(#shadow)">${rect(o.x, 286, 530, 922, '#FFFFFF', '#DCE6F2', 24)}</g>`;
  svg +=
    rect(o.x + 1, 287, 528, 238, o.light, 'none', 23) +
    rect(o.x + 1, 480, 528, 45, o.light, 'none', 0);
  svg += text(o.x + 32, 341, o.aud, 33, o.c, 650);
  svg += lines(o.x + 32, 411, o.head, 42, '#18365B', 650, 60);
  svg += illustration(i, o.x + 23, 552, o.c);
  o.sections.forEach(([t, arr], j) => {
    const y = 851 + j * 112;
    svg +=
      text(o.x + 32, y, t, 28, o.c, 650) + lines(o.x + 32, y + 42, arr, 25, '#405776', 400, 36);
  });
});
svg += rect(80, 1250, 2240, 147, 'url(#ribbon)', '#C9DEF4', 24);
svg += text(1200, 1310, '业务由你定义，运行与治理由灵玑支撑', 40, '#193E79', 650, 'middle');
svg += text(
  1200,
  1364,
  '灵玑 Hub 社区生态：能力发现、评测发布、共享复用与生态共建',
  28,
  '#3A587D',
  500,
  'middle'
);
svg += text(
  92,
  1456,
  '应用与能力规划示意，交付范围以版本验收为准；管控覆盖实际接入的资源与执行链路。',
  21,
  '#6C7F98',
  400
);
svg += '</g></svg>';
await fs.writeFile(out + '灵玑OS-应用与服务全景-v1.svg', svg);
await sharp(Buffer.from(svg))
  .png()
  .toFile(out + '灵玑OS-应用与服务全景-v1.png');
console.log('Saved SVG and 3840 × 2400 PNG');
