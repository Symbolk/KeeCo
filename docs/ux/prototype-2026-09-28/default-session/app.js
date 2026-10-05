/* Independent design prototype. No runtime/API calls, business IDs, telemetry or uploads. */
const $ = (s) => document.querySelector(s);
const escapeHTML = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const icons = {
  plus: 'M12 5v14M5 12h14',
  search: 'M21 21l-4.3-4.3M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15',
  arrow: 'M12 19V5m-6 6 6-6 6 6',
  right: 'm9 5 7 7-7 7',
  close: 'm6 6 12 12M6 18 18 6',
  spark: 'm12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3L12 3',
  folder: 'M3 7V5h6l2 2h10v13H3Z',
  file: 'M6 3h8l4 4v14H6V3m8 0v5h4M9 12h6M9 16h6',
  table: 'M3 4h18v16H3ZM3 9h18M10 9v11',
  shield: 'm12 3 8 3v6c0 4-5 8-8 9-3-1-8-5-8-9V6l8-3m-4 9 3 3 5-5',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0V5m-3 6v1a6 6 0 0 0 12 0v-1m-6 7v4m-3 0h6',
  grid: 'M3 3h6v6H3ZM15 3h6v6h-6ZM3 15h6v6H3ZM15 15h6v6h-6Z',
  process: 'M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01',
  check: 'm5 12 4 4L19 6',
  stop: 'M5 5h14v14H5Z',
  clock: 'M12 8v5l3 2M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  copy: 'M9 9h12v12H9ZM15 9V3H3v12h6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  chevron: 'm6 9 6 6 6-6',
  refresh: 'M3 11a9 9 0 0 1 15-6l3 3M21 3v5h-5m5 5a9 9 0 0 1-15 6l-3-3M3 21v-5h5',
  warning: 'm12 3 10 18H2L12 3m0 5v6m0 3h.01',
  info: 'M12 11v6m0-10h.01M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0',
  chat: 'M3 4h18v13H8l-5 4V4',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m13-17a4 4 0 0 1 0 8m4 3a4 4 0 0 1 3 4v2M13 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0',
  monitor: 'M3 3h18v14H3Zm9 14v5m-4 0h8',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8m-8 4-2-2 2-4 3 1 2-4h5l1 4 3-1 3 4-2 2 2 3-3 4-3-1-1 3H9l-2-3-3 1-2-4 2-3',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  target: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0m-5 0a5 5 0 1 0-10 0 5 5 0 0 0 10 0m-5 0h.01',
  lock: 'M5 10h14v11H5Zm3 0V6a4 4 0 0 1 8 0v4',
  external: 'M14 3h7v7m-9 2 9-9M10 3H3v18h18v-7',
  book: 'M12 5C8 2 3 3 3 3v17s5-1 9 2c4-3 9-2 9-2V3s-5-1-9 2Zm0 0v17'
};
const icon = (name, cls = '') =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name] || icons.spark}"/></svg>`;
const query = new URLSearchParams(location.search);
let screen = SCREENS.some((s) => s.key === query.get('screen')) ? query.get('screen') : 'empty';
let draft = '',
  attachments = [],
  panel = '',
  queued = '',
  questionAnswered = false,
  approved = false,
  stopPending = false,
  mobileOpen = false,
  toastTimer,
  modalFocus = null,
  artifactType = 'report';
const request = '请分析这几份经营资料，整理关键指标，检查异常，并输出一份报告和汇总表。';
let submittedText = request,
  customTitle = '经营资料分析与汇总';
const files = ['经营数据 · 7–9 月.xlsx', '项目进展说明.pdf', '指标口径.md'];
let submittedFiles = [...files],
  ordinaryMode = false,
  selectedBasis = '未税金额',
  failureKind = 'file';
