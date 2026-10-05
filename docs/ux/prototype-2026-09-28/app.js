const paths = {
  home: 'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  search: 'M21 21l-5-5 M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16',
  bell: 'M18 8a6 6 0 0 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10 M10 22h4',
  folder: 'M3 5h6l2 3h10v12H3z',
  book: 'M12 5c-3-2-6-2-10-1v16c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1v16',
  brain:
    'M12 4c-4-5-9 1-6 4-5 2-4 8 0 8-1 5 6 7 6 2V4 M12 4c4-5 9 1 6 4 5 2 4 8 0 8 1 5-6 7-6 2 M6 8l2 2 M18 8l-2 2',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  calendar: 'M4 5h16v16H4z M8 2v6 M16 2v6 M4 11h16 M8 15h2 M14 15h2',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3h6l1 3 3 1 3 5-2 3v3l-5 3-3-1-3 1-5-3v-3l-2-3 3-5 3-1z',
  user: 'M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10 M3 22c0-10 18-10 18 0',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  up: 'M12 20V4 M5 11l7-7 7 7',
  chevron: 'm9 5 7 7-7 7',
  back: 'm15 5-7 7 7 7',
  close: 'm6 6 12 12 M6 18 18 6',
  minus: 'M5 12h14',
  plus: 'M12 5v14 M5 12h14',
  check: 'm5 12 4 4L19 6',
  file: 'M5 2h9l5 5v15H5z M14 2v6h5 M8 12h8 M8 16h8',
  table: 'M3 3h18v18H3z M3 9h18 M9 3v18 M3 15h18',
  spark: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  bot: 'M5 7h14v13H5z M12 3v4 M10 3h4 M8 12h1 M15 12h1 M9 16h6 M2 11v5 M22 11v5',
  plug: 'm8 3 0 5 M16 3v5 M5 8h14v3a7 7 0 0 1-14 0z M12 18v4',
  shield: 'M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6z m-4 10 3 3 5-6',
  mic: 'M9 4a3 3 0 0 1 6 0v9a3 3 0 0 1-6 0z M5 11v2a7 7 0 0 0 14 0v-2 M12 20v3',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  link: 'm9 15 6-6 M7 14l-2 2a4 4 0 0 0 6 6l4-4 M17 10l2-2a4 4 0 0 0-6-6L9 6',
  list: 'M8 5h13 M8 12h13 M8 19h13 M3 5h.1 M3 12h.1 M3 19h.1',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M9 8c0-4 8-4 6 1l-3 3v2 M12 18h.1',
  pause: 'M8 5v14 M16 5v14',
  refresh: 'M3 10a9 9 0 0 1 16-5l2 3 M21 3v5h-5 M21 14a9 9 0 0 1-16 5l-2-3 M3 21v-5h5',
  lock: 'M6 10h12v11H6z M8 10V6a4 4 0 0 1 8 0v4',
  layers: 'm12 2 10 6-10 6L2 8z M2 12l10 6 10-6 M2 16l10 6 10-6'
};
const icon = (name, cls = '') =>
  `<svg class="${cls}" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name] || paths.spark}"/></svg>`;
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const button = (label, action, cls = 'secondary', ico = '') =>
  `<button class="${cls}" data-action="${action}">${ico ? icon(ico) : ''}${label}</button>`;
const goBtn = (label, page, cls = 'text-btn', ico = '') =>
  `<button class="${cls}" data-go="${page}">${ico ? icon(ico) : ''}${label}</button>`;
const fileIcon = (type = 'file', tone = '') =>
  `<span class="file-icon ${tone}">${icon(type)}</span>`;
let screen = new URLSearchParams(location.search).get('screen') || 'home',
  mode = new URLSearchParams(location.search).get('mode') || 'web';
let state = {
  prompt:
    '请根据这 3 份资料，整理一份 AI 助手竞品研究报告，重点比较产品定位、核心功能和定价，附上来源。',
  attached: screen === 'draft' ? ['产品说明.pdf', '功能清单.xlsx', '定价资料.pdf'] : [],
  confirmed: false,
  memorySaved: true,
  scheduleEnabled: true,
  createdLibrary: '',
  knowledgeScope: '我的知识库',
  memoryScope: '个人公开记忆',
  marketFilter: '全部',
  fileFilter: '全部文件',
  lastWork: 'confirm',
  query: ''
};
let lastFocus = null,
  saveTimer,
  toastTimer;