const activeScreens = ['running', 'goal', 'reconnecting'];
const statusByScreen = {
  empty: '',
  draft: '草稿',
  submitting: '正在提交',
  running: '正在回答',
  goal: '正在处理',
  question: '需要你补充',
  approval: '需要你授权',
  stopped: '已停止',
  failed: '未能完成',
  reconnecting: '连接恢复中',
  done: '已完成',
  artifact: '已完成',
  history: '',
  unavailable: '尚未开始'
};
if (query.get('capture') === '1') document.body.classList.add('capturing');
function setScreen(next, { keepDraft = false } = {}) {
  ordinaryMode = next === 'running';
  failureKind = 'file';
  screen = next;
  panel = next === 'artifact' ? 'artifact' : '';
  mobileOpen = false;
  stopPending = false;
  if (!keepDraft) {
    draft = next === 'draft' || next === 'unavailable' ? request : '';
    attachments = next === 'draft' || next === 'unavailable' ? [...files] : [];
  }
  if (next === 'empty') {
    queued = '';
    questionAnswered = false;
    approved = false;
    submittedText = request;
  }
  if (next === 'submitting') {
    submittedText = request;
    submittedFiles = [...files];
  }
  if (next !== 'submitting' && next !== 'empty') {
    submittedFiles = [...files];
  }
  const url = new URL(location.href);
  url.searchParams.set('screen', next);
  history.replaceState(null, '', url);
  render();
}
function toolsHTML() {
  return `<div class="design-tools"><span class="mark">DESIGN V1</span><span class="title">V1 历史提案 · 非当前研发基线</span><select id="screen-picker" aria-label="选择设计页面">${SCREENS.map((s) => `<option value="${s.key}" ${s.key === screen ? 'selected' : ''}>${s.id} · ${s.name}</option>`).join('')}</select><span class="hint">示例数据 · 不连接运行时</span><span class="grow"></span><button data-action="advance">模拟下一事件 →</button><a href="00-direction-correction.md">当前方向修正</a><a href="review.html">历史图册</a></div>`;
}
function historyItem(title, status, key, time = '') {
  return `<button class="history-item ${!['empty', 'draft', 'history', 'unavailable'].includes(screen) && title === customTitle ? 'active' : ''}" data-screen="${key}"><div class="history-title">${title}</div>${status ? `<div class="history-status"><i class="dot ${status === '已完成' ? 'gray' : status === '需要你补充' ? 'amber' : 'purple'}"></i>${status}${time ? `<span class="time">${time}</span>` : ''}</div>` : ''}</button>`;
}
function sidebarHTML() {
  return `<aside class="sidebar ${mobileOpen ? 'open' : ''}" aria-label="会话导航"><button class="new-button" data-action="new">${icon('plus')}新建对话</button><button class="search-button" data-screen="history">${icon('search')}<span>搜索对话</span><span class="kbd">⌘ K</span></button><div class="side-section"><div class="section-label"><span>今天</span><span>2</span></div>${historyItem(customTitle, ['empty', 'draft', 'history', 'unavailable'].includes(screen) ? '正在处理' : stopPending ? '正在停止' : statusByScreen[screen], 'goal', '刚刚')}${historyItem('整理下周产品评审要点', '需要你补充', 'question')}<div class="section-label" style="margin-top:22px"><span>近 7 天</span></div>${historyItem('行业资料阅读与摘要', '已完成', 'done')}${historyItem('三份方案的差异对比', '已完成', 'done')}${historyItem('产品命名与介绍文案', '', 'done')}</div><div class="side-footer"><button class="nav-link" data-boundary="collaboration">${icon('users')}协作<span class="badge">高级</span></button><button class="nav-link" data-boundary="files">${icon('folder')}文件与资料</button><button class="nav-link" data-boundary="desktop">${icon('monitor')}工作台</button><button class="nav-link" data-boundary="settings">${icon('settings')}设置与更多</button></div></aside>`;
}
function headerHTML() {
  return `<header class="app-header"><div class="brand"><button class="mobile-menu icon-button" data-action="menu" aria-label="打开会话导航">${icon('menu')}</button><button class="brand" data-action="new" aria-label="KeeCo 首页"><img src="assets/logo.svg" alt="KeeCo"></button><span class="divider"></span><span>助手</span></div><div class="header-right"><button class="runtime-pill" data-action="runtime"><i class="dot ${screen === 'unavailable' || screen === 'reconnecting' ? 'amber' : ''}"></i>${screen === 'unavailable' ? '服务待配置' : screen === 'reconnecting' ? '连接恢复中' : '服务可用'}</button><button class="icon-button" data-boundary="account" aria-label="账户"><img class="avatar" src="assets/alpine-lake.png" alt="账户头像"></button></div></header>`;
}
function sessionHeaderHTML() {
  const empty = ['empty', 'draft', 'unavailable'].includes(screen);
  return `<div class="session-header"><div class="session-heading"><h2>${screen === 'history' ? '对话记录' : empty ? '新建对话' : customTitle}</h2><span class="subtitle">${empty ? '内容发送后会自动保存' : screen === 'history' ? '查看记录不会重新执行' : stopPending ? '正在停止，请稍候' : statusByScreen[screen]}</span></div><div class="session-actions">${['running', 'goal', 'question', 'approval'].includes(screen) ? `<button class="ghost" data-action="stop" aria-label="停止当前处理" ${stopPending ? 'disabled' : ''}>${icon('stop')}<span class="action-label">${stopPending ? '正在停止' : '停止'}</span></button>` : ''}${!empty && screen !== 'history' ? `<button class="ghost" data-action="process" aria-label="查看处理过程">${icon('process')}<span class="action-label">过程</span></button><button class="ghost" data-action="artifacts" aria-label="查看产物">${icon('folder')}<span class="action-label">产物${['done', 'artifact'].includes(screen) && !ordinaryMode ? ' 2' : ''}</span></button>` : ''}${!empty && screen !== 'history' ? `<button class="icon-button" data-action="session-menu" aria-label="会话选项">${icon('chevron')}</button>` : ''}</div></div>`;
}
function attachmentHTML(names, removable = false) {
  return `<div class="attachment-row">${names.map((name, i) => `<span class="attachment">${icon(name.endsWith('xlsx') ? 'table' : 'file')}<span class="filename">${escapeHTML(name)}</span>${removable ? `<button data-remove="${i}" aria-label="移除 ${escapeHTML(name)}">×</button>` : ''}</span>`).join('')}</div>`;
}
function composerHTML(welcome = false) {
  const active = activeScreens.includes(screen) && !stopPending;
  const submitting = screen === 'submitting';
  const pending = ['question', 'approval'].includes(screen);
  let hint =
    screen === 'reconnecting'
      ? '连接恢复后可继续发送'
      : submitting
        ? '正在确认提交结果，请勿重复发送'
        : stopPending
          ? '正在停止，等待当前执行结束'
          : pending
            ? '先完成上方请求，再继续处理'
            : active
              ? '补充内容将排队，在当前步骤结束后处理'
              : 'Enter 发送 · Shift + Enter 换行';
  return `<div class="${welcome ? 'welcome-draft' : 'composer-wrap'}"><div class="composer-shell">${queued ? `<div class="queued-chip">${icon('clock')}<span>待处理补充：${escapeHTML(queued)}</span><button data-action="withdraw">撤回</button></div>` : ''}<div class="composer">${attachments.length ? attachmentHTML(attachments, true) : ''}${submitting ? `<div class="pending-line"><i class="spinner"></i>正在确认这次请求，草稿已保留</div>` : ''}<textarea id="composer-text" aria-label="对话内容" placeholder="${active ? '补充要求，或告诉我需要调整的地方…' : '告诉 KeeCo 你想做什么…'}" rows="${welcome ? '2' : '2'}" ${submitting || stopPending ? 'readonly' : ''}>${escapeHTML(draft)}</textarea><div class="composer-tools"><button class="icon-button" data-action="attach" aria-label="添加资料">${icon('plus')}</button><button class="icon-button" data-action="permissions" aria-label="执行权限">${icon('shield')}</button><span class="grow"></span><button class="icon-button tool-pink" data-action="capabilities" aria-label="选择能力">${icon('grid')}</button><button class="icon-button" data-action="mode" aria-label="处理方式">${icon('spark')}</button><button class="icon-button" data-action="voice" aria-label="语音输入">${icon('mic')}</button>${active && !draft.trim() ? `<button class="send stop" data-action="stop" aria-label="停止处理">${icon('stop')}</button>` : `<button id="send-button" class="send" data-action="send" aria-label="${active ? '发送补充' : '发送'}" ${!draft.trim() || submitting || stopPending || pending || screen === 'reconnecting' ? 'disabled' : ''}>${icon('arrow')}</button>`}</div></div><div class="composer-note"><span>${hint}</span><span class="desktop-note">重要操作会先征求你的确认</span></div></div></div>`;
}
function welcomeHTML() {
  return `<div class="welcome-wrap"><div class="welcome-kicker">${icon('spark')}从一个想法开始</div><h1>有什么想交给 KeeCo？</h1><p class="welcome-desc">说清你想得到什么，剩下的我们一步步完成。<br>需要你决定时会询问，完成后在这里交付结果。</p>${screen === 'unavailable' ? `<div class="config-state">${icon('warning')}运行服务尚未就绪，这条消息还没有发出。</div>` : ''}${composerHTML(true)}${screen === 'unavailable' ? `<div class="actions"><button class="primary" data-action="retry-service">${icon('refresh')}重新连接并发送</button><button class="secondary" data-action="runtime">检查服务配置</button></div>` : `<div class="welcome-chips"><button class="example-chip" data-example="分析这几份资料，提取核心结论，并整理一份有依据的报告。">${icon('book')}分析资料</button><button class="example-chip" data-example="整理这些表格，统一字段，检查重复和异常，输出汇总表。">${icon('table')}整理表格</button><button class="example-chip" data-example="帮我起草一份产品介绍，先根据现有资料梳理重点。">${icon('file')}起草内容</button></div>`}<div class="welcome-bottom"><span class="icon-plate">${icon('clock')}</span><div class="text"><b>接着处理之前的工作</b><span>经营资料分析与汇总 · 正在检查数据口径</span></div><button data-screen="goal">继续查看${icon('right')}</button></div></div>`;
}
function userMessageHTML(text = submittedText) {
  return `<div class="user-message">${ordinaryMode ? '' : attachmentHTML(submittedFiles)}${escapeHTML(ordinaryMode ? '这份数据里的环比和同比有什么区别？' : text)}<div class="message-meta">${screen === 'submitting' ? '提交确认中' : '你 · 14:32'}</div></div>`;
}
function assistantHTML(body, meta = 'KeeCo') {
  return `<div class="assistant-message"><span class="assistant-badge">${icon('spark')}</span><div class="message-content"><div class="byline">${meta}</div>${body}</div></div>`;
}
function goalHTML(settled = false) {
  return `<div class="goal-card"><div class="goal-label">${icon('target')}持续处理的目标</div><div class="goal-name">分析经营资料，交付指标汇总与异常检查报告</div><div class="goal-info">完成依据：资料核对完成 · 异常有出处 · 报告与汇总表可打开</div><div class="goal-foot"><span>${settled ? '目标已完成，结果已保存' : stopPending ? '正在停止，已关闭后续自动推进' : screen === 'stopped' ? '自动推进已停止' : screen === 'question' ? '等待你确认指标口径' : screen === 'approval' ? '等待你授权读取资料' : screen === 'failed' ? '部分资料不可读取，暂未完成' : '当前：核对 9 月数据口径'}</span><button data-action="process">查看过程${icon('right')}</button></div></div>`;
}
function artifactsHTML(partial = false) {
  return `<div class="artifact-list"><button class="artifact-card" data-artifact="report"><span class="artifact-icon">${icon('file')}</span><span class="artifact-info"><strong>${partial ? '指标初步核对记录' : '经营分析报告'}</strong><span>${partial ? '草稿 · 部分完成' : 'PDF · 6 页 · 版本 1'}</span></span>${icon('right')}</button><button class="artifact-card" data-artifact="table"><span class="artifact-icon table">${icon('table')}</span><span class="artifact-info"><strong>关键指标汇总</strong><span>${partial ? '工作表 · 待验证' : 'CSV · 3 项指标 · 版本 1'}</span></span>${icon('right')}</button></div>`;
}
function questionHTML() {
  return `<div class="callout"><div class="callout-head">${icon('chat')}需要你确认一个口径</div><div class="callout-body"><p>9 月的金额字段同时包含“含税金额”和“未税金额”。报告中的收入按哪一种口径统计？</p><div class="label">这会影响汇总结果与跨月对比。其余资料已整理好。</div><div class="options"><label class="option"><input type="radio" name="basis" value="未税金额" checked>使用未税金额，与前两个月保持一致</label><label class="option"><input type="radio" name="basis" value="含税金额">使用含税金额</label><label class="option"><input type="radio" name="basis" value="先列出两种口径">暂不确定，先列出两种口径</label></div><div class="actions"><button class="primary" data-action="answer">确认并继续${icon('right')}</button><button class="secondary" data-action="stop">先停止</button></div></div></div>`;
}
function approvalHTML() {
  return `<div class="callout warning"><div class="callout-head">${icon('shield')}读取一份补充资料，需要你的允许</div><div class="callout-body"><p>为核对 9 月差异，需要读取你有权访问的团队文件。这份资料还没有被读取。</p><dl class="data-grid"><dt>资料</dt><dd>财务资料 / 2026 年 9 月收入明细.xlsx</dd><dt>用途</dt><dd>核对汇总金额与项目归属</dd><dt>影响范围</dt><dd>本次读取；不修改原文件，不对外发送</dd></dl><div class="actions"><button class="primary" data-action="approve">允许本次读取</button><button class="secondary" data-action="deny">不允许</button></div><p class="small muted" style="margin:10px 0 0">拒绝后会保留已有结果，说明缺少的依据。</p></div></div>`;
}
function doneHTML() {
  return `<div class="completion-status">${icon('check')}目标已完成 · 结果已保存<button data-action="process">查看依据${icon('right')}</button></div><p style="margin-top:14px"><b>经营资料已整理完成。</b></p><p>已统一 7–9 月数据口径，整理了关键指标，并把需要人工核实的差异单独列在报告中。</p><ul class="result-points"><li>汇总收入、成本与毛利率，保留原始资料出处。</li><li>发现 2 项口径差异，报告中已标记位置与处理方式。</li><li>无法确认的数据留空，没有用推测补齐。</li></ul>${artifactsHTML()}<div class="result-footnote">已核对表格合计、单位和来源对应关系。<a href="#" data-action="process">查看处理依据 →</a></div><div class="message-footer"><button class="icon-button" data-action="copy-result" aria-label="复制结论">${icon('copy')}</button><span>14:38 · 已保存</span></div>`;
}
function conversationHTML() {
  if (screen === 'submitting')
    return (
      userMessageHTML() +
      assistantHTML(
        `<div class="status-inline"><i class="spinner"></i>正在确认提交结果…</div><p class="small muted" style="margin-top:8px">收到确认后会在这里开始处理，不需要再次发送。</p>`
      )
    );
  if (screen === 'running')
    return (
      userMessageHTML() +
      assistantHTML(
        `<p><b>环比</b>比较相邻两个周期，比如 9 月与 8 月；<b>同比</b>比较上年同期，比如今年 9 月与去年 9 月。</p><p>你这份资料只有 7–9 月的数据，可以计算月度环比。缺少去年同期数据时，暂时不能给出同比结论。</p><div class="status-inline"><i class="spinner"></i>正在补充计算示例</div>`
      )
    );
  if (['done', 'artifact'].includes(screen))
    return (
      userMessageHTML() +
      assistantHTML(
        ordinaryMode
          ? `<p><b>环比</b>比较相邻周期，<b>同比</b>比较上年同期。</p><p>例如 8 月收入 100 万元、9 月 110 万元，9 月环比增长为 (110 − 100) ÷ 100 = 10%。若缺少去年 9 月数据，不能计算同比。</p><div class="message-footer"><span>回答完成 · 已保存</span></div>`
          : doneHTML()
      )
    );
  if (screen === 'question')
    return (
      userMessageHTML() +
      assistantHTML(
        `${goalHTML()}<p style="margin:16px 0">资料已经读取完成，但有一个会影响结果的口径需要你决定。</p>${questionHTML()}`
      )
    );
  if (screen === 'approval') return userMessageHTML() + assistantHTML(approvalHTML());
  if (screen === 'stopped')
    return (
      userMessageHTML() +
      assistantHTML(
        `${goalHTML()}<div class="callout" style="margin-top:18px"><div class="callout-head">${icon('stop')}已停止</div><div class="callout-body"><p>已经保留资料整理结果和当前检查记录。不会继续执行，也不会自动开启下一轮处理。</p><div class="small muted">继续后将从“核对 9 月数据口径”接着处理；不会重复读取已确认的资料。</div><div class="actions"><button class="primary" data-action="continue">继续处理${icon('right')}</button><button class="secondary" data-action="process">查看已完成部分</button></div></div></div>`
      )
    );
  if (screen === 'failed')
    return (
      userMessageHTML() +
      assistantHTML(
        `${goalHTML()}<div class="callout error" style="margin-top:18px"><div class="callout-head">${icon('warning')}报告还没有完成</div><div class="callout-body"><p>${failureKind === 'denied' ? '本次补充资料读取未获授权，暂时不能完成跨月核对。已有结果已保留，未读取被拒绝的文件。' : '9 月明细文件无法读取，暂时不能完成跨月核对。7–8 月的指标已经整理并保存。'}</p><div class="small muted">请重新提供可读取的 9 月文件，或明确要求仅使用现有资料。</div><div class="actions"><button class="primary" data-action="replace-file">补充文件并继续</button><button class="secondary" data-action="partial">仅用已有资料继续</button></div></div></div>${artifactsHTML(true)}`
      )
    );
  return (
    userMessageHTML() +
    assistantHTML(
      `${goalHTML()}<p style="margin-top:18px">${approved ? '已获得本次读取授权，正在核对补充资料。' : questionAnswered ? `已确认你的选择：${selectedBasis}，正在继续核对。` : '我会先核对资料与统计口径，再检查异常，最后整理报告和汇总表。'}</p><ul class="progress-list"><li>${icon('check')}已读取 3 份资料，识别出月份、项目与金额字段</li><li>${icon('check')}已完成 7–8 月指标汇总</li><li>${stopPending ? icon('clock') : '<i class="spinner"></i>'}${stopPending ? '正在结束当前步骤，后续自动推进已关闭' : '正在核对 9 月收入与项目明细'}</li><li class="future"><i class="step-dot"></i>生成报告并验证汇总表</li></ul><div class="status-inline"><span class="small">${screen === 'reconnecting' ? '以上为最后确认的进度 · 14:34' : stopPending ? '收到停止确认后，会显示已停止。' : '你可以离开页面，之后从历史记录回来查看。'}</span></div>`
    )
  );
}
function historyHTML() {
  return `<div class="history-page"><div class="welcome-kicker">${icon('clock')}随时回来，接着完成</div><h1>你的对话</h1><div class="search-input">${icon('search')}<input id="history-search" aria-label="搜索历史对话" placeholder="搜索标题或对话内容…"><span class="kbd">Esc</span></div><div class="section-label" style="padding:0"><span>最近更新</span><span id="history-count">4 个对话</span></div><div class="history-results" id="history-results">${historyResults('')}</div></div>`;
}
function historyResults(term) {
  let data = [
    {
      title: customTitle,
      desc: '已整理经营资料，生成报告与汇总表',
      status: '已完成 · 2 个产物',
      key: 'done',
      date: '今天 14:38'
    },
    {
      title: '整理下周产品评审要点',
      desc: '需要确认参会对象，以便调整内容重点',
      status: '需要你补充',
      key: 'question',
      date: '今天 10:20'
    },
    {
      title: '行业资料阅读与摘要',
      desc: '完成 5 份资料的摘要与证据索引',
      status: '已完成 · 1 个产物',
      key: 'done',
      date: '昨天'
    },
    {
      title: '三份方案的差异对比',
      desc: '按成本、交付周期和约束比较方案',
      status: '已完成',
      key: 'done',
      date: '9 月 25 日'
    }
  ].filter((r) => (r.title + r.desc).includes(term));
  return data.length
    ? data
        .map(
          (r) =>
            `<button class="history-result" data-screen="${r.key}"><span class="assistant-badge">${icon(r.key === 'question' ? 'chat' : 'file')}</span><span class="result-text"><strong>${r.title}</strong><p>${r.desc}</p><div class="history-status"><i class="dot ${r.key === 'question' ? 'amber' : 'gray'}"></i>${r.status}</div></span><time>${r.date}</time>${icon('right')}</button>`
        )
        .join('')
    : `<div class="empty-results">没有找到“${escapeHTML(term)}”相关的对话。<br><span class="small">试试资料名称或更短的关键词。</span></div>`;
}
function panelHTML() {
  if (!panel) return '';
  let body = '',
    footer = '';
  if (panel === 'artifact') {
    const table = artifactType === 'table';
    body = `<div class="panel-eyebrow">会话产物 / ${table ? '汇总表' : '报告'}</div><div class="panel-title">${table ? '关键指标汇总' : '经营分析报告'}</div><div class="panel-meta"><span class="version">版本 1</span><span>今天 14:38</span><span>·</span><span>${table ? 'CSV' : 'PDF · 6 页'}</span></div><div class="preview-document"><div class="small muted" style="font-size:9px">设计预览 · 示例数据</div><h3 style="margin-top:8px">${table ? '关键指标汇总' : '7–9 月经营分析'}</h3><p>根据已确认的未税口径汇总。本预览展示交付结构，数值仅作示例。</p><table><thead><tr><th>指标</th><th>7 月</th><th>8 月</th><th>9 月</th></tr></thead><tbody><tr><td>收入 / 万元</td><td>128.4</td><td>136.8</td><td>142.6</td></tr><tr><td>成本 / 万元</td><td>82.1</td><td>87.6</td><td>91.2</td></tr><tr><td>毛利率</td><td>36.1%</td><td>36.0%</td><td>36.0%</td></tr></tbody></table>${table ? '' : `<h4>01 / 关键结论</h4><p>示例：月度收入上升，毛利率基本稳定。结论需与原始资料共同核对。</p><h4>02 / 需要关注</h4><p><span class="mini-tag">2 项口径差异</span></p><p>9 月明细口径已统一；缺少依据的项目已留空，并在附录说明。</p><h4>03 / 处理依据</h4><p>经营数据 · 7–9 月.xlsx<br>项目进展说明.pdf / 指标口径.md</p>`}</div><p>来源：本次会话的处理结果<br>后续修改生成新版本，保留原版。</p>`;
    footer = `<button class="secondary" data-action="download">${icon('download')}下载示例 CSV</button><button class="primary" data-action="revise">继续修改</button>`;
  } else if (panel === 'artifacts') {
    body = `<div class="panel-eyebrow">本次会话</div><h2>已保存的产物</h2>${['done', 'artifact', 'failed', 'stopped'].includes(screen) ? `<div style="margin-top:20px">${artifactsHTML(screen === 'failed' || screen === 'stopped')}</div><p>打开文件可查看来源、版本和修改入口。</p>` : `<p style="margin-top:20px">暂时没有可交付的文件。</p><p>生成并保存成功后会出现在这里，处理进度可在“过程”中查看。</p>`}`;
  } else {
    body = `<div class="panel-eyebrow">处理过程</div><h2>每一步都有依据</h2><p>展示已发生的操作与检查结果。模型内部推理不在这里展示。</p><ol class="timeline"><li><strong>读取与整理资料</strong><small>14:32 · 3 份资料</small><p>识别月份、项目、金额字段，记录资料出处。</p></li><li><strong>统一统计口径</strong><small>14:33 · 已完成</small><p>收入按未税金额统计，金额统一为万元。</p><details><summary>查看执行摘要</summary><code>工具：表格计算\n读取 3 份资料；完成单位换算\n未修改源文件</code></details></li><li class="active"><strong>${['done', 'artifact'].includes(screen) ? '核对数据与异常' : '核对 9 月数据'}</strong><small>${['done', 'artifact'].includes(screen) ? '14:36 · 检查通过' : '14:34 · ' + (screen === 'stopped' ? '已停止' : '处理中')}</small><p>比较汇总值与项目明细，标记口径不一致的位置。</p></li><li><strong>生成并检查交付文件</strong><small>${['done', 'artifact'].includes(screen) ? '14:38 · 2 个产物已保存' : '尚未完成'}</small><p>${['done', 'artifact'].includes(screen) ? '报告与汇总表均已生成，验证表格合计和来源映射。' : '处理完成后会给出结果结论与可打开的产物。'}</p></li></ol><div class="result-footnote">代码执行用于计算、清洗和验证；用户无需选择编程模式。</div>`;
  }
  return `<aside class="side-panel" aria-label="${panel === 'artifact' ? '产物预览' : panel === 'artifacts' ? '会话产物' : '处理过程'}"><div class="panel-header"><h3>${panel === 'artifact' ? '产物预览' : panel === 'artifacts' ? '会话产物' : '处理过程'}</h3><button class="icon-button" data-action="close-panel" aria-label="关闭侧面板">${icon('close')}</button></div><div class="panel-content">${body}</div>${footer ? `<div class="panel-footer">${footer}</div>` : ''}</aside>`;
}
function render() {
  const welcome = ['empty', 'draft', 'unavailable'].includes(screen);
  $('#design-tools').innerHTML = toolsHTML();
  $('#app').innerHTML =
    `${headerHTML()}<div class="workspace">${sidebarHTML()}<main class="main">${sessionHeaderHTML()}${screen === 'reconnecting' ? `<div class="connection-banner">${icon('warning')}<span>连接暂时中断。处理可能仍在继续，请勿重新发送。</span><button data-action="reconnect">立即重连</button></div>` : ''}<div class="session-body"><div class="conversation"><div class="scroll-region" id="conversation-scroll">${welcome ? welcomeHTML() : screen === 'history' ? historyHTML() : `<div class="thread">${conversationHTML()}</div>`}</div>${welcome || screen === 'history' ? '' : composerHTML()}</div>${panelHTML()}</div></main></div><span class="capture-note">设计稿 · 示例数据</span>`;
  bind();
}
function toast(text) {
  clearTimeout(toastTimer);
  $('#toast').textContent = text;
  $('#toast').classList.add('visible');
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3600);
}
function modal(
  title,
  content,
  actions = `<button class="primary" data-action="close-modal">知道了</button>`
) {
  modalFocus = document.activeElement;
  $('#overlay').innerHTML =
    `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-heading"><div class="modal-title"><h2 id="modal-heading">${title}</h2><button class="icon-button" data-action="close-modal" aria-label="关闭弹窗">${icon('close')}</button></div><div class="modal-content">${content}</div><div class="modal-actions">${actions}</div></section></div>`;
  bindOverlay();
  $('#overlay button')?.focus();
}
function closeModal() {
  $('#overlay').innerHTML = '';
  modalFocus?.focus();
}
function runtime() {
  modal(
    '运行服务',
    `<div class="data-grid"><span>连接</span><b>${screen === 'unavailable' ? '尚未配置' : screen === 'reconnecting' ? '正在重连' : '服务可用'}</b><span>执行方式</span><span>普通助手 · 单一运行循环</span><span>工作空间</span><span>由服务端分配与隔离</span></div><p style="margin-top:16px">这是设计演示，不检测真实运行状态。正式页面只显示经过服务端确认的状态。</p><p>配置入口将接到现有设置页；用户不需要为每次对话选择运行机制。</p>`
  );
}
function advance() {
  if (screen === 'running') {
    screen = 'done';
    ordinaryMode = true;
    render();
    toast('已模拟普通问答完成，不创建持续目标');
    return;
  }
  if (stopPending) {
    stopPending = false;
    screen = 'stopped';
    render();
    return;
  }
  const next = {
    empty: 'draft',
    draft: 'submitting',
    submitting: 'goal',
    running: 'done',
    goal: !questionAnswered ? 'question' : !approved ? 'approval' : 'done',
    question: 'approval',
    approval: 'done',
    stopped: 'goal',
    failed: 'goal',
    reconnecting: 'goal',
    done: 'artifact',
    artifact: 'history',
    history: 'empty',
    unavailable: 'submitting'
  }[screen];
  setScreen(next);
  toast('已切换到模拟事件后的状态；没有执行真实任务');
}
function send() {
  if (
    !draft.trim() ||
    screen === 'submitting' ||
    stopPending ||
    ['question', 'approval', 'reconnecting'].includes(screen)
  )
    return;
  if (activeScreens.includes(screen)) {
    queued = draft.trim();
    draft = '';
    attachments = [];
    render();
    toast('补充内容已进入演示队列；当前步骤结束后处理');
    return;
  }
  if (screen === 'unavailable') {
    toast('服务尚未就绪，草稿仍在这里');
    return;
  }
  submittedText = draft.trim();
  submittedFiles = [...attachments];
  ordinaryMode = false;
  screen = 'submitting';
  panel = '';
  render();
  toast('已提交一次。点击顶部“模拟下一事件”查看服务端确认后的页面');
}
function action(name) {
  switch (name) {
    case 'advance':
      advance();
      break;
    case 'new':
      if (draft.trim() || attachments.length)
        modal(
          '保留当前草稿',
          `<p>当前输入尚未发送。正式产品会按用户和会话隔离保存草稿。</p><p>本演示可继续编辑，或清空并展示一个新的对话。</p>`,
          `<button class="secondary" data-action="close-modal">继续编辑</button><button class="primary" data-action="discard-new">新建空白对话</button>`
        );
      else setScreen('empty');
      break;
    case 'discard-new':
      closeModal();
      setScreen('empty');
      break;
    case 'menu':
      mobileOpen = !mobileOpen;
      render();
      break;
    case 'send':
      send();
      break;
    case 'stop':
      if (screen === 'reconnecting') {
        toast('当前连接中断，停止请求尚未送达；恢复连接后再确认控制结果');
        return;
      }
      if (stopPending) return;
      stopPending = true;
      screen = 'goal';
      render();
      toast('已模拟关闭自动推进。点击“模拟下一事件”查看停止确认');
      break;
    case 'continue':
      screen = 'goal';
      stopPending = false;
      render();
      toast('已模拟用户主动继续，从保留进度接着处理');
      break;
    case 'process':
      panel = panel === 'process' ? '' : 'process';
      render();
      break;
    case 'artifacts':
      panel = panel === 'artifacts' ? '' : 'artifacts';
      render();
      break;
    case 'close-panel':
      panel = '';
      render();
      break;
    case 'answer': {
      let answer = document.querySelector('input[name=basis]:checked')?.value;
      selectedBasis = answer;
      questionAnswered = true;
      screen = 'goal';
      render();
      toast(`已模拟确认：${answer}。继续原会话处理`);
      break;
    }
    case 'approve':
      approved = true;
      screen = 'goal';
      render();
      toast('已模拟仅授权本次读取，未更改长期权限');
      break;
    case 'deny':
      failureKind = 'denied';
      screen = 'failed';
      render();
      toast('已拒绝，保留已有结果；正式版应说明本次拒绝导致的具体缺失');
      break;
    case 'reconnect':
      screen = 'goal';
      render();
      toast('已模拟恢复快照与事件，没有重新发送消息');
      break;
    case 'retry-service':
      screen = 'submitting';
      render();
      toast('演示连接恢复后，用同一请求继续确认提交');
      break;
    case 'withdraw':
      draft = queued;
      queued = '';
      render();
      $('#composer-text')?.focus();
      break;
    case 'attach':
      modal(
        '添加资料',
        `<p>正式产品复用现有资料选择与上传组件。这里仅加入演示文件，不会读取或上传你的文件。</p><div style="margin-top:16px">${attachmentHTML(files)}</div>`,
        `<button class="secondary" data-action="close-modal">取消</button><button class="primary" data-action="add-sample">加入示例资料</button>`
      );
      break;
    case 'add-sample':
      closeModal();
      attachments = [...files];
      render();
      $('#composer-text')?.focus();
      break;
    case 'replace-file':
      modal(
        '补充可读取的文件',
        `<p>正式版上传完成、扫描通过后才能提交，并恢复当前会话。</p><p>演示将把“9 月明细.xlsx”标记为资料就绪。</p>`,
        `<button class="secondary" data-action="close-modal">取消</button><button class="primary" data-action="replace-ready">模拟资料就绪并继续</button>`
      );
      break;
    case 'replace-ready':
      closeModal();
      screen = 'goal';
      render();
      toast('已模拟追加文件并继续，不创建新会话');
      break;
    case 'partial':
      draft = '仅使用已确认的 7–8 月资料继续，报告中明确说明缺少 9 月数据。';
      render();
      $('#composer-text')?.focus();
      toast('要求已放入输入框，发送前可以修改');
      break;
    case 'permissions':
      modal(
        '执行权限',
        `<p>默认在当前会话获准的资料和工作空间中处理。</p><p>读取额外受保护资料、覆盖文件或对外发送等操作，按实际权限策略单独询问。这里不暴露内部执行机制。</p><p>原型保留现有输入组件的入口位置，具体选项复用现有权限组件。</p>`
      );
      break;
    case 'capabilities':
      modal(
        '可用能力',
        `<p>正式产品复用原有能力选择器。常见任务由助手选择合适工具，不要求用户先安装或理解运行机制。</p><div class="options"><div class="option">${icon('book')}资料阅读与检索</div><div class="option">${icon('table')}计算、清洗与验证</div><div class="option">${icon('file')}内容生成与文件交付</div></div>`
      );
      break;
    case 'mode':
      modal(
        '处理方式',
        `<p><b>自动处理</b>：简单问题直接回答；需要持续执行时，在会话内显示可见的目标和当前进度。</p><p>无需在发送前选择 Session、Goal、Run、ReAct 或编程模式。</p>`
      );
      break;
    case 'voice':
      toast('边界入口：研发时复用现有语音组件；本原型不申请麦克风权限');
      break;
    case 'runtime':
      runtime();
      break;
    case 'session-menu':
      modal(
        '会话选项',
        `<label>会话标题<input class="text-field" id="rename-field" value="${escapeHTML(customTitle)}" maxlength="60"></label><p>归档和删除接现有权限及确认流程；本演示仅支持重命名。</p>`,
        `<button class="secondary" data-action="close-modal">取消</button><button class="primary" data-action="rename">保存标题</button>`
      );
      break;
    case 'rename':
      customTitle = $('#rename-field').value.trim() || customTitle;
      closeModal();
      render();
      break;
    case 'revise':
      panel = '';
      draft = '请在报告中增加一节风险与后续建议，保留现有数据口径。';
      if (screen === 'artifact') screen = 'done';
      render();
      $('#composer-text')?.focus();
      toast('修改要求已填入，确认后发送；新产物应保存为新版本');
      break;
    case 'download': {
      const blob = new Blob(
        [
          '\ufeff设计示例数据，不代表真实经营结果\n指标,7月,8月,9月\n收入（万元）,128.4,136.8,142.6\n成本（万元）,82.1,87.6,91.2\n毛利率,36.1%,36.0%,36.0%\n'
        ],
        { type: 'text/csv;charset=utf-8;' }
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'DEMO-关键指标汇总.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('下载的是设计示例 CSV，不是真实业务产物');
      break;
    }
    case 'copy-result':
      navigator.clipboard
        ?.writeText('设计示例：经营资料已整理完成。已统一数据口径，生成报告与汇总表。')
        .then(() => toast('已复制示例结论'))
        .catch(() => toast('浏览器未允许剪贴板操作'));
      break;
    case 'close-modal':
      closeModal();
      break;
  }
}
function bindOverlay() {
  $('#overlay')
    .querySelectorAll('[data-action]')
    .forEach((el) => (el.onclick = () => action(el.dataset.action)));
}
function bind() {
  document.querySelectorAll('#app [data-action],#design-tools [data-action]').forEach(
    (el) =>
      (el.onclick = (e) => {
        e.preventDefault();
        action(el.dataset.action);
      })
  );
  document
    .querySelectorAll('[data-screen]')
    .forEach((el) => (el.onclick = () => setScreen(el.dataset.screen)));
  document.querySelectorAll('[data-boundary]').forEach(
    (el) =>
      (el.onclick = () => {
        const names = {
          collaboration: '协作',
          files: '文件与资料',
          desktop: '工作台',
          settings: '设置与更多',
          account: '账户'
        };
        modal(
          names[el.dataset.boundary],
          `<p>这是保留的现有功能入口。正式产品进入对应页面，历史数据和深链接继续有效。</p><p>本次设计聚焦默认助手会话，不在原型里重新实现这部分功能。</p>`
        );
      })
  );
  $('#screen-picker').onchange = (e) => setScreen(e.target.value);
  document.querySelectorAll('[data-example]').forEach(
    (el) =>
      (el.onclick = () => {
        draft = el.dataset.example;
        render();
        $('#composer-text')?.focus();
      })
  );
  document.querySelectorAll('[data-remove]').forEach(
    (el) =>
      (el.onclick = () => {
        attachments.splice(Number(el.dataset.remove), 1);
        render();
      })
  );
  document.querySelectorAll('[data-artifact]').forEach(
    (el) =>
      (el.onclick = () => {
        artifactType = el.dataset.artifact;
        panel = 'artifact';
        render();
      })
  );
  const text = $('#composer-text');
  if (text) {
    text.oninput = (e) => {
      draft = e.target.value;
      const active = activeScreens.includes(screen);
      const button = $('.composer-tools .send');
      if (button && active) {
        button.classList.toggle('stop', !draft.trim());
        button.dataset.action = draft.trim() ? 'send' : 'stop';
        button.innerHTML = icon(draft.trim() ? 'arrow' : 'stop');
        button.setAttribute('aria-label', draft.trim() ? '发送补充' : '停止处理');
        button.disabled = screen === 'reconnecting';
      } else if (button)
        button.disabled =
          !draft.trim() ||
          screen === 'submitting' ||
          stopPending ||
          ['question', 'approval'].includes(screen);
    };
    text.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        send();
      }
    };
  }
  const search = $('#history-search');
  if (search)
    search.oninput = (e) => {
      $('#history-results').innerHTML = historyResults(e.target.value);
      const count = $('#history-results').querySelectorAll('.history-result').length;
      $('#history-count').textContent = `${count} 个对话`;
      $('#history-results')
        .querySelectorAll('[data-screen]')
        .forEach((el) => (el.onclick = () => setScreen(el.dataset.screen)));
    };
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if ($('#overlay').children.length) closeModal();
    else if (panel) {
      panel = '';
      render();
    } else if (screen === 'history') setScreen('empty');
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    setScreen('history');
    $('#history-search')?.focus();
  }
  if (e.key === 'Tab' && $('#overlay').children.length) {
    const items = [...$('#overlay').querySelectorAll('button,input,select,a')].filter(
      (el) => !el.disabled
    );
    const first = items[0],
      last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});
if (screen === 'draft' || screen === 'unavailable') {
  draft = request;
  attachments = [...files];
}
if (screen === 'artifact') panel = 'artifact';
render();