const nav = [
  ['home', 'home', '首页'],
  ['files', 'folder', '文件资料'],
  ['knowledge', 'book', '知识库'],
  ['memory', 'brain', '记忆'],
  ['market', 'grid', '应用商店'],
  ['schedule', 'calendar', '定时任务']
];
function shell(content) {
  const active = ['draft', 'running', 'confirm', 'done', 'partial', 'error'].includes(screen)
    ? 'home'
    : {
        file: 'files',
        knowledgeDetail: 'knowledge',
        empty: 'knowledge',
        capability: 'market',
        scheduleEdit: 'schedule'
      }[screen] || screen;
  return `<div class="${mode === 'web' ? '' : 'native ' + mode}" style="height:100%"><header class="topbar"><button class="brand" data-go="home" aria-label="KeeCo 首页"><img src="assets/logo.svg" alt="KeeCo"></button><button class="system" data-action="runtime"><span>系统概览</span><b><i class="dot ${screen === 'error' ? 'offline' : ''}"></i>${screen === 'error' ? '连接中断' : screen === 'running' ? '1 项运行中' : screen === 'confirm' ? '1 项待处理' : '已连接'}</b></button><div class="clock"><small>9月28日 周一</small><strong>09:37</strong></div><button class="avatar" aria-label="我的账户" data-go="settings"></button></header><nav class="dock" aria-label="应用导航"><button data-action="search">${icon('search')}搜索</button><button data-go="notifications" class="${screen === 'notifications' ? 'selected' : ''}">${icon('bell')}通知</button>${nav.map(([id, ic, t]) => `<button data-go="${id}" class="${active === id ? 'selected' : ''}">${icon(ic)}${t}</button>`).join('')}<hr><button data-go="settings" class="${screen === 'settings' ? 'selected' : ''}">${icon('settings')}设置</button></nav>${content}</div>`;
}
function windowPage(title, ic, body, context = '') {
  return `<section class="window" aria-label="${title}"><header class="window-bar">${mode === 'mac' ? '<div class="traffic" aria-hidden="true"><i></i><i></i><i></i></div>' : ''}${icon(ic)}<strong>${title}</strong>${context ? `<span class="context">${context}</span>` : ''}<div class="window-controls">${button('', 'minimize', '', 'minus').replace('<button', '<button aria-label="收起窗口"')}${button('', 'close-window', '', 'close').replace('<button', '<button aria-label="关闭窗口"')}</div></header><div class="window-body">${body}</div></section>`;
}
function side(title, items, selected) {
  return `<aside class="side"><div class="side-heading">${title}</div>${items.map(([id, t, ic = 'folder']) => `<button class="${selected === id ? 'current' : ''}" data-action="section:${id}">${icon(ic)}${t}</button>`).join('')}<div class="side-caption">${title === '文件与资料' ? '资料与生成的文件<br>都可以用于下一次工作。' : ''}</div></aside>`;
}
function workSide() {
  return `<aside class="side work-sidebar">${button('开启新协作', 'new-work', 'primary', 'plus')}<hr><div class="side-heading">最近工作</div>${goBtn('AI 助手竞品研究<br><small>今天 · ' + (screen === 'running' ? '正在处理' : screen === 'confirm' ? '需要你确认' : '最近更新') + '</small>', state.lastWork, 'history-item current-work')}${goBtn('产品评审准备<br><small>昨天 · 已完成</small>', 'done', 'history-item')}<div class="bottom-note">关闭窗口后，已开始的工作<br>仍可从最近工作继续。</div></aside>`;
}
function composer(value = '', inline = false) {
  return `<div class="composer">${state.attached.length ? `<div>${state.attached.map((a) => `<span class="attachment">${icon(a.includes('知识') ? 'book' : a.includes('研究助手') ? 'bot' : 'file')}${esc(a)}<button data-action="remove:${esc(a)}" aria-label="移除 ${esc(a)}">×</button></span>`).join('')}</div>` : ''}<textarea aria-label="工作需求" placeholder="告诉 KeeCo 你想做什么…">${esc(value)}</textarea><div class="compose-tools">${button('', 'attach', '', 'plus').replace('<button', '<button aria-label="添加资料"')}${button('', 'permission', '', 'shield').replace('<button', '<button aria-label="执行权限"')}<span class="spacer"></span>${button('', 'abilities', '', 'grid').replace('<button', '<button aria-label="选用能力"')}${button('', 'preferences', '', 'spark').replace('<button', '<button aria-label="高级偏好"')}${button('', 'voice', '', 'mic').replace('<button', '<button aria-label="语音输入"')}<button class="send" data-action="send" aria-label="发送需求" ${!value.trim() ? 'disabled' : ''}>${icon('up')}</button></div></div>`;
}
function widget(title, ic, id, body, footer = '') {
  return `<section class="widget"><header class="widget-head">${icon(ic)}<strong>${title}</strong>${goBtn('查看更多 ' + icon('chevron'), id, 'more')}</header><div class="widget-body">${body}</div>${footer ? `<footer class="widget-foot">${footer}</footer>` : ''}</section>`;
}
function simpleRow(name, desc, type = 'file', to = 'file', status = '') {
  return `<button class="row" data-go="${to}">${fileIcon(type, type === 'table' ? 'green' : '')}<span class="grow"><strong>${name}</strong><small>${desc}</small></span>${status || icon('chevron')}</button>`;
}
function desktop() {
  return `<div class="desktop-grid">${widget('文件与资料', 'folder', 'files', '<div class="mini-nav"><span class="active">我的文件</span><span>团队资料</span><span>工作产物</span></div>' + simpleRow('AI 助手竞品研究报告', '来自竞品研究 · 今天 09:24') + simpleRow('产品功能对比表', '来自竞品研究 · 今天 09:24', 'table') + simpleRow('市场调研资料', '3 份文件 · 昨天 16:30', 'folder', 'files'))}${widget('最近工作', 'spark', 'done', `<button class="row" data-go="${state.lastWork}"><span class="cap-icon rose">${icon('help')}</span><span class="grow"><strong>AI 助手竞品研究</strong><small>${state.lastWork === 'running' ? '正在核对资料来源' : state.lastWork === 'done' ? '已生成 2 份文件' : state.lastWork === 'partial' ? '已保留结果，部分内容待补充' : '需要确认：本次报告的资料范围'}</small></span><span class="label ${state.lastWork === 'running' ? 'purple' : state.lastWork === 'done' ? '' : 'amber'}">${state.lastWork === 'running' ? '正在处理' : state.lastWork === 'done' ? '已完成' : state.lastWork === 'partial' ? '部分完成' : '需要你确认'}</span></button><button class="row" data-go="running"><span class="cap-icon">${icon('spark')}</span><span class="grow"><strong>每周行业动态整理</strong><small>正在核对资料来源</small></span><span class="label purple">正在处理</span></button><button class="row" data-go="done"><span class="cap-icon green">${icon('check')}</span><span class="grow"><strong>产品评审准备</strong><small>昨天 · 已生成 2 份文件</small></span><span class="label">已完成</span></button>`, button('开启新协作', 'new-work', 'primary', 'plus'))}${widget(
    '应用商店',
    'grid',
    'market',
    `<div class="tiny-grid">${[
      ['bot', '智能体', ''],
      ['plug', '插件', 'blue'],
      ['spark', '技能', 'rose'],
      ['layers', '工作流', 'green']
    ]
      .map(
        ([ic, t, c]) =>
          `<button class="cap-mini" data-action="market:${t}"><span class="cap-icon ${c}">${icon(ic)}</span><strong>${t}</strong>${icon('chevron')}</button>`
      )
      .join('')}</div>`,
    goBtn('发现适合你的能力', 'market', 'text-btn', 'arrow')
  )}${widget('定时任务', 'calendar', 'schedule', `<div class="mini-nav"><span class="active">已启用</span><span>已暂停</span><span>运行记录</span></div><div class="row"><span class="cap-icon green">${icon('calendar')}</span><span class="grow"><strong>每周竞品动态</strong><small>每周一 09:00 · 下次 10月5日</small></span><button class="toggle on" data-action="toggle-schedule" aria-label="暂停每周竞品动态"></button></div><button class="row" data-go="done"><span class="cap-icon blue">${icon('check')}</span><span class="grow"><strong>上次执行已完成</strong><small>今天 09:08 · 查看报告</small></span>${icon('chevron')}</button>`, goBtn('新建定时任务', 'scheduleEdit', 'text-btn', 'plus'))}${widget('知识库', 'book', 'knowledge', simpleRow('AI 产品研究', '12 份资料可使用 · 今天更新', 'book', 'knowledgeDetail') + simpleRow('团队产品资料', '8 份资料可使用 · 团队共享', 'book', 'knowledgeDetail'), goBtn('管理知识库', 'knowledge', 'text-btn'))}${widget('记忆', 'brain', 'memory', `<div class="mini-nav"><span class="active">个人记忆</span><span>隐私记忆</span></div><div class="row"><span class="grow"><strong>我关注 AI 产品与研究</strong><small>个人公开记忆</small></span></div><div class="row"><span class="grow"><strong>回答先给结论，再提供依据</strong><small>已保存 · 后续对话使用</small></span></div>`, goBtn('编辑记忆', 'memory', 'text-btn'))}</div><div class="desktop-composer">${composer()}</div>`;
}
function processDetails(open = false) {
  return `<details ${open ? 'open' : ''}><summary>查看处理过程 · 资料与依据</summary><div class="steps"><div>已读取 3 份提供的资料<small>产品说明、功能清单与公开定价资料</small></div><div>已完成定位、功能和定价对比<small>对未明确说明的内容标记“待核实”，不作推断</small></div><div>${screen === 'running' ? '正在核对来源并整理报告' : '已核对主要结论与资料来源'}<small>最终报告保留来源，方便你复核</small></div></div></details>`;
}
function outputs(partial = false) {
  return `<div class="output-grid"><div class="output">${fileIcon()}<div><strong>${partial ? '竞品研究报告 · 已完成部分' : 'AI 助手竞品研究报告'}</strong><small>DOCX · 12 页 · 今天 09:24</small><div class="output-actions">${goBtn('预览', 'file', '')}${button('下载', 'download', '')}</div></div></div><div class="output">${fileIcon('table', 'green')}<div><strong>产品功能对比表</strong><small>CSV · 3 款产品 · 今天 09:24</small><div class="output-actions">${button('预览', 'table-preview', '')}${button('下载', 'download-table', '')}</div></div></div></div>`;
}
function work() {
  if (screen === 'draft')
    return windowPage(
      'KeeCo 协作',
      'spark',
      workSide() +
        `<div class="page"><div class="draft-hero"><div class="eyebrow">从你的目标开始</div><h1>这次，我们一起完成什么？</h1><p>说清你想得到的结果，资料和能力可以按需添加。<br>接下来的步骤交给 KeeCo。</p>${composer(state.prompt)}<div class="help"><span>${icon('shield')} 需要授权时会先询问你</span><span>不必预先配置工作步骤</span></div></div></div>`
    );
  let answer = '';
  if (screen === 'running')
    answer = `<h2>正在整理你的研究报告</h2><p>已读完你提供的资料，正在对比三款产品的定位、功能与定价。</p><div class="status-strip"><span class="spinner"></span><div><strong>${state.confirmed ? '资料范围已确认，正在生成报告' : '正在核对资料来源'}</strong><small>你可以先处理其他工作，结果会保留在这里。</small></div></div>${processDetails(true)}<div class="answer-actions">${button('停止处理', 'stop', 'text-btn', 'pause')}</div>`;
  if (screen === 'confirm')
    answer = `<h2>有一个范围需要你确认</h2><p>目前资料足够完成产品定位和功能对比，但部分价格信息没有注明更新时间。</p><div class="question"><h3>这份报告采用哪种资料范围？</h3><p>这会影响定价部分的准确性和处理时间。</p><label><input type="radio" name="scope" checked value="provided">仅使用已提供资料，价格标注“待核实” <span class="pill">建议</span></label><label><input type="radio" name="scope" value="web">允许补充检索官方公开定价</label><div class="actions">${button('确认并继续', 'confirm', 'primary', 'arrow')}<small>接着完成当前工作，无需重新发送。</small></div></div>`;
  if (screen === 'done')
    answer = `<h2>报告已完成，附上两份文件</h2><p>已根据提供的资料整理三款 AI 助手的产品定位、核心功能和定价差异。你可以直接查看报告，也可以继续提出修改要求。</p><ul class="result-list"><li>${icon('check')}报告包含对比结论、适用场景和资料来源。</li><li>${icon('check')}功能对比表可单独下载，方便评审时使用。</li></ul><div class="notice amber">${icon('help')}价格以资料记录为准；缺少更新日期的条目已标注待核实。</div>${outputs()}${processDetails()}<div class="answer-actions">${button('继续修改', 'revise', 'text-btn', 'spark')}${goBtn('设为定时任务', 'scheduleEdit', 'text-btn', 'calendar')}</div>`;
  if (screen === 'partial')
    answer = `<h2>${state.stopped ? '已停止处理，已完成的内容为你保留' : '已完成主要对比，定价部分仍待补充'}</h2><p>报告和功能对比表已生成。产品 C 的定价文件无法读取，这部分保留为空，并标记了原因。</p><div class="status-strip amber">${icon('help')}<div><strong>需要一份可读取的产品 C 定价资料</strong><small>其余内容已经保存，不需要重新整理。</small></div></div>${outputs(true)}<div class="answer-actions">${button('补充资料', 'attach', 'primary', 'plus')}${button('重试受阻步骤', 'retry', 'secondary', 'refresh')}</div>${processDetails()}`;
  if (screen === 'error')
    answer = `<h2>这次没有提交成功</h2><p>服务暂时无法连接。你的需求和资料都已保留，本次还没有开始执行。</p><div class="status-strip amber">${icon('help')}<div><strong>内容仍在，不需要重新输入</strong><small>连接恢复后可以重试，或先修改需求。</small></div></div><div class="answer-actions">${button('重试提交', 'retry', 'primary', 'refresh')}${goBtn('编辑需求', 'draft', 'secondary')}</div>`;
  const labels = {
    running: ['正在处理', 'purple'],
    confirm: ['需要你确认', 'amber'],
    done: ['已完成', ''],
    partial: [state.stopped ? '已停止' : '部分完成', 'amber'],
    error: ['未提交成功', 'amber']
  };
  const [status, tone] = labels[screen];
  return windowPage(
    'KeeCo 协作',
    'spark',
    workSide() +
      `<div class="work-page"><div class="work-content"><div class="work-heading"><h1>AI 助手竞品研究</h1><span class="label ${tone}">${status}</span></div><div class="user-message">${esc(state.prompt)}<div class="sources">${icon('file')}产品说明.pdf ${icon('file')}功能清单.xlsx ${icon('file')}定价资料.pdf</div></div><div class="agent-row"><img class="agent-avatar" src="assets/agent.svg" alt="KeeCo"><div class="agent-answer">${answer}</div></div></div></div>${['running', 'confirm', 'error'].includes(screen) ? '' : `<div class="work-composer">${composer()}<div class="work-hint">继续提出要求，将在这项工作的基础上修改。</div></div>`}`
  );
}
const sampleFiles = [
  ['AI 助手竞品研究报告.docx', '竞品研究 · 最终版本', 'DOCX', '今天 09:24', 'file', ''],
  ['产品功能对比表.csv', '竞品研究 · 最终版本', 'CSV', '今天 09:24', 'table', 'green'],
  ['产品说明.pdf', '我的上传 · 原始资料', 'PDF', '昨天 16:30', 'file', 'purple'],
  ['功能清单.xlsx', '我的上传 · 原始资料', 'XLSX', '昨天 16:30', 'table', 'green'],
  ['定价资料.pdf', '我的上传 · 原始资料', 'PDF', '昨天 16:30', 'file', 'purple']
];
function files() {
  const rows = sampleFiles.filter(
    (r) =>
      (state.fileFilter !== '工作产物' || r[1].includes('最终')) &&
      (state.fileFilter !== '我的上传' || r[1].includes('上传')) &&
      r[0].toLowerCase().includes(state.query.toLowerCase())
  );
  return windowPage(
    '文件与资料',
    'folder',
    side(
      '文件与资料',
      [
        ['全部文件', '全部文件', 'folder'],
        ['我的上传', '我的上传', 'file'],
        ['工作产物', '工作产物', 'spark'],
        ['团队资料', '团队资料', 'user']
      ],
      state.fileFilter
    ) +
      `<div class="page"><div class="page-top"><div><div class="eyebrow">你的工作材料</div><h1>${state.fileFilter}</h1><p>找到资料、查看内容，然后继续完成工作。</p></div>${button('添加文件', 'upload', 'primary', 'plus')}</div><div class="toolbar"><label class="search">${icon('search')}<input aria-label="搜索文件" placeholder="搜索文件名称" data-search="files" value="${esc(state.query)}"></label><div class="right"><span class="small muted">最近更新</span>${icon('list')}</div></div><table class="data-table"><thead><tr><th>名称与来源</th><th>类型</th><th>更新时间</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td><button class="name" data-action="${r[4] === 'table' ? 'table-preview' : 'open-file'}">${fileIcon(r[4], r[5])}<span><strong>${r[0]}</strong><small>${r[1]}</small></span></button></td><td>${r[2]}</td><td>${r[3]}</td><td>${button('用于协作', 'use-file', 'text-btn', 'arrow')}</td></tr>`).join('')}</tbody></table><p class="fineprint" style="margin-top:22px">${rows.length} 个文件 · 生成的产物与原始资料均可再次使用</p></div>`
  );
}
function filePage() {
  return windowPage(
    'AI 助手竞品研究报告.docx',
    'file',
    `<div class="doc-layout"><article class="doc-paper"><div class="doc-tag">KEECO RESEARCH / 2026.09</div><h1>AI 助手竞品研究<br>产品定位、核心功能与定价对比</h1><div class="doc-meta">根据 3 份提供资料整理 · 2026年9月28日 · 版本 1</div><h2>01　核心结论</h2><p class="lead">三款产品在通用问答、资料处理和持续工作方面各有侧重。选择时应首先考虑任务类型，再评估协作方式和使用成本。</p><p>本报告按照相同维度整理产品信息，并保留原始来源。资料没有明确说明的能力，不计入已具备功能。</p><h2>02　产品对比</h2><table><thead><tr><th>维度</th><th>产品 A</th><th>产品 B</th><th>产品 C</th></tr></thead><tbody><tr><td>主要定位</td><td>通用助理</td><td>资料研究</td><td>工作执行</td></tr><tr><td>资料引用</td><td>支持</td><td>支持</td><td>待核实</td></tr><tr><td>定价依据</td><td>公开资料</td><td>公开资料</td><td>待补充</td></tr></tbody></table><h2>03　使用建议与局限</h2><p>研究型工作优先检查引用质量和资料覆盖；执行型工作应关注结果是否可验证。定价信息可能变化，采购前应复核官方渠道。</p><p style="color:#a0a8b6;font-size:10px">来源：产品说明.pdf · 功能清单.xlsx · 定价资料.pdf<br>本原型展示示例报告内容。</p></article><aside class="doc-sidebar">${goBtn('返回文件列表', 'files', 'text-btn', 'back')}<h3>这份文件可以继续使用</h3>${button('用于协作', 'use-file', 'primary', 'spark')}${button('下载报告', 'download', 'secondary', 'download')}${button('继续修改', 'revise', 'secondary', 'file')}<dl><dt>来源工作</dt><dd>${goBtn('AI 助手竞品研究 ↗', 'done', 'text-btn')}</dd><dt>最后更新</dt><dd>今天 09:24</dd><dt>文件状态</dt><dd><span class="label">已保存</span></dd><dt>版本</dt><dd>版本 1 · 完成稿</dd></dl><p>用于协作后，文件会出现在草稿的资料清单中。</p></aside></div>`
  );
}
function knowledge() {
  return windowPage(
    '知识库',
    'book',
    side(
      '知识库',
      [
        ['我的知识库', '我的知识库', 'book'],
        ['团队知识库', '团队知识库', 'user']
      ],
      state.knowledgeScope
    ) +
      `<div class="page"><div class="page-top"><div><div class="eyebrow">让资料持续发挥作用</div><h1>${state.knowledgeScope}</h1><p>把常用资料放在一起，工作时可以直接引用。</p></div>${button('创建知识库', 'new-library', 'primary', 'plus')}</div><div class="toolbar"><label class="search">${icon('search')}<input placeholder="搜索知识库" aria-label="搜索知识库" data-search="knowledge"></label><span class="right muted small">最近更新</span></div><div class="library-grid" id="library-list">${[
        ['AI 产品研究', '产品说明、研究报告与行业资料', '12 份可使用', '今天更新'],
        ['产品设计资料', '设计规范、产品方案与评审记录', '8 份可使用', '昨天更新'],
        ['团队工作手册', '流程说明与协作约定', '6 份可使用', '9月25日更新']
      ]
        .map(
          ([t, d, c, m]) =>
            `<button class="library" data-go="knowledgeDetail"><span class="cap-icon">${icon('book')}</span><h3>${t}</h3><p>${d}</p><div class="meta"><span>${c}</span><span>${m}</span></div></button>`
        )
        .join('')}</div></div>`
  );
}
function knowledgeDetail() {
  return windowPage(
    '知识库',
    'book',
    side(
      '知识库',
      [
        ['我的知识库', '我的知识库', 'book'],
        ['团队知识库', '团队知识库', 'user']
      ],
      state.knowledgeScope
    ) +
      `<div class="page"><div class="breadcrumb">${goBtn('我的知识库', 'knowledge', '')}${icon('chevron')} ${esc(state.createdLibrary || 'AI 产品研究')}</div><div class="page-top"><div><h1>${esc(state.createdLibrary || 'AI 产品研究')}</h1><p>${state.createdLibrary ? '添加第一份资料，处理完成后就可以用于协作。' : '产品说明、研究报告与行业资料 · 仅自己可管理'}</p></div><div style="display:flex;gap:10px">${button('添加资料', 'upload-knowledge', 'secondary', 'plus')}${button('用于协作', 'use-library', 'primary', 'arrow')}</div></div>${
        state.createdLibrary
          ? `<div class="empty-content"><span class="cap-icon">${icon('file')}</span><h2>知识库已创建</h2><p>下一步，添加需要反复使用的文档。<br>处理完成后即可在工作中引用。</p>${button('添加第一份资料', 'upload-knowledge', 'primary', 'plus')}</div>`
          : `<div class="notice green">${icon('check')}<span class="grow">12 份资料可使用；1 份正在处理，1 份需要重新上传。</span></div><p class="fineprint" style="margin-top:20px">最近更新的 4 份资料 · 共 14 份</p><table class="data-table" style="margin-top:12px"><thead><tr><th>资料</th><th>状态</th><th>更新时间</th><th></th></tr></thead><tbody>${[
              ['AI 助手市场概览.pdf', '可使用', '今天 09:20', ''],
              ['产品功能清单.xlsx', '可使用', '昨天 16:30', ''],
              ['访谈摘要.docx', '正在解析', '刚刚', 'purple'],
              ['扫描版产品资料.pdf', '无法提取文字', '昨天 16:30', 'amber']
            ]
              .map(
                ([t, s, d, c]) =>
                  `<tr><td><span class="name">${fileIcon()}<strong>${t}</strong></span></td><td><span class="label ${c}">${s}</span></td><td>${d}</td><td>${s === '无法提取文字' ? button('重新上传', 'upload-knowledge', 'text-btn') : s === '可使用' ? goBtn('查看', 'file', 'text-btn') : ''}</td></tr>`
              )
              .join(
                ''
              )}</tbody></table><p class="fineprint" style="margin-top:20px">上传成功后仍需处理。只有“可使用”的资料会参与检索。</p>`
      }</div>`
  );
}
function memory() {
  return windowPage(
    '记忆',
    'brain',
    side(
      '记忆范围',
      [
        ['个人公开记忆', '个人公开记忆', 'user'],
        ['隐私记忆', '隐私记忆', 'lock'],
        ['团队记忆', '团队记忆', 'user'],
        ['全局记忆', '全局记忆', 'brain']
      ],
      state.memoryScope
    ) +
      `<div class="page"><div class="page-top"><div><div class="eyebrow">更了解你的工作方式</div><h1>${state.memoryScope}</h1><p>记录稳定的偏好和背景，让你不必每次重复说明。</p></div><span class="pill green">${icon('check')} ${state.memoryScope.includes('团队') || state.memoryScope === '全局记忆' ? '管理员维护' : '自动保存'}</span></div><div class="memory-scope"><div><small>谁可以看到</small><strong>${state.memoryScope === '隐私记忆' ? '仅你自己' : state.memoryScope === '个人公开记忆' ? '参与相关协作的人' : '当前范围内的成员'}</strong></div><div><small>在何处使用</small><strong>${state.memoryScope === '隐私记忆' ? '你的个人协作' : '你参与且允许使用的协作'}</strong></div><div><small>何时生效</small><strong>保存后，从下一次对话开始</strong></div></div><div class="memory-editor"><div class="editor-tools"><b>正文</b><span>稳定偏好与背景</span></div><textarea aria-label="记忆内容" ${state.memoryScope.includes('团队') || state.memoryScope === '全局记忆' ? 'readonly' : ''}>${esc(state.memoryText || '我主要关注 AI 产品设计与研究。\n\n请先给出结论，再说明判断依据。\n涉及产品对比时，注明资料来源和不确定的部分。')}</textarea><div class="editor-status"><span id="memory-status">${state.memorySaved ? '✓ 已保存，将在下一次对话中生效' : '保存失败，内容已保留'}</span><span>离开正文后自动保存</span></div></div><p class="fineprint" style="margin-top:18px">长期偏好适合放在这里；本次工作的具体资料，请直接添加到协作。</p>${state.memorySaved ? '' : button('重试保存', 'retry-memory', 'text-btn', 'refresh')}</div>`
  );
}
const capabilities = [
  ['研究助手', '整理资料、比较观点，形成带有依据的研究报告。', 'bot', '', '智能体', '已可用'],
  ['文档写作', '把想法和资料整理成结构清晰、可编辑的文档。', 'file', 'blue', '技能', '已可用'],
  ['表格分析', '检查数据，生成对比表与分析结论。', 'table', 'green', '技能', '已可用'],
  ['联网检索', '从公开来源获取资料，保留可核对的引用。', 'search', 'blue', '插件', '已可用'],
  ['周报整理', '按固定步骤汇总工作记录，整理进展与阻碍。', 'layers', 'rose', '工作流', '已可用'],
  ['团队知识连接', '连接已有的团队资料，用于日常检索与回答。', 'plug', '', '插件', '需配置']
];
function market() {
  return windowPage(
    '应用商店',
    'grid',
    side(
      '应用商店',
      [
        ['发现能力', '发现能力', 'spark'],
        ['智能体', '智能体', 'bot'],
        ['技能', '技能', 'spark'],
        ['插件', '插件', 'plug'],
        ['工作流', '工作流', 'layers']
      ],
      '发现能力'
    ) +
      `<div class="page"><div class="page-top"><div><div class="eyebrow">找到适合这件工作的能力</div><h1>发现能力</h1><p>按需选用，帮助你研究、写作、分析和完成重复工作。</p></div>${button('我创建的能力', 'authoring', 'secondary')}</div><div class="toolbar"><label class="search" style="width:410px">${icon('search')}<input aria-label="搜索能力" placeholder="你想完成什么？搜索用途或能力名称" data-search="market"></label><span class="right small muted">${state.marketFilter === '全部' ? '已可用优先' : state.marketFilter}</span></div><div class="filter-row">${['全部', '智能体', '技能', '插件', '工作流'].map((t) => `<button class="${state.marketFilter === t ? 'active' : ''}" data-action="market:${t}">${t}</button>`).join('')}</div><div class="capability-grid">${capabilities
        .filter((c) => state.marketFilter === '全部' || c[4] === state.marketFilter)
        .map(
          ([t, d, ic, c, type, s]) =>
            `<button class="cap-card" data-action="cap:${t}"><span class="cap-icon ${c}">${icon(ic)}</span><h3>${t}</h3><p>${d}</p><footer><span>${type} · KeeCo</span><span>${s} →</span></footer></button>`
        )
        .join('')}</div></div>`
  );
}
function capability() {
  let c = capabilities.find((c) => c[0] === state.cap) || capabilities[0];
  return windowPage(
    '应用商店',
    'grid',
    `<div class="page"><div class="cap-detail"><div class="breadcrumb">${goBtn('发现能力', 'market', '')}${icon('chevron')}${c[0]}</div><div class="cap-hero"><span class="cap-icon ${c[3]}">${icon(c[2])}</span><div><h1>${c[0]}</h1><p>${c[4]} · KeeCo 提供 · <span class="label ${c[5] === '需配置' ? 'amber' : ''}">${c[5]}</span></p></div><div style="margin-left:auto">${button(c[5] === '需配置' ? '完成配置' : '用于协作', c[5] === '需配置' ? 'configure' : 'use-capability', 'primary', 'arrow')}</div></div><div class="notice">${icon('shield')}${c[5] === '需配置' ? '需要连接团队知识来源。配置前不会访问任何资料。' : '选用后会添加到协作草稿。你可以先修改需求，再决定发送。'}</div><div class="two-column"><div><h2>可以帮你完成什么</h2><p>${c[1]}</p><div class="feature-line">${icon('check')}按你的目标整理工作步骤</div><div class="feature-line">${icon('check')}使用明确提供或授权的资料</div><div class="feature-line">${icon('check')}直接交付结论和可继续使用的文件</div><h2 style="margin-top:30px">可以这样开始</h2><div class="example">请根据我提供的资料，整理产品之间的主要差异，形成一份带有来源的对比报告。</div>${button('使用这个示例', 'use-capability', 'text-btn', 'arrow')}</div><div><h2>开始前需要什么</h2><p>一个明确目标。<br>如果已有资料，可以一并添加。</p><h2 style="margin-top:28px">使用范围</h2><p>用于你选定的协作。<br>涉及额外访问或操作时，会先请求授权。</p><h2 style="margin-top:28px">预期结果</h2><p>清晰的结论、可复核的依据，以及按需求生成的文件。</p></div></div></div></div>`
  );
}
function schedules() {
  return windowPage(
    '定时任务',
    'calendar',
    side(
      '定时任务',
      [
        ['全部任务', '全部任务', 'calendar'],
        ['已启用', '已启用', 'check'],
        ['已暂停', '已暂停', 'pause'],
        ['运行记录', '运行记录', 'clock']
      ],
      state.scheduleTab || '全部任务'
    ) +
      `<div class="page"><div class="page-top"><div><div class="eyebrow">让重复工作按时完成</div><h1>${state.scheduleTab || '定时任务'}</h1><p>查看未来安排，也能直接回到每次执行的结果。</p></div>${goBtn('创建定时任务', 'scheduleEdit', 'primary', 'plus')}</div><div class="notice green">${icon('check')}每周竞品动态已在今天 09:08 完成。${goBtn('查看报告 →', 'done', 'text-btn')}</div><table class="data-table schedule-table" style="margin-top:24px"><thead><tr><th>工作与频率</th><th>下一次执行</th><th>最近结果</th><th>启用</th><th></th></tr></thead><tbody>${[
        ['每周竞品动态', '每周一 09:00', '10月5日 09:00', '已完成'],
        ['每日工作简报', '工作日 08:00', '9月29日 08:00', '已完成'],
        ['产品评审准备', '每周五 16:00', '已暂停', '需要确认']
      ]
        .filter((r, i) =>
          state.scheduleTab === '已暂停' ? i === 2 : state.scheduleTab === '已启用' ? i !== 2 : true
        )
        .map(
          ([t, f, n, s], i) =>
            `<tr><td><button class="name" data-go="scheduleEdit"><span class="cap-icon ${i === 0 ? '' : 'green'}">${icon('calendar')}</span><span><strong>${i === 0 && state.scheduleName ? esc(state.scheduleName) : t}</strong><small>${f} · 上海时间</small></span></button></td><td>${i === 0 && !state.scheduleEnabled ? '已暂停' : n}</td><td>${goBtn(s, s === '需要确认' ? 'confirm' : 'done', 'text-btn')}</td><td><button class="toggle ${i === 2 || (i === 0 && !state.scheduleEnabled) ? '' : 'on'}" data-action="toggle-schedule" aria-label="切换 ${t} 启用状态"></button></td><td>${goBtn('编辑', 'scheduleEdit', 'text-btn')}</td></tr>`
        )
        .join(
          ''
        )}</tbody></table><p class="fineprint" style="margin-top:24px">暂停只影响后续安排，不会删除历史结果或停止已开始的工作。</p></div>`
  );
}
function scheduleEdit() {
  return windowPage(
    '定时任务',
    'calendar',
    `<div class="page" style="padding:30px 65px"><div class="breadcrumb">${goBtn('定时任务', 'schedule', '')}${icon('chevron')}创建任务</div><div class="page-top"><div><h1>让这件工作定期完成</h1><p>已带入工作说明，确认执行时间后即可安排。</p></div></div><div class="schedule-form"><div><label class="form-field"><span>任务名称</span><input id="schedule-name" value="每周竞品动态"></label><label class="form-field"><span>每次需要完成什么</span><textarea id="schedule-prompt">每周整理 AI 助手的产品动态与公开定价变化，对比主要差异，生成研究简报并保留资料来源。</textarea></label><label class="form-field"><span>使用资料</span><span class="attachment">${icon('book')} AI 产品研究知识库</span><small class="fineprint">每次使用该库中最新的可用资料。</small></label><div class="form-row"><label class="form-field"><span>执行频率</span><select id="frequency"><option>每周一</option><option>每个工作日</option><option>每天</option></select></label><label class="form-field"><span>执行时间</span><input id="schedule-time" type="time" value="09:00"></label></div><div class="fineprint">时区：Asia/Shanghai（北京时间）</div></div><aside class="summary-box"><h3>保存前，确认这份安排</h3><div class="summary-line"><small>首次执行</small><strong id="next-time">10月5日 周一 · 09:00</strong></div><div class="summary-line"><small>由谁完成</small><strong>研究助手 · 使用已配置能力</strong></div><div class="summary-line"><small>结果在哪里</small><strong>最近工作与通知<br>每次生成的文件保留在对应工作中</strong></div><div class="summary-line"><small>遇到问题时</small><strong>保留已完成内容，并通知你处理</strong></div><p>保存后可以随时暂停未来安排。已生成的结果会继续保留。</p></aside></div><div class="form-actions">${button('保存并启用', 'save-schedule', 'primary', 'check')}${button('保存为暂停', 'save-paused', 'secondary')}${goBtn('取消', 'schedule', 'text-btn')}</div></div>`
  );
}
function notifications() {
  return windowPage(
    '通知',
    'bell',
    `<div class="page" style="padding:37px 85px"><div class="page-top"><div><div class="eyebrow">重要的变化，不错过</div><h1>需要你处理</h1><p>直接回到相关工作，补充一次就能继续。</p></div>${button('全部标记已读', 'read-all', 'secondary')}</div><div class="notification-row"><span class="cap-icon rose">${icon('help')}</span><div><h3>竞品研究需要确认资料范围</h3><p>部分价格信息缺少更新时间，需要你决定是否补充检索。</p><small>今天 09:32 · AI 助手竞品研究</small></div>${goBtn('去确认', 'confirm', 'primary', 'arrow')}</div><h2 style="margin-top:35px">最近完成</h2><div class="notification-row"><span class="cap-icon green">${icon('check')}</span><div><h3>每周竞品动态已完成</h3><p>已生成研究报告与功能对比表。</p><small>今天 09:08 · 定时任务</small></div>${goBtn('查看结果', 'done', 'secondary')}</div><div class="notification-row"><span class="cap-icon blue">${icon('book')}</span><div><h3>知识库新增资料已可使用</h3><p>AI 产品研究中的 3 份资料已处理完成。</p><small>昨天 16:45 · 知识库</small></div>${goBtn('查看资料', 'knowledgeDetail', 'secondary')}</div></div>`
  );
}
function settings() {
  return windowPage(
    '设置',
    'settings',
    side(
      '设置与账户',
      [
        ['常用设置', '常用设置', 'settings'],
        ['我的账户', '我的账户', 'user'],
        ['高级设置', '高级设置', 'layers']
      ],
      state.settingsTab || '常用设置'
    ) +
      `<div class="page" style="padding:36px 60px"><div class="page-top"><div><div class="eyebrow">按你的习惯工作</div><h1>${state.settingsTab || '常用设置'}</h1><p>日常工作可以直接开始，这里的设置按需调整。</p></div></div>${state.settingsTab === '我的账户' ? `<div class="settings-row"><div><strong>当前账户</strong><small>演示账户 · 个人工作空间</small></div><span class="avatar"></span></div><div class="notice" style="margin-top:25px">账户信息与权限继续沿用现有系统，本提案不调整身份体系。</div>` : `<div class="settings-row"><div><strong>界面模式</strong><small>三种模式使用相同操作逻辑；Web 不显示墙纸。</small></div><select id="appearance" aria-label="界面模式"><option value="web" ${mode === 'web' ? 'selected' : ''}>Web · 默认</option><option value="mac" ${mode === 'mac' ? 'selected' : ''}>macOS</option><option value="windows" ${mode === 'windows' ? 'selected' : ''}>Windows</option></select></div><div class="settings-row"><div><strong>工作完成时通知我</strong><small>生成结果后，从通知直接回到工作。</small></div><button class="toggle on" data-action="toggle" aria-label="完成通知"></button></div><div class="settings-row"><div><strong>需要我处理时通知我</strong><small>仅在缺少信息、需要选择或授权时提醒。</small></div><button class="toggle on" data-action="toggle" aria-label="待处理通知"></button></div><details ${state.settingsTab === '高级设置' ? 'open' : ''} style="margin-top:28px"><summary>高级设置 · 模型与执行偏好</summary><div class="settings-row"><div><strong>模型选择</strong><small>默认由系统根据工作需求选择。</small></div><span class="pill">自动选择</span></div><div class="settings-row"><div><strong>操作权限</strong><small>需要授权的操作执行前询问。</small></div><span class="pill">沿用当前权限</span></div></details><p class="fineprint" style="margin-top:30px">常用设置会用于后续工作。高级设置只在需要时调整。</p>`}</div>`
  );
}
function empty() {
  return windowPage(
    '知识库',
    'book',
    side(
      '知识库',
      [
        ['我的知识库', '我的知识库', 'book'],
        ['团队知识库', '团队知识库', 'user']
      ],
      '我的知识库'
    ) +
      `<div class="page"><div class="page-top"><h1>我的知识库</h1></div><div class="empty-content"><span class="cap-icon">${icon('book')}</span><h2>把常用资料，变成随时可用的知识</h2><p>例如产品资料、研究文献或团队手册。<br>创建后添加文档，工作时就能直接引用。</p>${button('创建第一个知识库', 'new-library', 'primary', 'plus')}<p class="fineprint">也可以先直接发起协作，需要时再整理资料。</p></div></div>`
  );
}
function render() {
  document.title = 'KeeCo · ' + PAGES[screen].title;
  let content =
    screen === 'home'
      ? desktop()
      : ['draft', 'running', 'confirm', 'done', 'partial', 'error'].includes(screen)
        ? work()
        : {
            files,
            file: filePage,
            knowledge,
            knowledgeDetail,
            memory,
            market,
            capability,
            schedule: schedules,
            scheduleEdit,
            notifications,
            settings,
            empty
          }[screen]();
  document.getElementById('app').innerHTML = shell(content);
  parent.postMessage({ screen }, '*');
}
function go(id) {
  if (!PAGES[id]) return;
  screen = id;
  history.replaceState(null, '', '?screen=' + id + '&mode=' + mode);
  if (['done', 'running', 'confirm', 'partial'].includes(id)) state.lastWork = id;
  render();
}
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 3500);
}
function modal(title, body, footer = '') {
  lastFocus = document.activeElement;
  document.getElementById('overlay').innerHTML =
    `<div class="overlay"><section class="modal" role="dialog" aria-modal="true" aria-label="${title}"><header class="modal-head"><h2>${title}</h2>${button('', 'dismiss', '', 'close').replace('<button', '<button aria-label="关闭弹窗"')}</header>${body}<div class="form-actions">${footer}</div></section></div>`;
  document.querySelector('.modal input,.modal button')?.focus();
}
function dismiss() {
  document.getElementById('overlay').innerHTML = '';
  lastFocus?.focus();
}
function addContext(item, prompt) {
  if (!state.attached.includes(item)) state.attached.push(item);
  if (prompt) state.prompt = prompt;
  go('draft');
  toast('已加入协作草稿，确认需求后发送');
}
function download(table = false) {
  const text = table
    ? '产品,定位,定价信息\n产品 A,通用助理,待复核\n产品 B,资料研究,待复核\n产品 C,工作执行,待补充'
    : 'KeeCo 示例报告\n\nAI 助手竞品研究\n此文件来自可点击设计原型，不是真实研究交付。\n\n结论：按任务类型评估产品，保留资料来源与不确定性。';
  const url = URL.createObjectURL(
    new Blob(['\ufeff' + text], {
      type: table ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8'
    })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = table ? '示例功能对比表.csv' : '示例报告说明.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已下载原型示例文件；正式产品下载对应原始格式');
}
function action(a, el) {
  if (a.startsWith('remove:')) {
    state.attached = state.attached.filter((x) => x !== a.slice(7));
    const text = document.querySelector('.composer textarea')?.value;
    render();
    if (text) document.querySelector('.composer textarea').value = text;
    return;
  }
  if (a.startsWith('market:')) {
    state.marketFilter = a.slice(7);
    go('market');
    return;
  }
  if (a.startsWith('cap:')) {
    state.cap = a.slice(4);
    go('capability');
    return;
  }
  if (a.startsWith('section:')) {
    const s = a.slice(8);
    if (['files', 'file'].includes(screen)) {
      state.fileFilter = s;
      go('files');
    } else if (['knowledge', 'knowledgeDetail', 'empty'].includes(screen)) {
      state.knowledgeScope = s;
      go('knowledge');
    } else if (screen === 'memory') {
      state.memoryScope = s;
      render();
    } else if (['market', 'capability'].includes(screen)) {
      state.marketFilter = s === '发现能力' ? '全部' : s;
      go('market');
    } else if (screen === 'schedule') {
      state.scheduleTab = s;
      render();
    } else if (screen === 'settings') {
      state.settingsTab = s;
      render();
    }
    return;
  }
  if (a === 'new-work') {
    state.prompt = '';
    state.attached = [];
    go('draft');
    return;
  }
  if (a === 'send') {
    const text = document.querySelector('.composer textarea')?.value.trim();
    if (!text) return;
    state.prompt = text;
    state.confirmed = false;
    go('running');
    return;
  }
  if (a === 'confirm') {
    state.confirmed = true;
    go('running');
    toast('已确认范围，继续当前工作');
    return;
  }
  if (a === 'retry') {
    state.stopped = false;
    go('running');
    return;
  }
  if (a === 'open-file') {
    go('file');
    return;
  }
  if (a === 'use-file') {
    addContext('AI 助手竞品研究报告.docx');
    return;
  }
  if (a === 'use-library') {
    addContext((state.createdLibrary || 'AI 产品研究') + '知识库');
    return;
  }
  if (a === 'use-capability') {
    addContext(state.cap || '研究助手');
    return;
  }
  if (a === 'revise') {
    addContext('AI 助手竞品研究报告.docx', '请在这份报告的基础上，补充适用场景与选择建议。');
    return;
  }
  if (a === 'minimize' || a === 'close-window') {
    go('home');
    toast('已回到桌面，工作与结果仍可从最近工作找到');
    return;
  }
  if (a === 'stop') {
    modal(
      '停止当前处理？',
      '<p>已完成的内容会保留。停止后可以补充要求，再继续处理。</p>',
      button('继续处理', 'dismiss', 'secondary') + button('停止处理', 'stop-confirm', 'primary')
    );
    return;
  }
  if (a === 'stop-confirm') {
    dismiss();
    state.stopped = true;
    go('partial');
    toast('演示：已停止后续处理，保留已有内容');
    return;
  }
  if (a === 'download' || a === 'download-table') {
    download(a === 'download-table');
    return;
  }
  if (a === 'toggle') {
    el.classList.toggle('on');
    toast('已更新演示偏好');
    return;
  }
  if (a === 'toggle-schedule') {
    state.scheduleEnabled = !state.scheduleEnabled;
    el.classList.toggle('on', state.scheduleEnabled);
    toast(state.scheduleEnabled ? '已恢复未来安排（演示）' : '已暂停未来安排，历史结果保留');
    if (screen === 'schedule') render();
    return;
  }
  if (a === 'save-schedule' || a === 'save-paused') {
    const name = document.getElementById('schedule-name').value.trim();
    if (!name) {
      toast('请填写任务名称');
      document.getElementById('schedule-name').focus();
      return;
    }
    state.scheduleName = name;
    state.scheduleEnabled = a === 'save-schedule';
    go('schedule');
    toast(
      state.scheduleEnabled ? '演示任务已启用，下一次时间可在列表查看' : '演示任务已保存为暂停'
    );
    return;
  }
  if (a === 'attach') {
    modal(
      '添加到本次协作',
      '<p>只会使用你明确选择的资料。</p>' +
        ['产品说明.pdf', '功能清单.xlsx', 'AI 产品研究知识库']
          .map(
            (t) =>
              `<label class="row"><input type="checkbox" value="${t}">${fileIcon()}<span>${t}</span></label>`
          )
          .join(''),
      button('取消', 'dismiss', 'secondary') + button('添加所选资料', 'attach-selected', 'primary')
    );
    return;
  }
  if (a === 'attach-selected') {
    const vals = [...document.querySelectorAll('.modal input:checked')].map((i) => i.value);
    if (!vals.length) {
      toast('先选择至少一份资料');
      return;
    }
    state.attached = [...new Set([...state.attached, ...vals])];
    dismiss();
    go('draft');
    toast('已添加 ' + vals.length + ' 项资料');
    return;
  }
  if (a === 'new-library') {
    modal(
      '创建知识库',
      '<label class="form-field"><span>名称</span><input id="library-name" placeholder="例如：AI 产品研究"></label><label class="form-field"><span>用途说明（可选）</span><textarea placeholder="这些资料会用于什么工作？"></textarea></label><p>创建后将直接进入知识库，继续添加资料。</p>',
      button('取消', 'dismiss', 'secondary') + button('创建并添加资料', 'create-library', 'primary')
    );
    return;
  }
  if (a === 'create-library') {
    const name = document.getElementById('library-name').value.trim();
    if (!name) {
      toast('请填写知识库名称');
      return;
    }
    state.createdLibrary = name;
    dismiss();
    go('knowledgeDetail');
    return;
  }
  if (a === 'upload' || a === 'upload-knowledge') {
    modal(
      '添加资料',
      '<div class="upload-box">' +
        icon('folder') +
        '<p>拖入文档或选择文件</p><small>此原型使用示例资料演示处理状态，不上传真实文件。</small></div>',
      button('取消', 'dismiss', 'secondary') +
        button('使用示例资料演示', 'sample-upload', 'primary')
    );
    return;
  }
  if (a === 'sample-upload') {
    dismiss();
    state.createdLibrary = '';
    go('knowledgeDetail');
    toast('示例资料已上传；解析中与可使用状态分别显示');
    return;
  }
  if (a === 'table-preview') {
    modal(
      '产品功能对比表',
      '<table class="data-table"><thead><tr><th>产品</th><th>主要定位</th><th>资料引用</th></tr></thead><tbody><tr><td>产品 A</td><td>通用助理</td><td>支持</td></tr><tr><td>产品 B</td><td>资料研究</td><td>支持</td></tr><tr><td>产品 C</td><td>工作执行</td><td>待核实</td></tr></tbody></table>',
      button('关闭', 'dismiss', 'secondary') +
        button('下载 CSV', 'download-table', 'primary', 'download')
    );
    return;
  }
  if (a === 'retry-memory') {
    const status = document.getElementById('memory-status');
    status.textContent = '正在保存…';
    setTimeout(() => {
      state.memorySaved = true;
      if (document.getElementById('memory-status'))
        document.getElementById('memory-status').textContent = '✓ 已保存，将在下一次对话中生效';
    }, 700);
    return;
  }
  if (a === 'read-all') {
    document.querySelectorAll('.notification-row').forEach((x) => x.classList.add('dim'));
    toast('通知已标记已读；待确认工作仍需处理');
    return;
  }
  if (a === 'search') {
    modal(
      '搜索工作空间',
      '<label class="search" style="width:100%">' +
        icon('search') +
        '<input aria-label="搜索工作空间" id="global-search" placeholder="搜索工作、文件或知识库"></label><div class="search-results">' +
        simpleRow('AI 助手竞品研究', '最近工作 · 已完成', 'spark', 'done') +
        simpleRow('AI 助手竞品研究报告', '文件 · 今天更新', 'file', 'file') +
        simpleRow('AI 产品研究', '知识库 · 12 份资料', 'book', 'knowledgeDetail') +
        '</div>'
    );
    return;
  }
  if (a === 'runtime') {
    modal(
      '系统运行状态',
      '<div class="row"><span class="grow">服务连接</span><span class="label">已连接</span></div><div class="row"><span class="grow">正在处理</span><strong>1 项工作</strong></div><div class="row"><span class="grow">需要你处理</span>' +
        goBtn('1 项确认 →', 'confirm', 'text-btn') +
        '</div><p>服务连接正常不等于所有工作已完成。具体结果以工作中的状态为准。</p>',
      button('知道了', 'dismiss', 'primary')
    );
    return;
  }
  if (a === 'permission') {
    modal(
      '执行权限',
      '<p>沿用当前权限设置。访问新资料、对外发送或执行需要授权的操作时，先请求你确认。</p>',
      button('知道了', 'dismiss', 'primary')
    );
    return;
  }
  if (a === 'preferences') {
    modal(
      '高级偏好',
      '<div class="settings-row"><strong>模型</strong><span class="pill">自动选择</span></div><div class="settings-row"><strong>执行方式</strong><span class="pill">系统按任务选择</span></div><p>普通工作无需调整这些选项。本原型重点展示流程，参数编辑沿用现有组件。</p>',
      button('完成', 'dismiss', 'primary')
    );
    return;
  }
  if (a === 'abilities') {
    dismiss();
    go('market');
    return;
  }
  if (a === 'voice') {
    toast('原型不调用麦克风；正式产品沿用现有语音输入');
    return;
  }
  if (a === 'configure') {
    modal(
      '连接团队知识来源',
      '<p>选择来源并完成授权后，能力才可以使用。这里不会自动申请额外权限。</p><div class="notice">原型仅展示配置入口，实际连接沿用现有授权流程。</div>',
      button('返回', 'dismiss', 'primary')
    );
    return;
  }
  if (a === 'authoring') {
    modal(
      '我创建的能力',
      '<p>能力的创建、编辑和发布保留在独立管理视图。普通用户发现能力时无需接触内部组件配置。</p><div class="row"><span class="cap-icon">' +
        icon('bot') +
        '</span><span class="grow"><strong>研究助手</strong><small>作者管理入口与“用于协作”分开</small></span></div>',
      button('返回商店', 'dismiss', 'primary')
    );
    return;
  }
  if (a === 'dismiss') dismiss();
}
document.addEventListener('click', (e) => {
  const to = e.target.closest('[data-go]'),
    act = e.target.closest('[data-action]');
  if (to) {
    dismiss();
    go(to.dataset.go);
  } else if (act) action(act.dataset.action, act);
});
document.addEventListener('input', (e) => {
  if (e.target.matches('.composer textarea')) {
    state.prompt = e.target.value;
    document.querySelector('.send').disabled = !e.target.value.trim();
  }
  if (e.target.matches('.memory-editor textarea')) {
    state.memoryText = e.target.value;
    state.memorySaved = false;
    document.getElementById('memory-status').textContent = '编辑中，离开正文后保存';
  }
  if (e.target.matches('[data-search]')) {
    if (screen === 'files') state.query = e.target.value;
    const q = e.target.value.toLowerCase();
    const elements =
      screen === 'files'
        ? document.querySelectorAll('tbody tr')
        : screen === 'market'
          ? document.querySelectorAll('.cap-card')
          : document.querySelectorAll('.library');
    elements.forEach((x) => (x.hidden = !x.textContent.toLowerCase().includes(q)));
  }
  if (e.target.id === 'global-search') {
    document
      .querySelectorAll('.search-results .row')
      .forEach(
        (x) => (x.hidden = !x.textContent.toLowerCase().includes(e.target.value.toLowerCase()))
      );
  }
});
document.addEventListener('focusout', (e) => {
  if (e.target.matches('.memory-editor textarea') && !state.memorySaved) action('retry-memory');
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'appearance') {
    mode = e.target.value;
    go('settings');
  }
  if (e.target.id === 'frequency' || e.target.id === 'schedule-time') {
    document.getElementById('next-time').textContent =
      (document.getElementById('frequency').value === '每周一' ? '10月5日 周一' : '9月29日 周二') +
      ' · ' +
      document.getElementById('schedule-time').value;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') dismiss();
  if (
    e.key === 'Enter' &&
    !e.shiftKey &&
    !e.isComposing &&
    e.target.matches('.composer textarea')
  ) {
    e.preventDefault();
    action('send');
  }
  if (e.key === 'Tab' && document.querySelector('.modal')) {
    const nodes = [
      ...document.querySelectorAll('.modal button,.modal input,.modal textarea,.modal a')
    ].filter((x) => !x.disabled);
    if (e.shiftKey && document.activeElement === nodes[0]) {
      e.preventDefault();
      nodes.at(-1).focus();
    } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
      e.preventDefault();
      nodes[0].focus();
    }
  }
});
window.addEventListener('message', (e) => {
  if (e.source === parent && e.data?.advance) {
    go(
      {
        home: 'draft',
        draft: 'running',
        running: state.confirmed ? 'done' : 'confirm',
        confirm: 'done',
        done: 'file',
        file: 'draft',
        scheduleEdit: 'schedule',
        error: 'running',
        partial: 'running'
      }[screen] || 'home'
    );
  }
});
if (!PAGES[screen]) screen = 'home';
render();
