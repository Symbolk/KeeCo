const { scenarios, categories, catalogs } = ATLAS_DATA;
const icons = {
  calendar: 'M4 5h16v15H4z M8 3v4 M16 3v4 M4 10h16 M8 14h2 M14 14h2',
  chat: 'M4 4h16v12H9l-5 4z M8 8h8 M8 12h5',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  folder: 'M3 6h7l2 2h9v12H3z',
  grid: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  users:
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M2 21v-3c0-5 14-5 14 0v3 M17 5c4 0 4 6 0 6 M19 15c3 0 3 3 3 6',
  spark: 'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  check: 'M5 12l4 4 10-10',
  plug: 'M8 3v5 M16 3v5 M6 8h12v4a6 6 0 0 1-6 6v4 M6 8v4a6 6 0 0 0 6 6',
  link: 'M9 15l6-6 M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0 M16 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0',
  code: 'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
  terminal: 'M3 4h18v16H3z M6 8l4 4-4 4 M13 16h5',
  mic: 'M8 4a4 4 0 0 1 8 0v7a4 4 0 0 1-8 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3',
  video: 'M3 6h12v12H3z M15 10l6-4v12l-6-4',
  bell: 'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5z M10 21h4',
  flow: 'M3 3h6v6H3z M15 15h6v6h-6z M6 9v9h9 M15 3h6v6h-6z M9 6h6',
  image: 'M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4 M15 7h1',
  arrow: 'M5 12h14 M14 7l5 5-5 5',
  back: 'M19 12H5 M10 7l-5 5 5 5',
  chevron: 'M9 5l7 7-7 7',
  search: 'M16 16l5 5 M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
  close: 'M6 6l12 12 M18 6L6 18',
  shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l4 2',
  alert: 'M12 3L2 21h20z M12 9v5 M12 18h.1',
  lock: 'M5 10h14v11H5z M8 10V6a4 4 0 0 1 8 0v4 M12 14v3',
  plus: 'M12 4v16 M4 12h16',
  home: 'M3 10l9-7 9 7 M5 9v12h14V9 M10 21v-7h4v7',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  cloud: 'M6 18a5 5 0 0 1-1-10 7 7 0 0 1 13-1 5 5 0 0 1 0 11z',
  stop: 'M5 5h14v14H5z',
  key: 'M9 15a6 6 0 1 1 6-6 M14 10l8 8 M18 14l-3 3 M20 16l-3 3',
  refresh: 'M20 8a8 8 0 1 0 0 8 M20 3v5h-5'
};
function ico(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name] || icons.grid}"/></svg>`;
}
function esc(x) {
  return String(x).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}
function btn(label, go = '', kind = '', icon = '') {
  return `<button class="action ${kind}" ${go ? `data-go="${go}"` : ''}>${icon ? ico(icon) : ''}${label}</button>`;
}
function badge(text, tone = '') {
  return `<span class="status ${tone || (/失败|撤销|拒绝/.test(text) ? 'bad' : /需|未授权|未就绪|未开放|等待|部分|待/.test(text) ? 'warn' : /可用|已授权|已就绪|已装载|完成/.test(text) ? 'ok' : 'neutral')}">${esc(text)}</span>`;
}
function tabs(arr, active) {
  return `<nav class="tabs" aria-label="视图">${arr.map(([label, to]) => `<button ${to ? `data-go="${to}"` : ''} class="${label === active ? 'active' : ''}"><span>${label}</span></button>`).join('')}</nav>`;
}
function head(title, meta = '', action = '', back = '') {
  return `${back ? btn('返回', back, 'back', 'back') : ''}<header class="page-head"><div><h1>${title}</h1>${meta ? `<div class="meta">${meta}</div>` : ''}</div><div class="actions">${action}</div></header>`;
}
function section(title, content) {
  return `<section class="section"><h2>${title}</h2>${content}</section>`;
}
function notice(title, desc = '', tone = '') {
  return `<div class="notice ${tone}">${ico(tone === 'bad' || tone === 'warn' ? 'alert' : tone === 'ok' ? 'check' : 'shield')}<div><p class="strong">${title}</p>${desc ? `<p>${desc}</p>` : ''}</div></div>`;
}
function kv(pairs) {
  return `<dl class="kv-list">${pairs.map(([k, v]) => `<div class="kv"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
}
function table(cols, rows) {
  return `<div class="table-wrap"><table class="data-table"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function field(label, value, type = 'text', note = '') {
  return `<div class="form-field"><label>${label}</label>${
    type === 'select'
      ? `<select aria-label="${label}">${value
          .split('|')
          .map((v) => `<option>${v}</option>`)
          .join('')}</select>`
      : `<input aria-label="${label}" type="${type}" value="${esc(value)}" ${type === 'password' ? 'readonly' : ''}>`
  }${note ? `<span class="small muted">${note}</span>` : ''}</div>`;
}
function empty(title, detail = '', action = '', icon = 'search') {
  return `<div class="empty-state">${ico(icon)}<div><h2>${title}</h2>${detail ? `<p class="muted" style="margin-top:var(--keeco-space-2)">${detail}</p>` : ''}</div>${action}</div>`;
}
function rows(items) {
  return `<div class="list">${items.map(([name, desc, status, to, icon]) => `<button class="list-row" data-go="${to}"><span class="item-icon">${ico(icon)}</span><span class="grow"><span class="item-title">${name}</span><span class="item-desc" style="display:block">${desc}</span></span>${badge(status)}${ico('chevron')}</button>`).join('')}</div>`;
}
function permission(title, desc, status, action = '管理', to = 'S33', checked = null) {
  return `<div class="permission-row">${checked !== null ? `<input type="checkbox" aria-label="${title}" ${checked ? 'checked' : ''}>` : `<span class="item-icon">${ico('shield')}</span>`}<div class="grow"><div class="strong">${title}</div><div class="item-desc">${desc}</div>${status ? `<div style="margin-top:var(--keeco-space-2)">${badge(status)}</div>` : ''}</div>${checked === null ? btn(action, to) : ''}</div>`;
}
function sideProperties(pairs) {
  return `<aside class="property-panel"><h2>安装信息</h2>${kv(pairs)}${section('相关操作', `<div class="stack">${btn('版本与更新', 'S52', '', 'clock')}${btn('调用记录', 'S60', '', 'file')}${btn('停用', 'S55', 'danger', 'stop')}</div>`)}</aside>`;
}
function detailLayout(body, pairs) {
  return `<div class="detail-grid"><div>${body}</div>${sideProperties(
    pairs || [
      ['归属', '本机所有者'],
      ['版本', '1.4.0 · 固定'],
      ['来源', 'KeeCo 内置'],
      ['运行状态', badge('已就绪')]
    ]
  )}</div>`;
}
function sidebar(s) {
  return `<aside class="global-nav"><div class="flex between" style="padding:var(--keeco-space-2)"><span class="strong">我的内容</span>${ico('plus')}</div><button class="nav-item" data-go="S01">${ico('home')}首页</button><button class="nav-item ${s.type === 'session' ? 'active' : ''}" data-go="S39">${ico('chat')}新会话</button><div class="nav-caption">项目</div><button class="nav-item" data-go="S76">${ico('folder')}产品规划</button><button class="nav-item nav-sub" data-go="S39">整理下周日程</button><button class="nav-item nav-sub" data-go="S18">应用体系讨论</button><button class="nav-item" data-go="S76">${ico('folder')}个人资料</button><div class="nav-caption">最近会话</div><button class="nav-item" data-go="S34">会前准备</button><button class="nav-item" data-go="S35">会议纪要整理</button><div class="nav-bottom"><button class="nav-item ${s.type !== 'session' && s.variant !== 'installed' ? 'active' : ''}" data-go="S01">${ico('grid')}应用商店</button><button class="nav-item ${s.variant === 'installed' ? 'active' : ''}" data-go="U03">${ico('grid')}已安装应用</button><button class="nav-item" data-go="S63">${ico('settings')}设置与管理</button><div class="nav-caption">${webExample(s) ? '账号个人 · 林知' : '本机设备 · MacBook'}</div></div></aside>`;
}
function catalog(s) {
  let key = s.variant;
  if (!catalogs[key]) key = 'system';
  let html = storeHeader(
    false,
    categories.find((c) => c[0] === key)[1],
    s.variant === 'search' ? '读取日程' : s.variant === 'empty' ? '图像风格转换' : ''
  );
  if (s.variant === 'empty')
    return (
      html +
      empty('没有找到相关条目', '试试能力名称或清除搜索条件', btn('清除搜索', 'S01', 'primary'))
    );
  if (s.variant === 'error')
    return (
      html +
      empty(
        '目录暂时无法加载',
        '网络请求失败，搜索与筛选条件已保留。',
        btn('重试', 'S01', 'primary', 'refresh'),
        'cloud'
      )
    );
  if (s.variant === 'loading')
    return (
      html +
      `<div class="list" aria-label="正在加载">${Array.from({ length: 7 }, () => `<div class="list-row"><div class="item-icon">${ico('grid')}</div><div class="grow"><div class="skeleton" style="width:30%"></div><div class="skeleton" style="width:60%"></div></div></div>`).join('')}</div>`
    );
  if (s.variant === 'offline')
    html += notice('当前离线', '显示已缓存目录。需要在线核验的远端能力暂不可用。', 'warn');
  if (s.variant === 'search')
    return (
      html +
      section(
        '系统能力',
        rows([['日程', '读取日程 · 查看本人有权访问的已开启来源', '本机可用', 'S13', 'calendar']])
      ) +
      section('可添加的来源', rows([catalogs.external[0], catalogs.external[6]]))
    );
  return html + appRows(catalogs[key], key);
}
function system(s) {
  const v = s.variant;
  let name =
    {
      members: '成员与通讯录',
      documents: '文档',
      meeting: '会议',
      messages: '会话与消息',
      tasks: '待办与任务',
      files: '文件',
      data: '数据',
      whiteboard: '白板',
      projects: '项目与代码',
      notifications: '通知'
    }[v] || '日程';
  let html = head(
    name,
    '系统应用 · KeeCo 内置',
    btn(
      v === 'calendar' ? '新建日程' : '打开',
      v === 'calendar' ? 'S15' : name === '日程' ? 'S16' : 'S18',
      'primary'
    ) + btn('更多', 'S52', '', 'more'),
    'S01'
  );
  const tabset = [
    ['来源', 'S13'],
    ['默认去向', 'S15'],
    ['谁可以使用', 'S14'],
    ['调用记录', 'S60']
  ];
  if (name === '日程' && !['calendar', 'write-failed', 'source-offline'].includes(v))
    html += tabs(
      tabset,
      v === 'permissions' ? '谁可以使用' : v === 'destination' ? '默认去向' : '来源'
    );
  if (v === 'sources')
    return (
      html +
      rows([
        ['本地日程', '新建默认保存到本机', '已开启', 'S16', 'calendar'],
        ['飞书 · 个人自建应用', '账号：林知 · 日历：我的日历', '已开启', 'S21', 'link'],
        ['飞书 · 研发中心', '企业来源 · 仅开放会议安排', '等待授权', 'S23', 'users'],
        ['CalDAV', '尚未添加外部安装', '未添加', 'S78', 'calendar']
      ]) +
      section('添加来源', btn('添加外部来源', 'S02', 'outline', 'plus'))
    );
  if (v === 'permissions')
    return (
      html +
      section(
        '执行主体',
        permission('日程助手', '读取日程 · 本地、飞书 / 我的日历 · 本任务', '已授权') +
          permission('日程助手', '新建日程 · 本地 · 长期未授权', '需授权') +
          permission('会前准备', '读取日程 · 将执行到该节点时申请', '未授权')
      )
    );
  if (v === 'destination')
    return (
      html +
      `<div class="form">${notice('外部写入仍需明确授权', '更改默认去向不会自动扩大智能体的写入权限。')}${field('新建日程默认保存到', '本地日程|飞书 · 我的日历|CalDAV · 私人日历', 'select')}${field('默认日历', '我的日程|家庭安排', 'select')}${kv(
        [
          ['修改已有日程', '写回该日程的原始来源'],
          ['授权范围', '按调用的目的地核验']
        ]
      )}<div class="form-actions">${btn('取消', 'S13')}${btn('保存', 'S50', 'primary')}</div></div>`
    );
  if (v === 'calendar' || v === 'source-offline' || v === 'write-failed') {
    html = head(
      '日程',
      '2026 年 11 月 2 日 – 11 月 4 日',
      btn('新建日程', 'S15', 'primary') + btn('来源设置', 'S13'),
      'S13'
    );
    if (v === 'source-offline')
      html += notice('飞书来源暂不可用', '当前只显示本地记录，结果不包含最新的飞书日程。', 'warn');
    if (v === 'write-failed')
      html += notice('日程未写入飞书', '原内容已保留。没有自动另存为本地日程。', 'bad');
    return (
      html +
      `<div class="calendar-grid">${[
        [
          '周一 · 11/2',
          [
            ['09:30', '项目周会', '飞书 · 研发中心'],
            ['14:00', '方案整理', '本地']
          ]
        ],
        ['周二 · 11/3', [['10:00', '产品评审', '飞书 · 我的日历']]],
        ['周三 · 11/4', [['15:00', '材料准备', '本地']]]
      ]
        .map(
          ([day, events]) =>
            `<div class="calendar-day"><h2>${day}</h2>${events.map(([time, title, source]) => `<div class="calendar-event"><p class="blue">${time}</p><p class="strong">${title}</p><p class="muted">${source}</p></div>`).join('')}</div>`
        )
        .join(
          ''
        )}</div>${v === 'write-failed' ? `<div class="form-actions">${btn('检查来源', 'S24', 'outline')}${btn('重试写入', 'S16', 'primary')}</div>` : ''}`
    );
  }
  if (v === 'members')
    return (
      html +
      tabs(
        [
          ['联系人', 'S17'],
          ['企业来源', 'S80'],
          ['谁可以使用', 'S14']
        ],
        '联系人'
      ) +
      empty(
        '还没有联系人',
        '个人通讯录可独立使用，无需加入企业。',
        btn('添加联系人', 'S80', 'primary', 'plus'),
        'users'
      )
    );
  const data = {
    documents: [
      ['应用体系设计', '本地 · 今天 11:42', '可编辑', 'S18', 'file'],
      ['产品评审材料', '飞书 · 研发中心', '外部来源', 'S19', 'file'],
      ['会议纪要 · 10 月 30 日', '本地 · 根据飞书会议记录整理', '保留来源', 'S70', 'file']
    ],
    meeting: [
      ['产品评审 · 10 月 30 日', '本地录音 · 纪要已整理', '已完成', 'S35', 'mic'],
      ['研发周会', '飞书会议记录 · 企业来源', '可读取', 'S19', 'video']
    ],
    messages: [
      ['本机会话', '共享会话系统', '已开启', 'S39', 'chat'],
      ['飞书 · 个人应用', '仅接收已绑定发送者', '已开启', 'S25', 'link'],
      ['Telegram', '尚未开启消息入口', '未开启', 'S81', 'chat']
    ],
    tasks: [
      ['整理应用授权问题', '本地 · 今天截止', '待完成', 'S39', 'check'],
      ['准备评审材料', '飞书任务 · 研发中心', '待完成', 'S19', 'check']
    ],
    files: [
      ['产品需求.pdf', '本地 · 只读预览', '可预览', 'S18', 'file'],
      ['评审附件.pdf', '飞书云空间 · 企业来源', '外部预览', 'S19', 'file']
    ],
    data: [
      ['需求跟踪表', '本地数据集', '可编辑', 'S74', 'grid'],
      ['研发任务表', '飞书多维表格 · 企业来源', '来源已开启', 'S19', 'grid']
    ],
    whiteboard: [
      ['应用治理结构', '本地画板', '可编辑', 'F01', 'grid'],
      ['评审讨论图', '飞书画板 · 企业来源', '外部来源', 'S19', 'grid']
    ],
    projects: [
      ['KeeCo', '本地文件夹 · ~/Projects/KeeCo', '本机可用', 'S76', 'code'],
      ['产品文档', 'GitHub · 指定仓库', '来源已开启', 'S79', 'folder']
    ],
    notifications: [
      ['KeeCo 通知', '本机通知中心', '已开启', 'S77', 'bell'],
      ['飞书机器人', '指定私聊 · 林知', '未开放', 'S25', 'chat'],
      ['企业微信', '研发群 · 企业来源', '未开放', 'S80', 'chat']
    ]
  };
  html += tabs(
    [
      ['内容', 'S18'],
      ['来源', v === 'notifications' ? 'S25' : 'S13'],
      ['谁可以使用', 'S14'],
      ['调用记录', 'S60']
    ],
    ['messages', 'notifications'].includes(v) ? '来源' : '内容'
  );
  return (
    html +
    rows(data[v] || data.documents) +
    section(
      v === 'projects' ? '工作区' : '来源与权限',
      v === 'projects'
        ? notice('项目文件与 Git 在工作区标签页中', '左侧项目与会话导航始终保留。')
        : kv([
            ['新建内容', '默认保存本地'],
            ['外部内容', '保留来源，修改写回原处'],
            ['智能体访问', btn('管理系统权限', 'S58')]
          ])
    )
  );
}
function external(s) {
  const v = s.variant;
  if (v === 'overview') return application({ ...s, variant: 'store-detail' });
  const names = {
    unsupported: '腾讯会议',
    mcp: '远程 MCP',
    http: 'HTTP 服务',
    caldav: 'CalDAV',
    github: 'GitHub',
    wecom: '企业微信',
    telegram: 'Telegram',
    'device-code': '外部应用'
  };
  const name = names[v] || '飞书';
  let html = head(
    name,
    '外部应用 · 本机安装',
    btn(
      v === 'overview' ? '安装' : v === 'unsupported' ? '查看宿主要求' : '管理安装',
      v === 'unsupported' ? 'S69' : v === 'overview' ? 'S47' : 'S20',
      v === 'unsupported' ? 'outline' : 'primary'
    ) + btn('更多', 'S56', '', 'more'),
    'S02'
  );
  const nav = [
    ['概览', 'U04'],
    ['安装', 'S20'],
    ['我的授权', 'S21'],
    ['来源与送达', 'S25'],
    ['特有权限', 'S26'],
    ['调用记录', 'S60']
  ];
  if (name === '飞书')
    html += tabs(
      nav,
      v === 'overview'
        ? '概览'
        : v === 'sources'
          ? '来源与送达'
          : v === 'special'
            ? '特有权限'
            : v === 'installations'
              ? '安装'
              : '我的授权'
    );
  if (v === 'overview')
    return (
      html +
      detailLayout(
        section(
          '系统应用来源',
          rows([
            ['日程', '读取日历与日程', '需开启', 'S13', 'calendar'],
            ['文档', '读取有权访问的云文档', '未开启', 'S18', 'file'],
            ['会话与消息', '机器人消息入口与回复', '未开启', 'S71', 'chat'],
            ['成员与通讯录', '企业目录同步', '企业管理', 'S80', 'users']
          ])
        ) +
          section(
            '外部特有能力',
            rows([['业务审批', '查询与发起飞书原生审批', '未授权', 'S26', 'shield']])
          ),
        [
          ['提供方', '飞书'],
          ['本宿主', '支持网页授权'],
          ['安装', '尚未安装'],
          ['发布版本', '1.4.0']
        ]
      )
    );
  if (v === 'authorization-revoked')
    return (
      html +
      notice(
        '外部账号授权已撤销',
        '相应来源与后续调用已关闭，商店安装和其他账号授权保留。',
        'warn'
      ) +
      kv([
        ['外部安装', '个人自建应用'],
        ['外部账号', '林知'],
        ['令牌与私有缓存', '按该授权范围清理'],
        ['商店安装', '保留'],
        ['其他外部授权', '不受影响']
      ]) +
      section('恢复访问', btn('重新授权', 'S22', 'outline'))
    );
  if (v === 'installations')
    return (
      html +
      rows([
        ['个人自建应用', '本机所有者 · 外部企业：个人研发团队', '已就绪', 'S21', 'link'],
        ['研发中心应用', '企业提供 · 外部企业：研发中心', '未开放', 'S63', 'users']
      ]) +
      section('安装', btn('添加外部安装', 'S47', 'outline', 'plus'))
    );
  if (v === 'authorization')
    return (
      html +
      detailLayout(
        section(
          '我的外部账号',
          rows([['林知', '个人自建应用 · 我的日历', '已授权', 'S28', 'users']])
        ) +
          section(
            '实际授予范围',
            kv([
              ['日程', '读取我的日历与日程'],
              ['文档', '未授予'],
              ['续期', '由凭据服务管理，令牌不显示']
            ])
          ) +
          `<div class="form-actions">${btn('撤销外部授权', 'S92', 'danger')}${btn('重新授权', 'S22', 'outline')}</div>`,
        [
          ['外部安装', '个人自建应用'],
          ['归属', '本机所有者'],
          ['账号', '林知'],
          ['智能体权限', btn('单独管理', 'S32')]
        ]
      )
    );
  if (v === 'oauth')
    return (
      html +
      empty(
        '等待网页授权返回',
        '请在已打开的授权页面核对账号与申请范围。',
        `<div class="actions">${btn('取消授权', 'S45')}${btn('重新打开授权页', 'S21', 'outline', 'link')}</div>`,
        'cloud'
      ) +
      kv([
        ['当前安装', '个人自建应用'],
        ['申请范围', '读取我的日历和日程'],
        ['返回任务', '整理下周日程']
      ])
    );
  if (v === 'approval')
    return (
      html +
      notice('等待外部管理员审核', '当前申请尚未通过，KeeCo 无法代替外部管理员批准。', 'warn') +
      kv([
        ['外部企业', '研发中心'],
        ['外部应用', '研发中心应用'],
        ['申请范围', '读取日程'],
        ['原任务', '整理下周日程 · 等待中']
      ]) +
      section(
        '下一步',
        `<div class="actions">${btn('检查审核状态', 'S21', 'outline', 'refresh')}${btn('返回会话', 'S41')}</div>`
      )
    );
  if (v === 'expired' || v === 'mismatch')
    return (
      html +
      notice(
        v === 'expired' ? '外部授权已失效' : '返回账号与原绑定不一致',
        v === 'expired'
          ? '此安装的后续调用已暂停。重新授权后将重新核验范围。'
          : '原绑定为林知，返回账号为陈禾。尚未替换原授权。',
        'bad'
      ) +
      kv([
        ['外部安装', '个人自建应用'],
        ['原绑定账号', '林知'],
        ['受影响来源', '日程 / 我的日历'],
        ['使用授权', '保留记录，当前不能调用']
      ]) +
      `<div class="form-actions">${btn('返回', 'S21')}${btn('重新授权', 'S22', 'primary')}</div>`
    );
  if (v === 'sources')
    return (
      html +
      section(
        '来源',
        permission('日程', '个人自建应用 / 林知 / 我的日历', '已开启', '配置', 'S13') +
          permission('文档', '读取该账号有权访问的文档', '未开启', '开启', 'S21') +
          permission('成员与通讯录', '研发中心安装 · 仅管理员可开放', '未开放', '管理', 'S80')
      ) +
      section(
        '送达与入口',
        permission('会话消息入口', '只接受已绑定的发送者；回复到原会话', '未开启', '配置', 'S71') +
          permission('通知送达', '目的地：林知的私聊', '未开放', '配置', 'S77')
      )
    );
  if (v === 'special')
    return (
      html +
      notice('系统能力在对应系统应用中授权', '日程、文档、通讯录等权限不在这里重复委托。') +
      permission('查询业务审批', '日程助手 · 个人自建应用 / 林知', '未授权', '授权', 'S33') +
      permission('发起业务审批', '需指定审批定义及提交范围', '未授权', '授权', 'S33')
    );
  if (v === 'unsupported')
    return (
      html +
      notice(
        '当前设备不满足 CLI 宿主要求',
        '此安装方式不可用，不会自动切换到其他认证方式。',
        'warn'
      ) +
      kv([
        ['当前宿主', 'Web 浏览器'],
        ['要求', '受支持的桌面宿主与已验证 CLI'],
        ['其他方式', '可独立配置受支持的日程来源']
      ]) +
      section('日程来源', btn('查看 CalDAV', 'S78', 'outline'))
    );
  if (v === 'accounts')
    return (
      html +
      section(
        '选择本次调用的账号',
        rows([
          ['林知 · 个人研发团队', '个人自建应用 / 我的日历', '本人授权', 'S21', 'users'],
          ['林知 · 研发中心', '企业安装 / 会议日历', '需企业开放', 'S23', 'users']
        ])
      ) +
      notice('选择仅影响本次来源绑定', '不会改变本地数据归属，也不会沿用另一账号的令牌。')
    );
  if (v === 'device-code')
    return (
      html +
      notice('在外部平台完成授权', '这里只展示流程设计。图纸中的代码不可用于真实授权。') +
      kv([
        ['授权地址', '提供方返回的验证页面'],
        ['设备码', 'XXXX-XXXX'],
        ['状态', '等待确认'],
        ['返回后', '核验账号与实际授予范围']
      ]) +
      `<div class="form-actions">${btn('取消', 'S45')}${btn('已完成，检查状态', 'S21', 'primary')}</div>`
    );
  if (v === 'github')
    return (
      html +
      section('外部安装', rows([['个人项目', 'GitHub App 安装 · 林知', '已安装', 'S28', 'code']])) +
      section(
        '仓库范围',
        permission('keeco-notes', '仅此仓库 · 读取内容与变更', '已开放', '管理', 'S33') +
          permission('product-plans', '尚未开放', '未开放', '管理', 'S33')
      ) +
      notice('智能体使用项目与代码系统权限', '更换仓库或扩大写入范围时重新判定。')
    );
  if (v === 'wecom')
    return (
      html +
      notice(
        '企业安装默认不开放',
        '安装和配置完成后，管理员仍需逐项开放系统来源与特有权限。',
        'warn'
      ) +
      kv([
        ['KeeCo 企业', '研发中心'],
        ['外部企业', '明确绑定的企业微信企业'],
        ['登录', '身份层能力，不授予应用权限'],
        ['通讯录来源', '未开放'],
        ['消息入口', '未开放']
      ]) +
      `<div class="form-actions">${btn('按权限项开放', 'S64', 'primary')}</div>`
    );
  const config =
    v === 'mcp'
      ? [
          ['服务名称', '资料服务'],
          ['服务地址', 'https://mcp.example.com'],
          ['认证方式', '网页授权|安全输入', 'select']
        ]
      : v === 'http'
        ? [
            ['服务名称', '内部资料接口'],
            ['允许来源', 'https://api.example.com'],
            ['API 令牌', 'design-only', 'password']
          ]
        : v === 'caldav'
          ? [
              ['日历服务', 'https://calendar.example.com'],
              ['用户名', 'linzhi'],
              ['应用密码', 'design-only', 'password']
            ]
          : [
              ['机器人名称', '资料助手'],
              ['机器人令牌', 'design-only', 'password'],
              ['允许的发送者', '仅已绑定身份', 'select']
            ];
  return (
    html +
    `<div class="form">${config.map((f) => field(...f)).join('')}${notice(v === 'telegram' ? '未绑定发送者不能执行任务' : '秘密由凭据服务保管', v === 'mcp' ? '远程工具只按已确认的声明和权限使用。' : '保存后仍需核验可用性；配置不自动授予智能体权限。')}${
      v === 'mcp'
        ? section(
            '声明的特有能力',
            kv([
              ['资料查询', '读取指定资料库'],
              ['资料写入', '未开放']
            ])
          )
        : ''
    }<div class="form-actions">${btn('取消', 'S02')}${btn('保存', 'S50', 'primary')}</div></div>`
  );
}
function detail(s) {
  const v = s.variant;
  const title = v.startsWith('agent')
    ? '日程助手'
    : v === 'workflow'
      ? '会前准备'
      : v === 'skill'
        ? '会议纪要整理'
        : v === 'model'
          ? '通用文本模型'
          : v === 'plugin'
            ? '日程实现'
            : ['revoked', 'disabled'].includes(v)
              ? '日程助手'
              : ['cleanup', 'removed'].includes(v)
                ? '飞书'
                : '安装设置';
  const meta = v.startsWith('agent')
    ? '智能体 · 本机安装 · 1.4.0'
    : v === 'workflow'
      ? '工作流 · 已发布 · 1.2.0'
      : v === 'skill'
        ? '技能 · 已安装 · 1.0.0'
        : v === 'model'
          ? '模型 · 网关接入'
          : v === 'plugin'
            ? 'Cordis 插件 · KeeCo 内置'
            : '本机安装';
  let html = head(
    title,
    meta,
    btn(
      v === 'agent'
        ? '发起任务'
        : v === 'skill'
          ? '版本设置'
          : v === 'workflow'
            ? '运行'
            : v === 'cleanup'
              ? '重试清理'
              : '设置',
      v === 'agent' || v === 'workflow' ? 'S39' : v === 'cleanup' ? 'S89' : 'S52',
      'primary'
    ) + btn('更多', 'S56', '', 'more'),
    v === 'model' ? 'S06' : v === 'plugin' ? 'S07' : v === 'skill' ? 'S04' : 'S03'
  );
  if (v === 'agent' || v.startsWith('agent-permissions')) {
    html += tabs(
      [
        ['使用方式', 'S31'],
        ['应用权限', 'S32'],
        ['设置', 'S50'],
        ['调用记录', 'S60']
      ],
      v === 'agent' ? '使用方式' : '应用权限'
    );
    if (v.startsWith('agent-permissions'))
      return (
        html +
        notice('权限只授予当前智能体', '日程助手只能在你的资源权限及已授予范围内行动。') +
        permission(
          '读取日程',
          '本地 + 飞书 / 我的日历 · 本任务',
          v === 'agent-permissions-revoked' ? '已撤销' : '已授权',
          v === 'agent-permissions-revoked' ? '重新授权' : '撤销',
          v === 'agent-permissions-revoked' ? 'S33' : 'S90'
        ) +
        permission('新建日程', '目的地：本地 · 尚无长期授权', '未授权', '授权', 'S33') +
        permission('发送通知', '目的地：飞书 / 林知私聊', '未授权', '授权', 'S33') +
        section('声明之外', `<p class="muted">此版本未声明读取文档，不能申请或调用该权限。</p>`)
      );
    return (
      html +
      detailLayout(
        section(
          '可委托任务',
          `<p>整理指定时间范围的日程，标出冲突，并按确认的目的地起草新安排。</p>`
        ) +
          section(
            '声明的使用方式',
            kv([
              ['读取', '日程 · 本人有权访问的已开启来源'],
              ['新建', '日程 · 默认本地，外部目的地须明确'],
              ['送达', '通知 · 指定私聊或本机通知'],
              ['模型', '使用已授权的通用文本模型']
            ])
          ) +
          section(
            '依赖',
            rows([
              ['会议准备方法', '技能 · 1.0.0', '已就绪', 'S35', 'file'],
              ['日程', '系统应用', '已就绪', 'S13', 'calendar']
            ])
          )
      )
    );
  }
  if (v === 'workflow')
    return (
      html +
      detailLayout(
        section(
          '编排',
          `<div>${[
            ['读取会议日程', '日程读取 · 执行时按需申请'],
            ['整理已有材料', '文档读取 · 指定文件'],
            ['生成会前清单', '文档新建 · 本地']
          ]
            .map(
              ([t, d], i) =>
                `<div class="workflow-node"><span class="step-dot">${i + 1}</span><div><div class="strong">${t}</div><div class="item-desc">${d}</div></div></div>`
            )
            .join('')}</div>`
        ) +
          section(
            '权限范围',
            notice('节点需求不等于已授权', '只有执行到需要该能力的节点时，才申请缺少的授权。')
          ),
        [
          ['归属', '本机所有者'],
          ['发布版本', '1.2.0'],
          ['策略', '固定'],
          ['触发方式', '手动；定时需明确授权']
        ]
      )
    );
  if (v === 'skill')
    return (
      html +
      detailLayout(
        section(
          '会议纪要整理',
          `<div class="stack"><p>根据逐字稿与原始录音整理会议记录，结论附可核对的来源。</p><h2>处理步骤</h2><p>1. 核对会议主题、参与者及时间。</p><p>2. 按议题整理事实、讨论结论与分歧。</p><p>3. 提取明确的待办、负责人和期限；未明确的信息保留未确定状态。</p><p>4. 保存纪要，并保留原始转写或录音引用。</p></div>`
        ) +
          section(
            '引用能力',
            kv([
              ['读取', '会议记录、文档'],
              ['写入', '本地文档'],
              ['权限', '由加载该技能的具体执行主体另行申请']
            ])
          )
      )
    );
  if (v === 'model')
    return (
      html +
      `<div class="form">${field('网关资源', '个人文本模型|企业文本模型', 'select')}${field('模型标识', 'text-model')}${field('访问凭据', 'design-only', 'password')}${field('调用预算', '沿用当前网关预算', 'select')}${notice('验证会发起实际模型调用', '验证遵守资源权限与计量；安装本身不授予模型访问权。')}<div class="form-actions">${btn('检查配置', 'S69', 'outline')}${btn('保存', 'S50', 'primary')}</div></div>`
    );
  if (v === 'plugin')
    return (
      html +
      detailLayout(
        section(
          '当前宿主',
          kv([
            ['装载状态', badge('已装载')],
            ['安装版本', '1.4.0'],
            ['生效版本', '1.4.0'],
            ['宿主', 'MacBook · 本机'],
            ['实现条目', '日程操作、来源端口']
          ])
        ) +
          section(
            '被依赖',
            rows([
              ['日程', '系统应用 · 基础能力', '使用中', 'S13', 'calendar'],
              ['日程助手', '智能体', '使用中', 'S31', 'spark']
            ])
          ) +
          notice('基础实现不能直接卸载', '需要先处理依赖关系；不会删除日程业务内容。'),
        [
          ['归属', '本机所有者'],
          ['来源', '受信内置'],
          ['执行方式', 'Cordis 装载'],
          ['管理范围', '受保护基础能力']
        ]
      )
    );
  if (v === 'disabled')
    return (
      html +
      notice('日程助手已停用', '新的任务与旧任务的后续相关调用均被拒绝。', 'warn') +
      kv([
        ['安装版本', '1.4.0 · 保留'],
        ['配置与授权', '保留记录，不能用于当前调用'],
        ['已执行结果', '保留实际回执，不自动回滚']
      ]) +
      section('恢复使用', btn('查看安装设置', 'S50', 'outline'))
    );
  if (v === 'removed')
    return (
      head('飞书', '已卸载', btn('重新安装', 'S47', 'primary'), 'S02') +
      notice('此安装已卸载，缓存清理完成', '个人自建应用已退出；其他外部安装不受影响。', 'ok') +
      kv([
        ['能力准入', '已关闭'],
        ['容器密钥', '已销毁，不能恢复缓存'],
        ['缓存与附件', '已删除'],
        ['本地业务内容', '保留原归属和来源限制'],
        ['调用与授权审计', '按治理规则保留']
      ])
    );
  if (v === 'revoked')
    return (
      html +
      notice('此版本已撤销', '新的任务及旧任务的后续相关调用都已被拒绝。', 'bad') +
      kv([
        ['撤销版本', '1.4.0'],
        ['处理建议', '选择仍受支持的已验证版本'],
        ['已执行结果', '保留实际回执，不自动回滚'],
        ['任务版本绑定', '保留用于追溯，不授予执行权']
      ]) +
      section('处理', btn('查看版本', 'S52', 'outline'))
    );
  if (v === 'cleanup')
    return (
      html +
      notice(
        '访问已关闭，文件清理尚未完成',
        '容器密钥已销毁；无法恢复原缓存。文件占用解除后可重试删除。',
        'warn'
      ) +
      kv([
        ['安装', '个人自建应用'],
        ['能力准入', '已关闭'],
        ['容器密钥', '已销毁'],
        ['缓存文件', '等待文件占用解除'],
        ['本地纪要', '保留原归属与来源限制']
      ])
    );
  return (
    html +
    `<div class="form">${notice(v === 'save-failed' ? '设置未保存' : '设置已保存，尚未生效', v === 'save-failed' ? '存储失败，输入仍保留，当前运行配置未改变。' : '新的配置正在准备。当前已运行调用保留原配置绑定。', v === 'save-failed' ? 'bad' : 'warn')}${field('来源刷新方式', '按需读取|定时同步', 'select')}${field('配置版本', '修订 8')}${kv(
      [
        ['已保存配置', v === 'save-failed' ? '仍为修订 7' : '修订 8'],
        ['当前生效', '修订 7'],
        ['运行状态', '保留当前可用版本']
      ]
    )}<div class="form-actions">${btn('返回', 'S19')}${btn(v === 'save-failed' ? '重新保存' : '查看生效状态', v === 'save-failed' ? 'S50' : 'S69', 'primary')}</div></div>`
  );
}
function session(s) {
  const v = s.variant;
  let body = `<div class="session-head flex between"><h1>整理下周日程</h1><div class="actions">${btn('应用权限', 'S32', '', 'shield')}${btn('工作区', 'S16', '', 'grid')}</div></div><div class="conversation"><div class="message user"><p>帮我整理下周的安排，有冲突的标出来，再把准备事项发到我的飞书私聊。</p></div><div class="message"><div class="small muted" style="margin-bottom:var(--keeco-space-3)">日程助手</div>`;
  const heading = {
    batch: '需要授权',
    partial: '选择要允许的操作',
    missing: '需要添加日程来源',
    expanded: '需要确认新的目的地',
    denied: '企业未开放此权限',
    resumed: '已完成日程整理',
    cancelled: '授权已取消',
    callback: '无法接受此授权决定'
  }[v];
  if (v === 'resumed' || v === 'resumed-partial')
    body += `<p>下周有一处时间冲突：</p>${section(
      '周一 · 11 月 2 日',
      rows([
        ['09:30 项目周会', '飞书 · 研发中心 · 与方案评审重叠', '需要调整', 'S16', 'calendar'],
        ['09:45 方案评审', '飞书 · 我的日历', '需要调整', 'S16', 'calendar']
      ])
    )}${v === 'resumed-partial' ? notice('已读取日程，未发送消息', '本次只批准了日程读取，发送权限未获批准。', 'ok') : notice('准备事项已发送到你的飞书私聊', '按本任务授权执行，读取与发送分别保留调用回执。', 'ok')}${btn('查看调用记录', 'S60', '', 'file')}`;
  else {
    body += `<div class="auth-card"><div class="flex between"><h2>${heading}</h2>${ico(v === 'denied' || v === 'callback' ? 'lock' : 'shield')}</div><div class="auth-context"><span>执行主体：日程助手</span><span>发起人：本机所有者</span></div>`;
    if (v === 'batch' || v === 'partial')
      body +=
        permission(
          '读取日程',
          '范围：本地 + 飞书 / 林知 / 我的日历<br>用途：整理 11 月 2 日至 8 日的安排',
          '',
          '',
          '',
          v === 'partial'
        ) +
        permission(
          '发送准备事项',
          '目的地：飞书 / 个人自建应用 / 林知私聊<br>用途：发送本次整理的准备清单',
          '',
          '',
          '',
          false
        ) +
        `<p class="small muted" style="margin-top:var(--keeco-space-4)">只授予选中的权限；本任务结束后临时授权失效。</p><div class="form-actions actions">${btn('拒绝', 'S45')}${btn('仅本次允许', 'S44', 'outline requires-selection')}${btn('允许本任务', 'S44', 'primary requires-selection')}</div>`;
    if (v === 'missing')
      body +=
        kv([
          ['缺少能力', '日程 / 外部来源'],
          ['可选来源', '飞书、CalDAV'],
          ['当前状态', '尚未安装或尚未开启来源']
        ]) +
        `<div class="form-actions">${btn('暂不添加', 'S45')}${btn('选择并安装', 'S19', 'primary')}</div>`;
    if (v === 'expanded')
      body +=
        notice('目的地已超出原授权', '原授权仅允许发送到林知私聊，本次请求发送到研发群。', 'warn') +
        kv([
          ['新增目的地', '飞书 / 研发中心 / 研发群'],
          ['发送内容', '本次整理的准备清单'],
          ['原授权', '继续有效，仅覆盖个人私聊']
        ]) +
        `<div class="form-actions">${btn('拒绝新范围', 'S40')}${btn('仅本次允许', 'S44', 'primary')}</div>`;
    if (v === 'denied')
      body +=
        notice(
          '研发中心未开放机器人发送权限',
          '个人批准不能越过企业上限，此步骤尚未执行。',
          'bad'
        ) +
        kv([
          ['资源', '飞书 / 研发中心'],
          ['操作', '发送准备事项'],
          ['其他步骤', '已授权的日程读取不受影响']
        ]) +
        `<div class="form-actions">${btn('管理权限', 'S63', 'outline')}${btn('跳过发送', 'S40')}</div>`;
    if (v === 'cancelled')
      body +=
        kv([
          ['授权决定', '已取消'],
          ['本次操作', '未执行'],
          ['任务', '等待新的决定；恢复前重新核验']
        ]) +
        `<div class="form-actions">${btn('结束任务', 'S03')}${btn('重新申请', 'S39', 'primary')}</div>`;
    if (v === 'callback')
      body +=
        notice('点击者不是此请求的批准人', '此决定未生效。请由原发起人在 KeeCo 中处理。', 'bad') +
        kv([
          ['请求', '整理下周日程'],
          ['当前状态', '仍等待有效决定'],
          ['重复回调', '不会产生第二次结算']
        ]) +
        `<div class="form-actions">${btn('返回待处理', 'S58', 'outline')}</div>`;
    body += '</div>';
  }
  return (
    body +
    `</div></div><div class="composer"><textarea aria-label="会话输入" placeholder="继续这个任务…"></textarea><div class="composer-tools"><span class="flex">${ico('plus')} 日程助手 <span>·</span> 帮我批准</span>${btn('发送', 'S39', '', 'arrow')}</div></div>`
  );
}
function modal(s) {
  const v = s.variant;
  if (v === 'native-install')
    return (
      '<div class="overlay"><section class="modal" role="dialog" aria-modal="true" aria-label="安装日程助手"><div class="modal-head"><h2>安装日程助手</h2><button class="icon-button" aria-label="关闭弹窗" data-go="V08">' +
      ico('close') +
      '</button></div>' +
      kv([
        ['安装到', '本机'],
        ['版本', '1.4.0'],
        ['运行前提', '此设备已具备'],
        ['依赖', '随安装准备'],
        ['权限', '使用时询问']
      ]) +
      '<footer class="modal-foot">' +
      btn('取消', 'V08') +
      btn('安装', 'V05', 'primary') +
      '</footer></section></div>'
    );
  if (v === 'app-grant') return applicationGrant(s);
  const titles = {
    'long-grant': '授权给日程助手',
    dependency: '依赖版本冲突',
    install: '安装飞书',
    preparing: '正在准备安装',
    'install-failed': '安装未完成',
    update: '更新日程助手',
    version: '版本策略',
    restart: '更新需要重启',
    disable: '停用日程助手',
    uninstall: '卸载飞书',
    'enterprise-grant': '开放企业权限项',
    'revoke-grant': '撤销读取日程授权',
    'revoke-external': '撤销外部账号授权'
  };
  let content = '',
    actions = '',
    cancel = 'S19';
  if (v === 'revoke-grant') {
    cancel = 'S32';
    content =
      notice(
        '后续读取日程将被拒绝',
        '仅影响日程助手的这一项使用授权，不停用智能体或应用安装。',
        'warn'
      ) +
      kv([
        ['执行主体', '日程助手'],
        ['权限项', '读取日程'],
        ['范围', '本地 + 飞书 / 我的日历'],
        ['保留', '其他授权、版本配置和已执行结果']
      ]);
    actions = btn('撤销授权', 'S91', 'danger-solid');
  }
  if (v === 'revoke-external') {
    cancel = 'S21';
    content =
      notice(
        '此账号授权对应的来源将不可用',
        '只影响个人自建应用中的林知账号，不卸载飞书或撤销其他账号授权。',
        'warn'
      ) +
      kv([
        ['外部安装', '个人自建应用'],
        ['外部账号', '林知'],
        ['影响', '此授权的令牌、日程来源及私有缓存'],
        ['保留', '商店安装、其他外部安装、本地业务内容']
      ]);
    actions = btn('撤销外部授权', 'S93', 'danger-solid');
  }
  if (v === 'long-grant') {
    cancel = 'S32';
    content =
      kv([
        ['执行主体', '日程助手'],
        ['权限项', '读取日程']
      ]) +
      field('来源范围', '本地 + 飞书 / 我的日历|仅本地', 'select') +
      field('有效期', '请选择期限|7 天|30 天|长期', 'select') +
      `<label class="check-consequence"><input type="checkbox" data-confirm>我确认将以上范围授权给此智能体</label>`;
    actions = btn('保存授权', 'S32', 'primary requires-confirmation');
  }
  if (v === 'dependency') {
    content =
      notice(
        '所需版本无法同时生效',
        '日程助手要求日程实现 2.x，已有工作流仍固定依赖 1.x。',
        'bad'
      ) +
      table(
        ['安装', '所需版本', '当前状态'],
        [
          ['日程助手', '2.x', '待安装'],
          ['会前准备', '1.4.0', '使用中']
        ]
      ) +
      section('处理方式', `<p>先更新会前准备的依赖，或选择兼容的日程助手版本。</p>`);
    actions = btn('查看兼容版本', 'S52', 'primary');
  }
  if (v === 'install') {
    content =
      kv([
        ['安装归属', '本机所有者'],
        ['发布版本', '1.4.0 · 已核验发布'],
        ['版本策略', '固定版本'],
        ['存储位置', '本机应用数据目录']
      ]) +
      section('必需依赖', rows([['飞书实现', '凭据与来源适配 · 1.4.0', '待装载', 'S37', 'plug']])) +
      notice('安装不授予使用权限', '安装后可在应用中配置与授权，也可等实际使用时按需确认。');
    actions = btn('安装', 'S48', 'primary');
  }
  if (v === 'preparing') {
    content = `<ol class="step-list">${[
      ['发布内容核验', '已完成', true],
      ['依赖准备', '已完成', true],
      ['宿主装载', '进行中', false],
      ['提交生效修订', '等待前一步', false]
    ]
      .map(
        ([t, d, done], i) =>
          `<li><span class="step-dot ${done ? 'done' : ''}">${done ? ico('check') : i + 1}</span><div><div class="strong">${t}</div><div class="item-desc">${d}</div></div></li>`
      )
      .join(
        ''
      )}</ol><p class="small muted" style="margin-top:var(--keeco-space-4)">准备完成后，仍需完成外部授权与来源配置。</p>`;
    actions = btn('查看准备结果', 'U04', 'outline');
  }
  if (v === 'install-failed') {
    content =
      notice('宿主准备失败', '系统密钥库暂不可用；当前安装尚未生效。', 'bad') +
      kv([
        ['已完成', '发布内容核验、依赖准备'],
        ['未完成', '凭据保管初始化、宿主就绪'],
        ['重试', '继续同一安装操作，不重复创建安装']
      ]);
    actions = btn('重试准备', 'S48', 'primary');
  }
  if (v === 'update') {
    cancel = 'S31';
    content =
      kv([
        ['当前版本', '1.4.0'],
        ['候选版本', '1.5.0'],
        ['旧任务', '保留 1.4.0 的执行绑定']
      ]) +
      section(
        '声明变化',
        table(
          ['权限／范围', '当前', '新版本'],
          [
            ['读取日程', '本人已开启来源', '不变'],
            ['新建日程', '本地', '新增：指定飞书日历'],
            ['发送通知', '指定私聊', '不变']
          ]
        )
      ) +
      notice('新增范围不会自动获得授权', '更新后首次写入外部日历时，须重新确认目的地。', 'warn');
    actions = btn('准备更新', 'S53', 'primary');
  }
  if (v === 'version') {
    cancel = 'S31';
    content = `<label class="radio-choice"><input type="radio" name="version-policy" checked><span><span class="strong">固定已安装版本</span><span class="item-desc" style="display:block">当前版本 1.4.0，更新前由你决定。</span></span></label><label class="radio-choice"><input type="radio" name="version-policy"><span><span class="strong">跟随最新生效版本</span><span class="item-desc" style="display:block">兼容性与依赖核验后，新任务采用新版本。</span></span></label>${notice('版本更新不会扩大权限', '新权限、来源或目的地仍按需确认。')}`;
    actions = btn('保存策略', 'S50', 'primary');
  }
  if (v === 'restart') {
    content =
      notice(
        '候选已准备，宿主需要重启',
        '当前宿主不支持此实现的热装载。重启前旧版继续服务，除非已被撤销。',
        'warn'
      ) +
      kv([
        ['当前生效', '1.4.0'],
        ['候选版本', '1.5.0'],
        ['现有任务', '恢复时保持原绑定并复核权限']
      ]);
    actions = btn('安排重启', 'S69', 'primary');
  }
  if (v === 'disable') {
    cancel = 'S31';
    content =
      notice(
        '后续相关调用将被拒绝',
        '包含已启动任务中的下一次调用；已经产生的外部结果不回滚。',
        'warn'
      ) +
      kv([
        ['执行主体', '日程助手'],
        ['影响', '新任务与旧任务后续调用'],
        ['保留', '安装、配置、授权记录与业务内容']
      ]);
    actions = btn('停用', 'S88', 'danger-solid');
  }
  if (v === 'uninstall') {
    content =
      notice(
        '将销毁此安装的缓存密钥',
        '清理后的外部缓存无法恢复。本地创作的文档与纪要保留来源限制。',
        'bad'
      ) +
      kv([
        ['卸载范围', '飞书 · 个人自建应用'],
        ['关闭', '日程来源、消息入口与后续调用'],
        ['删除', '此安装的缓存、索引与附件'],
        ['保留', '本地文档、会话、授权与调用审计'],
        ['不影响', '研发中心的企业安装']
      ]) +
      `<label class="check-consequence"><input type="checkbox" data-confirm>我已了解缓存密钥销毁不可恢复</label>`;
    actions = btn('卸载并清理', 'S57', 'danger-solid requires-confirmation');
  }
  if (v === 'enterprise-grant') {
    cancel = 'S63';
    content =
      kv([
        ['企业', '研发中心'],
        ['外部安装', '企业飞书应用']
      ]) +
      permission('开放日程来源', '系统应用：日程 · 范围：会议日历', '', '', '', false) +
      permission('开放通知送达', '系统应用：通知 · 目的地：研发群', '', '', '', false) +
      field('适用成员', '指定成员或团队|研发团队', 'select') +
      notice('开放只确定企业资源上限', '成员的个人外部授权及对智能体的委托仍单独核验。');
    actions = btn('保存开放范围', 'S63', 'primary requires-selection');
  }
  return `<div class="overlay"><section class="modal ${['version', 'disable', 'restart'].includes(v) ? 'narrow' : ''}" role="dialog" aria-modal="true" aria-label="${titles[v]}"><div class="modal-head"><h2>${titles[v]}</h2><button class="icon-button" aria-label="关闭弹窗" data-go="${cancel}">${ico('close')}</button></div>${content}<footer class="modal-foot">${btn(v === 'preparing' ? '取消安装' : '取消', cancel)}${actions}</footer></section></div>`;
}
function governance(s) {
  const v = s.variant;
  if (v === 'publish')
    return (
      head('发布应用', '', '', 'S66') +
      rows([
        ['受信开发者工具', '产物校验通过后自动发布', '免人工审核', 'V01', 'code'],
        ['外部来源', '扫描通过后发布', '需扫描', 'V02', 'shield']
      ])
    );
  const title = {
    permissions: '系统权限',
    subjects: '系统权限',
    calls: '调用记录',
    'call-detail': '调用详情',
    unknown: '调用详情',
    enterprise: '企业安装',
    left: '企业资源',
    sources: '来源与发布',
    publish: '发布审核',
    migration: '历史迁移',
    runtime: '运行诊断'
  }[v];
  let html = head(
    title,
    ['enterprise', 'left'].includes(v) ? '研发中心' : v === 'sources' ? '管理' : '',
    v === 'sources'
      ? btn('添加来源', 'S67', 'primary')
      : v === 'enterprise'
        ? btn('创建企业安装', 'S80', 'primary')
        : btn('返回商店', 'S01', '', 'back')
  );
  if (v === 'permissions' || v === 'subjects') {
    html += tabs(
      [
        ['按权限项', 'S58'],
        ['按执行主体', 'S59'],
        ['等待我决定', 'S39'],
        ['调用记录', 'S60']
      ],
      v === 'permissions' ? '按权限项' : '按执行主体'
    );
    return (
      html +
      `<div class="toolbar"><label class="searchbox">${ico('search')}<input placeholder="搜索权限或执行主体" aria-label="搜索权限或执行主体"></label><select aria-label="授权状态"><option>全部状态</option><option>已授权</option><option>未授权</option></select></div>` +
      (v === 'permissions'
        ? rows([
            [
              '日程 · 读取日程',
              '日程助手 · 本任务 / 本地与指定飞书日历',
              '已授权',
              'S32',
              'calendar'
            ],
            ['日程 · 新建日程', '日程助手 · 本地目的地', '未授权', 'S33', 'calendar'],
            ['文档 · 读取文档', '资料研究员 · 指定资料', '未授权', 'S33', 'file'],
            ['通知 · 发送消息', '会前准备 · 指定私聊', '需确认', 'S39', 'bell']
          ])
        : rows([
            ['日程助手', '读取日程已授权；新建与发送未授权', '部分授权', 'S32', 'spark'],
            ['会前准备', '工作流 · 按执行节点申请', '未授权', 'S34', 'flow'],
            ['资料研究员', '文档与资料权限尚未委托', '未授权', 'S31', 'file']
          ])) +
      section('撤销', `<p class="muted">撤销后，旧任务的后续相关调用也不能继续使用该授权。</p>`)
    );
  }
  if (v === 'calls')
    return (
      html +
      `<div class="toolbar"><label class="searchbox">${ico('search')}<input placeholder="搜索操作或执行主体" aria-label="搜索操作"></label><select aria-label="调用结果"><option>全部结果</option><option>成功</option><option>拒绝</option><option>结果不明</option></select><select aria-label="时间"><option>今天</option><option>近七天</option></select></div>` +
      table(
        ['时间', '执行主体', '操作与来源', '结果', ''],
        [
          [
            '14:32',
            '日程助手',
            '读取日程 · 飞书 / 我的日历',
            badge('成功', 'ok'),
            btn('查看', 'S61')
          ],
          ['14:33', '日程助手', '发送准备事项 · 飞书私聊', badge('成功', 'ok'), btn('查看', 'S61')],
          ['14:40', '会前准备', '发送通知 · 研发群', badge('企业拒绝', 'bad'), btn('查看', 'S43')],
          ['14:45', '日程助手', '创建外部日程', badge('结果不明', 'warn'), btn('核验', 'S62')]
        ]
      ) +
      section(
        '用量',
        kv([
          ['当前范围', '此能力的调用；不包含个人其他会话'],
          ['本机汇总', '尚无完整用量汇总，不记为零']
        ])
      )
    );
  if (v === 'call-detail' || v === 'unknown')
    return (
      html +
      (v === 'unknown'
        ? notice(
            '请求已发出，外部结果尚未确认',
            '不要重复提交。先核验目标日历是否已创建该日程。',
            'warn'
          )
        : notice('调用已完成', '记录来自执行回执与授权决定。', 'ok')) +
      detailLayout(
        section(
          '本次操作',
          kv([
            ['执行主体', '日程助手'],
            ['操作', v === 'unknown' ? '创建日程' : '读取日程'],
            ['发起人', '本机所有者'],
            ['外部身份', '林知 / 个人自建应用'],
            ['来源／目的地', '飞书 / 我的日历'],
            ['范围', '2026 年 11 月 2 日至 8 日']
          ])
        ) +
          section(
            '授权依据',
            kv([
              ['资源上限', '本人有权访问，外部范围满足'],
              ['委托', '本任务明确批准的日程范围'],
              ['执行绑定', '日程助手 1.4.0'],
              ['调用前检查', '成员、安装、来源及撤销状态已核验']
            ])
          ) +
          (v === 'unknown'
            ? `<div class="form-actions">${btn('核验外部结果', 'S16', 'outline')}</div>`
            : ''),
        [
          ['任务', '整理下周日程'],
          ['安装', '本机个人安装'],
          ['实际结果', v === 'unknown' ? '未知，等待核验' : '已返回日程'],
          ['用量', '以实际计量为准']
        ]
      )
    );
  if (v === 'enterprise')
    return (
      html +
      notice(
        '安装默认不向成员或智能体开放',
        '管理员开放资源上限后，具体执行主体仍须满足个人委托。'
      ) +
      rows([
        ['飞书 · 研发中心', '企业安装 · 日程、通讯录、消息', '尚未开放', 'S64', 'link'],
        ['企业微信', '企业安装 · 消息与通知', '尚未开放', 'S80', 'users']
      ]) +
      section(
        '治理边界',
        kv([
          ['个人配置', '不覆盖'],
          ['成员退出', '关闭其企业访问，保留个人安装'],
          ['审计范围', '仅本企业资源范围内的调用']
        ])
      )
    );
  if (v === 'left')
    return (
      html +
      notice('你已离开研发中心', '该企业来源与后续调用已停用，个人安装与本地内容保留。', 'warn') +
      table(
        ['资源', '当前状态'],
        [
          ['个人飞书 / 我的日历', badge('仍可用', 'ok')],
          ['研发中心 / 会议日历', badge('已失去访问', 'bad')],
          ['本地纪要', '保留来源限制'],
          ['企业私有缓存', '本机副本待清理；不影响其他成员']
        ]
      ) +
      section('个人资源', btn('查看个人安装', 'S20', 'outline'))
    );
  if (v === 'sources')
    return (
      html +
      tabs(
        [
          ['分发来源', 'S66'],
          ['发布审核', 'S67'],
          ['历史迁移', 'S68'],
          ['运行诊断', 'S69']
        ],
        '分发来源'
      ) +
      table(
        ['来源', '发布者证据', '获取状态', ''],
        [
          ['KeeCo 内置', '受信产品发布', '可用', btn('查看', 'S67')],
          ['研发中心目录', '企业发布证据', '需核验', btn('审核', 'S67')],
          ['社区技能仓库', '逐个版本验证', '可浏览', btn('查看', 'S04')],
          ['本机导入', '待验证', '隔离待处理', btn('检查', 'S67')]
        ]
      ) +
      notice('来源地址不是发布者身份', '签名、内容摘要、信任与执行隔离分别核验。')
    );
  if (v === 'publish')
    return (
      html +
      kv([
        ['条目', '会议纪要整理'],
        ['候选版本', '1.1.0'],
        ['来源', '本机导入'],
        ['发布者', '尚待验证']
      ]) +
      section(
        '审核项',
        table(
          ['项目', '结果'],
          [
            ['清单模式', '可识别'],
            ['内容完整性', '摘要一致'],
            ['发布者身份', '待核验'],
            ['权限变化', '新增文档写入'],
            ['秘密检查', '内容包不得包含凭据']
          ]
        )
      ) +
      notice('候选尚未发布', '作者草稿可以修改；发布后的版本声明不可改写。', 'warn') +
      `<div class="form-actions">${btn('退回草稿', 'S66')}${btn('核对发布证据', 'S66', 'outline')}</div>`
    );
  if (v === 'migration')
    return (
      html +
      notice('两项记录无法确认归属', '旧数据仍保留，不会按提供方同名合并或默认扩大授权。', 'warn') +
      table(
        ['历史记录', '拟迁入', '核验结果', ''],
        [
          ['飞书登录主机', '外部安装', '缺少企业绑定证据', btn('核对', 'S80')],
          ['飞书消息通道', '外部安装', '应用 ID 与登录配置不同', btn('核对', 'S20')],
          ['日程助手安装', '商店安装', '映射已验证', btn('查看', 'S31')]
        ]
      ) +
      section(
        '切换状态',
        kv([
          ['旧写入', '尚未冻结，仍为该范围权威'],
          ['归档', '加密归档及恢复演练待完成'],
          ['切换条件', '冲突解决、引用核验与隔离验收完成']
        ])
      )
    );
  return (
    html +
    table(
      ['安装／能力', '目标版本', '实际宿主', '生效状态', ''],
      [
        ['日程实现', '1.4.0', '本机 MacBook', badge('已就绪', 'ok'), btn('查看', 'S37')],
        ['飞书实现', '1.4.0', '本机 MacBook', badge('需配置', 'warn'), btn('处理', 'S21')],
        ['文档编辑器', '2.0.0', '本机 MacBook', badge('需重启', 'warn'), btn('处理', 'S53')],
        ['本地模型', '1.0.0', '本机 MacBook', badge('状态未知', 'warn'), btn('核验', 'S36')]
      ]
    ) +
    section(
      '当前检查',
      kv([
        ['证据来源', '当前宿主的实际运行与装载回执'],
        ['状态未知', '不能作为可执行依据'],
        ['基础服务', '受保护，不能从普通安装命令卸载']
      ])
    )
  );
}
const flowSpecs = {
  'governance-map': [
    ['来源与发布', '受信来源、发布者与审核', '只登记可验证的能力'],
    ['不可变版本', '声明、内容摘要、依赖', '新版本不改写旧声明'],
    ['安装与生效', '个人／企业归属、配置', '管理意图与宿主事实分开'],
    ['使用契约', '谁、做什么、访问哪里', '固定版本、资源与目的地'],
    ['统一授权判断', '上限 ∩ 委托 ∩ 确认', '企业、来源、撤销实时复核'],
    ['受控执行与回执', '领域端口、出站与账本', '商店按主体与权限展示记录']
  ],
  'first-use': [
    ['会话发现缺口', '需要读取下周日程', '保留原任务与会话上下文'],
    ['人选择安装', '查看来源、版本、归属', '目录发现不授予执行权'],
    ['完成外部授权', '核对外部账号与实际范围', '可能等待外部管理员审核'],
    ['开启系统来源', '飞书日历 → 日程', '来源开启不委托给智能体'],
    ['批准具体使用', '日程助手 / 指定日历', '逐项选择、限定本任务'],
    ['复核并恢复原任务', '权限仍有效才派发调用', '不重复新建任务或外部效果']
  ],
  'authorization-map': [
    ['受信主体与声明', '人 + 具体执行主体 + 版本', '未声明：拒绝申请和调用'],
    ['资源及企业上限', '资源权利、成员、安装', '上限拒绝：不能点允许'],
    ['外部前提与来源', '有效外部授权、已开启来源', '缺失：引导人补齐前提'],
    ['具体执行主体委托', '权限、资源、目的地、期限', '缺失：会话按需授权'],
    ['本次执行确认', '风险、执行权限与当前范围', '范围变化：重新确认'],
    ['真实能力执行', '按受信绑定调用并记账', '未知效果：核验，不盲重试']
  ],
  'version-map': [
    ['发布候选版本', '清单与内容不可变', '不直接成为安装生效版'],
    ['核验差异与依赖', '兼容性、来源与新增需求', '失败保留仍安全的旧版'],
    ['准备宿主与配置', '真实装载、内容与密钥前提', '需重启：保持明确等待'],
    ['提交生效修订', '比较控制修订并提交', '崩溃后按持久状态恢复'],
    ['新旧任务分别绑定', '新任务新版、旧任务旧版', 'pin 只保证一致性，不赋权'],
    ['撤销覆盖所有后续调用', '安装停用、授权或版本撤销', '已发出外部效果不可回滚']
  ],
  'ownership-map': [
    ['商店条目：飞书', '代码能力与发布版本', '不保存用户令牌或缓存'],
    ['本机所有者的商店安装', '版本策略与非秘密配置', '不因连接远端账号而改归属'],
    ['外部安装：个人自建', '账号林知、我的日历', '独立授权、独立加密容器'],
    ['企业提供的外部安装', '账号与成员权限显式校验', '独立权威，不复制凭据'],
    ['系统应用合并视图', '日程、文档、会话等', '带来源读取，修改写回原处'],
    ['本地创作内容', '纪要、文档、会话与记忆', '保留原归属和来源限制']
  ]
};
function flow(s) {
  if (s.variant === 'ownership-map') return ownershipFlow(s);
  const nodes = flowSpecs[s.variant];
  const positions = [
    [30, 30],
    [430, 30],
    [830, 30],
    [830, 310],
    [430, 310],
    [30, 310]
  ];
  let paths = ['M350 130H420', 'M750 130H820', 'M990 230V300', 'M830 410H760', 'M430 410H360']
    .map((d) => `<path d="${d}" marker-end="url(#arrow-${s.id})"/>`)
    .join('');
  let svg = `<svg class="flow-svg" viewBox="0 0 1200 570" role="img" aria-label="${s.title}"><defs><marker id="arrow-${s.id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--tlaic-color-primary)" stroke="none"/></marker></defs><g fill="none" stroke="var(--tlaic-color-primary)" stroke-width="2">${paths}</g>${nodes
    .map(([title, a, b], i) => {
      const [x, y] = positions[i];
      return `<g><rect x="${x}" y="${y}" width="320" height="200" rx="8" fill="var(--tlaic-color-bg-container)" stroke="var(--tlaic-color-border)"/><text x="${x + 24}" y="${y + 35}" class="map-index">${i + 1} / ${i < 3 ? '能力进入与准备' : '使用与约束'}</text><text x="${x + 24}" y="${y + 80}" class="map-title">${title}</text><text x="${x + 24}" y="${y + 122}" class="map-body">${a}</text><text x="${x + 24}" y="${y + 157}" class="map-body">${b}</text></g>`;
    })
    .join('')}</svg>`;
  return `<div class="flow-content"><h1>${s.title}</h1>${svg}<div class="flow-legend">${ico('shield')} ${s.note}</div>${s.variant === 'ownership-map' ? `<p class="small muted" style="margin-top:var(--keeco-space-4)">本图表达归属与引用关系，不表示企业安装归本机所有者所有；跨权威只引用可用资源。</p>` : ''}</div>`;
}
function app(s, size = s.size, theme = s.theme) {
  const web = webExample(s);
  let inner = renderFront(s);
  return scopeFrontHtml(
    `<div class="kc-app ${size === 'mobile' ? 'mobile' : size === 'tablet' ? 'tablet' : ''}" data-theme="${theme}" data-scene="${s.id}"><header class="kc-top"><div class="flex"><button class="icon-button mobile-menu-button" aria-label="打开项目与会话导航" data-mobile-nav>${ico('menu')}</button><span class="kc-word">KeeCo</span><span class="small muted">${s.type === 'flow' ? '应用商店设计' : web ? 'Web' : '个人设备'}</span></div><div class="flex small muted"><span>${web ? '林知 · 企业管理权限' : size === 'mobile' ? '本机' : 'MacBook · 本机所有者'}</span>${ico('shield')}</div></header><div class="kc-body">${s.type === 'flow' ? '' : sidebar(s)}<main class="workspace">${['session', 'flow'].includes(s.type) ? inner : `<div class="content ${s.type === 'catalog' ? 'catalog-page' : s.type === 'application' && ['all', 'installed'].includes(s.variant) ? 'store-directory' : ''}">${inner}</div>`}</main></div>${s.type === 'dialog' ? modal(s) : ''}</div>`
  );
}
const allGroups = [...new Set(scenarios.map((s) => s.group))];
const directoryStates = new Map();
let directoryOrigin = null;
let modalOrigin = null;
let currentId = new URLSearchParams(location.search).get('scene') || 'U01';
let currentSize = null;
let currentTheme = null;
function drawIndex(q = '') {
  const groups = allGroups
    .map((g) => {
      const items = scenarios.filter(
        (s) =>
          s.group === g && `${s.id} ${s.title} ${s.note}`.toLowerCase().includes(q.toLowerCase())
      );
      return items.length
        ? `<details open><summary>${g} · ${items.length}</summary>${items.map((s) => `<button data-scene-select="${s.id}" class="${s.id === currentId ? 'current' : ''}"><code>${s.id}</code><span>${s.title}</span></button>`).join('')}</details>`
        : '';
    })
    .join('');
  document.querySelector('#scene-list').innerHTML = groups;
}
function fit() {
  const wrap = document.querySelector('#viewport-wrap');
  const viewport = document.querySelector('#viewport');
  const board = viewport?.querySelector('.kc-app');
  if (!board) return;
  const available = document.querySelector('.atlas-main').clientWidth - 48;
  const scale = Math.min(1, available / board.offsetWidth);
  viewport.style.transform = `scale(${scale})`;
  wrap.style.width = `${board.offsetWidth * scale}px`;
  wrap.style.height = `${board.offsetHeight * scale}px`;
}
function rulesFor(s) {
  return '本册只覆盖商店前置。打开／运行止于交接；智能体使用应用由装配系统实现。';
  if (s.type === 'session') return '会话、详情和待处理引用同一请求；批准后复核再续行。';
  if (s.type === 'dialog') return '取消恢复焦点；范围变化重新展示；危险操作保留后果与明确确认。';
  if (s.type === 'catalog') return '整行进入详情；返回保留分类、搜索、筛选、滚动与焦点。';
  if (s.type === 'flow') return '结构图为设计说明，不渲染为产品中的常驻解释。';
  return '共用领域与授权契约；已安装、已授权、已生效分别记录。';
}
function draw(id = currentId, { keepSize = false } = {}) {
  const s = scenarios.find((s) => s.id === id) || scenarios[0];
  currentId = s.id;
  if (!keepSize) {
    currentSize = null;
    currentTheme = null;
  }
  document.querySelector('#scene-title').textContent = `${s.id} · ${s.title}`;
  document.querySelector('#scene-count').textContent =
    `${scenarios.indexOf(s) + 1} / ${scenarios.length}`;
  document.querySelector('#viewport').innerHTML = app(
    s,
    currentSize || s.size,
    currentTheme || s.theme
  );
  document.querySelector('#size-select').value = currentSize || s.size;
  document.querySelector('#theme-select').value = currentTheme || s.theme;
  document.querySelector('#notes').innerHTML =
    `<div><h2>设计核对点</h2><p>${s.note}</p></div><div><h2>路径与恢复</h2><p>${rulesFor(s)}</p></div><div><h2>依据与状态</h2><p>总纲 ${s.ref} · 设计示例，非真实业务状态。${['S42', 'S52'].includes(s.id) ? ' 本页包含待确认提案。' : ''}</p></div>`;
  drawIndex(document.querySelector('#scene-search').value);
  restoreDirectory();
  capFilter();
  updateControls();
  fit();
  document.querySelector('#viewport .modal button')?.focus({ preventScroll: true });
  if (!new URLSearchParams(location.search).has('print'))
    history.replaceState(null, '', `#${s.id}`);
}
function updateControls() {
  document.querySelectorAll('.requires-selection').forEach((b) => {
    const scope = b.closest('.auth-card,.modal');
    b.disabled = !scope.querySelector('input[type=checkbox]:checked');
  });
  document
    .querySelectorAll('.requires-confirmation')
    .forEach(
      (b) =>
        (b.disabled =
          !b.closest('.modal').querySelector('[data-confirm]:checked') ||
          [...b.closest('.modal').querySelectorAll('select')].some((s) =>
            s.value.startsWith('请选择')
          ))
    );
}
function renderPrint() {
  document.querySelector('#print-root').innerHTML = scenarios
    .map(
      (s, i) =>
        `<article class="sheet" data-sheet="${s.id}"><header class="sheet-head"><div><div class="small muted">KeeCo / 应用商店 / 设计图纸 · 2026-10-31</div><h1>${s.id} · ${s.title}</h1></div><span class="small muted">${s.group} · ${i + 1} / ${scenarios.length}</span></header><div class="sheet-board">${app(s)}${s.size === 'mobile' ? `<aside class="mobile-explanation"><h2>窄屏核对</h2><p>${s.note}</p><h2>状态连续性</h2><p>${rulesFor(s)}</p><h2>触控与内容</h2><p>主要动作保持可达；页签可横向滚动，长内容在页面内滚动。导航按钮可打开项目与会话列表。</p><h2>样例边界</h2><p>此页为设计状态，不连接真实账号、数据库或模型。</p></aside>` : ''}</div><footer class="sheet-notes"><div><div class="small muted">设计核对点</div>${s.note}</div><div><div class="small muted">依据与状态</div>总纲 ${s.ref} · 设计示例；不代表功能已实现。${s.id === 'S42' || s.id === 'S52' ? ' 此页包含待确认提案。' : ''}</div></footer></article>`
    )
    .join('');
}
document.addEventListener('click', (e) => {
  const preview = e.target.closest('[data-preview]');
  if (preview) {
    const area = preview.closest('.app-preview');
    area.querySelectorAll('[data-preview]').forEach((b) => {
      b.classList.toggle('active', b === preview);
      b.setAttribute('aria-pressed', String(b === preview));
    });
    area.querySelector('[data-preview-body]').innerHTML = previewContent(preview.dataset.preview);
    return;
  }
  const clear = e.target.closest('[data-clear-directory]');
  if (clear) {
    const scope = clear.closest('.content');
    scope.querySelector('[data-catalog-search]').value = '';
    scope
      .querySelectorAll('[data-install-filter],[data-source-filter]')
      .forEach((el) => (el.selectedIndex = 0));
    filterDirectory(scope);
    scope.querySelector('[data-catalog-search]').focus();
    rememberDirectory();
    return;
  }
  const boundary = e.target.closest('[data-open-boundary]');
  if (boundary) {
    document.querySelector('#notes').innerHTML =
      '<div><h2>图纸范围</h2><p>此处交接到工作区或装配系统。本册止于应用就绪，不展开后续使用界面。</p></div>';
    return;
  }
  const go = e.target.closest('[data-go],[data-scene-select]');
  if (go && !go.disabled) {
    let target = go.dataset.go || go.dataset.sceneSelect;
    const source = scenarios.find((s) => s.id === currentId);
    const directory = !!document.querySelector('#viewport [data-catalog-search]');
    rememberDirectory();
    if (go.dataset.sceneSelect) {
      directoryOrigin = null;
      modalOrigin = null;
    } else if (directory && !go.closest('.store-heading,.store-categories,.global-nav'))
      directoryOrigin = currentId;
    if (go.classList.contains('back') && directoryOrigin) target = directoryOrigin;
    const isModalClose =
      go.closest('.modal') &&
      (go.textContent.trim() === '取消' || go.getAttribute('aria-label') === '关闭弹窗');
    if (isModalClose && modalOrigin) target = modalOrigin.id;
    if (scenarios.some((s) => s.id === target)) {
      const activeSize = currentSize || source.size;
      const activeTheme = currentTheme || source.theme;
      const next = scenarios.find((s) => s.id === target);
      if (next.type === 'dialog' && source.type !== 'dialog')
        modalOrigin = {
          id: currentId,
          focus: [...document.querySelectorAll('#viewport button')].indexOf(document.activeElement)
        };
      currentSize = activeSize;
      currentTheme = activeTheme;
      draw(target, { keepSize: true });
      if (go.classList.contains('back') && directoryStates.has(target)) {
        const saved = directoryStates.get(target);
        document.querySelectorAll('#viewport button')[saved.focus]?.focus({ preventScroll: true });
      } else if (isModalClose && modalOrigin) {
        document
          .querySelectorAll('#viewport button')
          [modalOrigin.focus]?.focus({ preventScroll: true });
        modalOrigin = null;
      } else
        document
          .querySelector('#viewport .modal button,#viewport .content button')
          ?.focus({ preventScroll: true });
    }
    return;
  }
  if (e.target.closest('[data-mobile-nav]')) {
    e.target.closest('.kc-app').querySelector('.global-nav').classList.toggle('mobile-open');
    return;
  }
  if (e.target.closest('#prev,#next')) {
    const step = e.target.closest('#prev') ? -1 : 1;
    draw(
      scenarios[
        (scenarios.findIndex((s) => s.id === currentId) + step + scenarios.length) %
          scenarios.length
      ].id
    );
  }
});
document.addEventListener('change', (e) => {
  if (e.target.matches('[data-install-filter],[data-source-filter]')) {
    filterDirectory(e.target.closest('.content'));
    rememberDirectory();
  }
  if (e.target.id === 'size-select') {
    currentSize = e.target.value;
    draw(currentId, { keepSize: true });
  } else if (e.target.id === 'theme-select') {
    currentTheme = e.target.value;
    draw(currentId, { keepSize: true });
  }
  updateControls();
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'scene-search') drawIndex(e.target.value);
  if (e.target.matches('[data-catalog-search]')) {
    const query = e.target.value.toLowerCase();
    const scope = e.target.closest('.content');
    filterDirectory(scope);
    rememberDirectory();
  }
});
document.addEventListener('keydown', (e) => {
  const modalEl = document.querySelector('#viewport .modal');
  if (e.key === 'Escape') {
    if (modalEl) modalEl.querySelector('[aria-label="关闭弹窗"]').click();
    document.querySelector('.mobile-open')?.classList.remove('mobile-open');
  }
  if (e.key === 'Tab' && modalEl) {
    const focusables = [...modalEl.querySelectorAll('button:not(:disabled),input,select')];
    const first = focusables[0],
      last = focusables.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});
window.addEventListener('resize', fit);
window.ATLAS = { scenarios, app, draw, renderPrint };
if (location.hash && scenarios.some((s) => s.id === location.hash.slice(1)))
  currentId = location.hash.slice(1);
draw(currentId);
if (new URLSearchParams(location.search).has('print')) {
  renderPrint();
  updateControls();
}

function dialogBackground(s) {
  if (s.variant === 'enterprise-grant')
    return governance({ ...s, type: 'governance', variant: 'enterprise' });
  if (
    ['native-install', 'dependency', 'update', 'version', 'restart', 'disable'].includes(s.variant)
  )
    return frontItem({ ...s, variant: 'agent' });
  return frontApplication({ ...s, variant: 'overview' });
}

function ownershipFlow(s) {
  const nodes = [
    [440, 10, 320, 110, '商店条目：飞书', '发布版本与能力声明', '不保存用户凭据或缓存'],
    [40, 170, 320, 130, '本机所有者的商店安装', '本机归属、版本与配置', '连接远端账号不改变归属'],
    [840, 170, 320, 130, '企业的商店安装', '远端企业权威', '由管理员管理，不复制到本机'],
    [40, 360, 320, 150, '个人外部安装与容器', '用户授权 / 林知 / 我的日历', '每次外部安装独立加密'],
    [840, 360, 320, 150, '企业外部安装与容器', '企业成员与资源范围校验', '个人退出不销毁共享容器'],
    [440, 360, 320, 150, '系统应用合并视图', '按来源授权后查询', '内容权威不迁移，修改写回原处'],
    [440, 580, 320, 110, '本地创作内容', '经授权创作的文档、纪要', '保留原归属及来源限制']
  ];
  const edges = [
    'M440 65H200V160',
    'M760 65H1000V160',
    'M200 300V350',
    'M1000 300V350',
    'M360 435H430',
    'M840 435H770',
    'M600 510V570'
  ];
  return (
    '<div class="flow-content"><h1>' +
    s.title +
    '</h1><svg class="flow-svg" viewBox="0 0 1200 710" role="img" aria-label="安装与数据归属关系"><defs><marker id="ownership-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--tlaic-color-primary)" stroke="none"/></marker></defs><g fill="none" stroke="var(--tlaic-color-primary)" stroke-width="2">' +
    edges.map((d) => '<path d="' + d + '" marker-end="url(#ownership-arrow)"/>').join('') +
    '</g>' +
    nodes
      .map(
        ([x, y, w, h, title, a, b]) =>
          '<g><rect x="' +
          x +
          '" y="' +
          y +
          '" width="' +
          w +
          '" height="' +
          h +
          '" rx="8" fill="var(--tlaic-color-bg-container)" stroke="var(--tlaic-color-border)"/><text x="' +
          (x + 20) +
          '" y="' +
          (y + 34) +
          '" class="map-title">' +
          title +
          '</text><text x="' +
          (x + 20) +
          '" y="' +
          (y + 67) +
          '" class="map-body">' +
          a +
          '</text><text x="' +
          (x + 20) +
          '" y="' +
          (y + 93) +
          '" class="map-body">' +
          b +
          '</text></g>'
      )
      .join('') +
    '</svg></div>'
  );
}

function webExample(s) {
  return (
    (s.type === 'capability' && s.variant === 'contacts') ||
    (s.type === 'governance' &&
      ['enterprise', 'publish', 'sources', 'migration', 'left'].includes(s.variant)) ||
    (s.type === 'dialog' && s.variant === 'enterprise-grant') ||
    (s.type === 'external' && s.variant === 'wecom')
  );
}

function application(s) {
  const v = s.variant;
  if (v === 'all' || v === 'installed') {
    const installed = v === 'installed';
    let html = storeHeader(installed, '全部');
    return (
      html +
      appRows(
        installed
          ? [
              ['日程', '系统应用 · KeeCo 内置', '可用', 'S13', 'calendar'],
              ['飞书', '外部应用 · 本机安装', '需配置', 'U04', 'link'],
              ['日程助手', '智能体 · 本机安装', '可打开', 'V05', 'spark'],
              ['会议纪要整理', '技能 · 本机安装', '已安装', 'S35', 'file'],
              ['会前准备', '工作流 · 本机安装', '可运行', 'S34', 'flow'],
              ['通用文本模型', '模型 · 本机安装', '需配置', 'S36', 'spark'],
              ['日程实现', '插件 · 系统依赖', '已装载', 'S37', 'plug'],
              ['飞书 · 研发中心', '外部应用 · 企业提供', '未开放', 'S63', 'users']
            ]
          : [
              ['日程', '系统应用 · KeeCo 内置', '已安装', 'S13', 'calendar'],
              ['飞书', '外部应用 · 日程、消息、通知、组织与身份接入', '未安装', 'U02', 'link'],
              ['日程助手', '智能体 · 安排检查与提醒', '已安装', 'V05', 'spark'],
              ['会议纪要整理', '技能 · 会议整理方法', '已安装', 'S35', 'file'],
              ['会前准备', '工作流 · 会议资料与准备事项', '已安装', 'S34', 'flow'],
              ['通用文本模型', '模型 · 文本与工具调用', '已安装', 'S36', 'spark'],
              ['扩展工具包', '插件 · 隔离运行的工具实现', '未安装', 'S07', 'plug']
            ]
      )
    );
  }
  if (v === 'store-detail') return storeDetail(s);
  if (['native-ready', 'native-store'].includes(v))
    return (
      productHead(
        '日程助手',
        '查看安排、检查冲突与准备提醒',
        v === 'native-store' ? btn('安装', 'V09', 'primary') : btn('打开', 'S39', 'primary'),
        v === 'native-store' ? 'V07' : 'U03',
        'calendar'
      ) +
      productFacts([
        ['安装', v === 'native-store' ? '未安装' : '已安装'],
        ['版本', '1.4.0'],
        ['归属', '本机'],
        ['来源', '受信发布']
      ]) +
      (v === 'native-store'
        ? ''
        : tabs(
            [
              ['概览', 'V05'],
              ['权限', 'S32'],
              ['设置', 'S52'],
              ['使用记录', 'S60']
            ],
            '概览'
          )) +
      section(
        '预览',
        '<img class="business-preview" src="@@PREVIEW_CALENDAR@@" alt="日程助手展示按来源区分的日程">'
      ) +
      section(
        '使用方式',
        '<p>打开后描述你的日程安排需求。读取日历、创建事项或发送消息时，确认相应来源和范围。</p>'
      ) +
      section(
        '权限',
        v === 'native-store'
          ? '<p>读取日程、创建日程与发送消息在首次需要时申请，安装不授予访问权限。</p>'
          : permission('读取日程', '仅访问你批准的日历来源', '使用时询问', '管理', 'S32')
      )
    );
  const primary = v === 'overview' ? btn('配置', 'S21', 'primary') : '';
  let html = head(
    '飞书',
    '外部应用 · 本机安装 · ' + (v === 'overview' ? '需配置' : '个人自建应用'),
    primary,
    'U03'
  );
  html += tabs(
    [
      ['概览', 'U04'],
      ['权限', 'U05'],
      ['设置', 'S25'],
      ['信息', 'U06'],
      ['使用记录', 'S60']
    ],
    v === 'overview' ? '概览' : v.startsWith('permissions') ? '权限' : '信息'
  );
  if (v === 'overview')
    return (
      html +
      kv([
        ['安装状态', badge('已安装')],
        ['版本', '1.4.0'],
        ['外部账号', badge('未授权')],
        ['系统来源', '尚未开启'],
        ['智能体使用', '尚未授予']
      ]) +
      section(
        '系统应用',
        rows([
          ['日程', '飞书日历与日程来源', '未开启', 'S13', 'calendar'],
          ['文档', '飞书云文档来源', '未开启', 'S18', 'file'],
          ['会话与消息', '飞书消息入口与送达', '未开启', 'S71', 'chat']
        ])
      )
    );
  if (v.startsWith('permissions'))
    return (
      html +
      section(
        '外部账号授权',
        rows([['林知', '个人自建应用 · 仅读取我的日历', '已授权', 'S21', 'users']])
      ) +
      section(
        '谁可以使用',
        permission(
          '日程助手 · 读取日程',
          '系统权限：读取日程 · 来源：飞书 / 我的日历',
          v === 'permissions-granted' ? '已授权 · 7 天' : '未授权',
          v === 'permissions-granted' ? '查看授权' : '授权',
          'U08'
        ) +
          permission(
            '日程助手 · 发送消息',
            '系统权限：发送消息 · 目的地：本人私聊',
            '每次询问',
            '管理',
            'S39'
          )
      ) +
      section(
        '其他权限',
        rows([
          ['系统来源权限', '日程、文档与消息的具体来源范围', '按需授权', 'S14', 'shield'],
          ['飞书特有权限', '查询与发起原生审批', '未授权', 'S26', 'shield']
        ])
      ) +
      '<div class="form-actions">' +
      btn('全部应用的权限', 'S58') +
      '</div>'
    );
  return (
    html +
    kv([
      ['安装归属', '本机所有者'],
      ['适配发布者', 'KeeCo'],
      ['当前版本', '1.4.0'],
      ['版本策略', '固定版本'],
      ['生效状态', badge('已生效')],
      ['应用数据', '按本次安装隔离的加密容器'],
      ['外部内容', '飞书为权威来源；本机仅保留受控缓存']
    ]) +
    section(
      '外部安装',
      '<div class="actions">' + btn('管理外部安装', 'S20', 'outline') + '</div>'
    ) +
    section(
      '数据',
      '<p>卸载会撤销此安装的访问并清理容器密钥与缓存。本地日程、文档等业务内容保留。</p><div class="form-actions">' +
        btn('卸载', 'S56', 'danger') +
        '</div>'
    )
  );
}

function applicationGrant(s) {
  return (
    '<div class="overlay"><section class="modal" role="dialog" aria-modal="true" aria-label="授权读取日程"><div class="modal-head"><h2>授权读取日程</h2><button class="icon-button" aria-label="关闭弹窗" data-go="U05">' +
    ico('close') +
    '</button></div>' +
    kv([
      ['执行主体', '日程助手'],
      ['系统权限', '读取日程'],
      ['当前应用', '飞书 · 本机安装'],
      ['外部账号', '林知'],
      ['来源范围', '仅我的日历'],
      ['有效期', '7 天']
    ]) +
    '<label class="check-consequence"><input type="checkbox" data-confirm>允许日程助手在以上范围内读取日程</label><footer class="modal-foot">' +
    btn('取消', 'U05') +
    btn('授权 7 天', 'U09', 'primary requires-confirmation') +
    '</footer></section></div>'
  );
}

function productHead(name, description, action, back, icon) {
  return (
    '<div class="detail-back">' +
    btn('返回', back, 'back', 'back') +
    '</div><header class="product-lockup">' +
    appIcon(name, icon, true) +
    '<div class="grow"><h1>' +
    name +
    '</h1><p class="muted">' +
    description +
    '</p></div><div class="product-action actions">' +
    action +
    '</div></header>'
  );
}
function productFacts(pairs) {
  return (
    '<dl class="product-facts">' +
    pairs.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>').join('') +
    '</dl>'
  );
}
function appRows(items, type = '') {
  return (
    '<div class="store-products">' +
    items
      .map(([name, desc, status, to, icon]) => {
        const installed =
          type === 'system' ||
          (/已安装|已装载|本机可用|需配置|需授权|可用|可打开|可运行|未开放/.test(status) &&
            !/^未安装|仅桌面可用/.test(status));
        let action = null;
        if (name === '日程') action = ['打开', 'S16'];
        if (name === '日程助手') {
          to = 'V05';
          action = ['打开', 'S39'];
        }
        if (name === '飞书') {
          if (installed) {
            to = 'U04';
            action = [/授权/.test(status) ? '授权' : '配置', 'S21'];
          } else {
            to = 'U02';
            action = ['安装', 'S47'];
          }
        }
        const state = type === 'system' ? '已内置' : status;
        const tone = /失败|拒绝|撤销|不支持/.test(state)
          ? 'bad'
          : /需授权|需配置|未授权|部分授权|未就绪|待配置|待核实/.test(state)
            ? 'warn'
            : 'neutral';
        return (
          '<div class="store-product" data-source="' +
          (/企业提供/.test(desc)
            ? '企业提供'
            : type === 'system' || /内置|系统依赖/.test(desc)
              ? 'KeeCo 内置'
              : '应用商店') +
          '" data-state="' +
          esc(state) +
          '" data-installed="' +
          installed +
          '" data-go="' +
          to +
          '"><button class="list-row" data-go="' +
          to +
          '">' +
          appIcon(name, icon) +
          '<span class="grow"><span class="item-title">' +
          esc(name) +
          '</span><span class="item-desc">' +
          esc(desc) +
          '</span></span></button><div class="store-row-end">' +
          (state === '已安装' && action?.[0] === '打开' ? '' : badge(state, tone)) +
          (action
            ? btn(action[0], action[1], 'row-command')
            : '<span class="icon-only" aria-hidden="true">' + ico('chevron') + '</span>') +
          '</div></div>'
        );
      })
      .join('') +
    '</div><div data-directory-empty hidden class="empty-state">' +
    ico('search') +
    '<h2>没有符合条件的应用</h2><button class="action" data-clear-directory>清除搜索与筛选</button></div>'
  );
}
function appIcon(name, icon, large = false) {
  const palette =
    {
      日程: 'primary',
      会议: 'danger',
      会话与消息: 'success',
      待办与任务: 'success',
      文档: 'primary',
      文件: 'warning',
      数据: 'runtime',
      白板: 'model',
      项目与代码: 'runtime',
      成员与通讯录: 'info',
      通知: 'warning',
      飞书: 'primary',
      企业微信: 'info',
      钉钉: 'primary',
      微信: 'success',
      Telegram: 'info',
      腾讯会议: 'primary',
      CalDAV: 'warning',
      GitHub: 'runtime',
      Gitee: 'danger',
      日程助手: 'primary',
      资料研究员: 'model',
      代码协作者: 'runtime',
      会议纪要整理: 'warning',
      会前准备: 'success',
      通用文本模型: 'model',
      视觉理解模型: 'model',
      本地语言模型: 'runtime'
    }[name] ||
    {
      code: 'runtime',
      plug: 'runtime',
      file: 'primary',
      folder: 'warning',
      flow: 'success',
      spark: 'model',
      check: 'success'
    }[icon] ||
    'primary';
  return (
    '<span class="app-art ' +
    (large ? 'large' : '') +
    '" style="color:var(--tlaic-color-' +
    palette +
    '-on-soft);background:var(--tlaic-color-' +
    palette +
    '-soft)">' +
    ico(icon) +
    '</span>'
  );
}
function filterDirectory(scope) {
  if (!scope) return;
  const query = scope.querySelector('[data-catalog-search]')?.value.trim().toLowerCase() || '';
  const state = scope.querySelector('[data-install-filter]')?.value || '全部状态';
  const source = scope.querySelector('[data-source-filter]')?.value || '全部来源';
  let visible = 0;
  const rows = [...scope.querySelectorAll('.store-product,.list>.list-row')];
  for (const row of rows) {
    const match = row.textContent.toLowerCase().includes(query);
    const status =
      state === '全部状态' ||
      (state === '需处理'
        ? /需配置|需授权|未开放|待/.test(row.dataset.state || '')
        : state === '已安装'
          ? row.dataset.installed === 'true'
          : row.dataset.installed === 'false');
    row.hidden = !(match && status && (source === '全部来源' || row.dataset.source === source));
    if (!row.hidden) visible++;
  }
  const empty = scope.querySelector('[data-directory-empty]');
  if (empty) empty.hidden = visible > 0;
}

function publication(s) {
  const v = s.variant;
  const native = v === 'trusted';
  const busy = v === 'scanning';
  const blocked = v === 'blocked';
  const name = '日程助手';
  if (v === 'published')
    return (
      head(name, '版本 1.4.0', btn('查看商店页面', 'V08', 'primary'), 'S66') +
      notice('已发布', '个人目录中的用户可查看并安装此版本。', 'ok') +
      kv([
        ['发布范围', '个人目录'],
        ['版本', '1.4.0'],
        ['本机安装', '未安装'],
        ['版本内容', '不可变']
      ])
    );
  let html = head(
    name + ' · 发布',
    '版本 1.4.0',
    native
      ? btn('发布', 'V07', 'primary')
      : busy
        ? btn('查看扫描结果', 'V03', 'outline')
        : blocked
          ? btn('返回修改', 'V02', 'outline')
          : btn('发布', 'V07', 'primary'),
    'S66'
  );
  html += kv([
    ['发布范围', '个人目录'],
    ['构建来源', native ? 'KeeCo 开发者工具' : '外部上传'],
    ['版本内容', '已固定；发布后不可修改']
  ]);
  if (native)
    return (
      html +
      notice('受信构建校验通过', '可直接发布，无需人工审核。', 'ok') +
      section(
        '发布检查',
        table(
          ['检查项', '结果'],
          [
            ['构建来源证明', '已核验'],
            ['产物完整性', '已核验'],
            ['权限声明与依赖', '已校验'],
            ['外部执行内容', '无待扫描项']
          ]
        )
      ) +
      section(
        '安装后',
        '<p>依赖与运行前提随安装准备完成，安装后可打开；读取日程与发送消息在使用时申请权限。</p>'
      )
    );
  if (busy)
    return (
      html +
      notice('正在扫描', '完成前不能发布或安装。') +
      section(
        '检查进度',
        table(
          ['检查项', '状态'],
          [
            ['包结构与来源', '完成'],
            ['恶意内容与依赖风险', '扫描中'],
            ['秘密与未声明入口', '等待'],
            ['结果归档', '等待']
          ]
        )
      ) +
      section('异常处理', btn('查看阻断示例', 'V04'))
    );
  if (blocked)
    return (
      html +
      notice('扫描未通过', '此版本不能发布或安装。', 'bad') +
      table(
        ['发现', '位置', '处理'],
        [
          ['包含明文凭据', '配置文件', '移除凭据并重新构建'],
          ['未声明网络访问', '工具执行入口', '补充声明并重新扫描']
        ]
      ) +
      section('重新提交', '<p>修改后生成新产物并重新扫描，不覆盖或沿用此次检查结果。</p>')
    );
  return (
    html +
    notice('扫描通过', '仅表示当前版本通过列明的检查。', 'ok') +
    table(
      ['检查项', '结果'],
      [
        ['来源与完整性', '通过'],
        ['恶意内容与依赖', '通过'],
        ['秘密与未声明入口', '通过']
      ]
    ) +
    kv([
      ['结果绑定', '当前版本内容及依赖图'],
      ['扫描规则', '发布基线 1'],
      ['运行权限', '安装后仍按需申请']
    ])
  );
}

function renderFront(s) {
  if (s.type === 'capability') return capabilityView(s);
  if (s.type === 'application' && s.variant === 'store-detail') return multiDomainStore(s);
  if (s.type === 'application' && ['overview', 'permissions'].includes(s.variant))
    return capabilityView({ ...s, variant: s.variant });
  if (s.type === 'external' && s.variant === 'overview') return multiDomainStore(s);
  if (s.type === 'external' && s.variant === 'authorization')
    return capabilityView({ ...s, variant: 'identities' });
  if (s.type === 'external' && s.variant === 'installations')
    return capabilityView({ ...s, variant: 'identities' });
  if (s.type === 'external' && s.variant === 'sources')
    return capabilityView({ ...s, variant: 'overview' });
  if (s.type === 'external' && s.variant === 'special')
    return capabilityView({ ...s, variant: 'unsupported' });
  if (s.id === 'S13') return capabilityView({ ...s, variant: 'sources' });
  if (s.type === 'catalog') return catalog(s);
  if (s.type === 'system') return frontSystem(s);
  if (
    s.type === 'application' &&
    ['overview', 'permissions', 'information', 'info', 'native-ready', 'native-store'].includes(
      s.variant
    )
  )
    return frontApplication(s);
  if (s.type === 'detail' && ['agent', 'workflow', 'skill', 'plugin'].includes(s.variant))
    return frontItem(s);
  if (s.type === 'publication') return publication(s);
  if (s.type === 'application') return application(s);
  if (s.type === 'external' && s.variant === 'special')
    return frontApplication({ ...s, variant: 'special' });
  if (s.type === 'external') return external(s);
  if (s.type === 'governance') return governance(s);
  if (s.type === 'detail') return detail(s);
  return dialogBackground(s);
}
function frontApplication(s) {
  const v = s.variant;
  if (v === 'native-ready' || v === 'native-store')
    return frontItem({ ...s, variant: 'agent', notInstalled: v === 'native-store' });
  return installedApplication(s);
}
function frontSystem(s) {
  const names = {
    members: '成员与通讯录',
    documents: '文档',
    meeting: '会议',
    messages: '会话与消息',
    tasks: '待办与任务',
    files: '文件',
    data: '数据',
    whiteboard: '白板',
    projects: '项目与代码',
    notifications: '通知'
  };
  const name = names[s.variant] || '日程';
  const defaultPage = s.variant === 'destination';
  let html =
    productHead(
      name,
      'KeeCo 内置系统应用',
      btn('打开', 'S16', 'primary'),
      'S01',
      catalogs.system.find((item) => item[0] === name)?.[4] || 'grid'
    ) +
    tabs(
      [
        ['来源', s.id === 'S15' ? 'S13' : s.id],
        ['默认去向', 'S15']
      ],
      defaultPage ? '默认去向' : '来源'
    );
  if (defaultPage)
    return (
      html +
      field('新建内容保存到', '本地|指定外部来源', 'select') +
      kv([
        ['本地内容', '本机存储'],
        ['外部内容', '修改写回原来源']
      ]) +
      '<div class="form-actions">' +
      btn('保存', 'S50', 'primary') +
      '</div>'
    );
  return (
    html +
    kv([
      ['安装', '已内置'],
      ['归属', '本机所有者'],
      ['版本', '随系统更新']
    ]) +
    section(
      '来源',
      rows([
        [
          name === '成员与通讯录' ? '个人联系人' : '本地内容',
          '本机存储',
          '已开启',
          'S15',
          'folder'
        ],
        [
          ...(['members', 'messages', 'notifications'].includes(s.variant)
            ? [
                '飞书',
                s.variant === 'members'
                  ? '企业组织来源'
                  : s.variant === 'messages'
                    ? '消息入口与送达'
                    : '指定目的地送达',
                '需配置',
                s.variant === 'members' ? 'E05' : 'E04',
                'link'
              ]
            : ['飞书', '当前版本未提供此领域', '不可添加', 'E06', 'link'])
        ]
      ])
    ) +
    section('添加来源', btn('浏览外部应用', 'S02', 'outline'))
  );
}
function frontItem(s) {
  const kind = s.variant;
  const map = {
    agent: ['日程助手', '智能体', '整理日程、发现冲突并准备提醒', 'spark'],
    workflow: ['会前准备', '工作流', '整理会议日程与会前资料', 'flow'],
    skill: ['会议纪要整理', '技能', '从逐字稿整理议题、结论与待办', 'file'],
    plugin: ['日程实现', '插件', '日程操作与来源适配', 'plug']
  };
  const [name, category, description, icon] = map[kind] || map.agent;
  const notInstalled = s.notInstalled;
  let html =
    productHead(
      name,
      description,
      notInstalled
        ? btn('安装', 'V09', 'primary')
        : btn(
            kind === 'skill' || kind === 'plugin' ? '版本设置' : '打开',
            kind === 'skill' || kind === 'plugin' ? 'S52' : 'S39',
            'primary'
          ),
      notInstalled ? 'V07' : 'U03',
      icon
    ) +
    productFacts([
      ['类别', category],
      ['安装', notInstalled ? '未安装' : '已安装'],
      ['版本', '1.4.0'],
      ['归属', '本机']
    ]);
  html += section(
    '安装信息',
    kv([
      ['发布来源', '受信发布'],
      ['适用宿主', '当前设备'],
      ['必要依赖', kind === 'plugin' ? '当前系统运行环境' : '随安装准备'],
      ['版本策略', '固定版本']
    ])
  );
  if (kind === 'skill')
    html += section(
      '方法正文',
      '<p>核对会议主题与来源，按议题整理结论，保留明确的待办和原文引用。</p>'
    );
  if (!notInstalled)
    html += section(
      '管理',
      '<div class="actions">' +
        btn('版本与更新', 'S52', 'outline') +
        btn('停用', 'S55', 'danger') +
        '</div>'
    );
  return html;
}
function scopeFrontHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const valid = new Set(scenarios.map((s) => s.id));
  for (const button of [...template.content.querySelectorAll('[data-go]')]) {
    if (valid.has(button.dataset.go)) continue;
    const label = button.textContent.trim();
    if (button.closest('.global-nav') || /^(打开|运行|发起任务)$/.test(label)) {
      button.removeAttribute('data-go');
      button.dataset.openBoundary = 'true';
    } else button.remove();
  }
  for (const el of [...template.content.querySelectorAll('.kv')])
    if (el.textContent.includes('智能体权限') || el.textContent.includes('返回任务')) el.remove();
  return template.innerHTML;
}

function storeHeader(installed = false, category = '全部', query = '') {
  return (
    `<div class="store-heading"><h1>应用商店</h1>${tabs(
      [
        ['浏览应用', 'S01'],
        ['已安装', 'U03']
      ],
      installed ? '已安装' : '浏览应用'
    )}<div class="grow"></div>${btn('管理', 'S66', '', 'settings')}</div>` +
    (!installed
      ? `<div class="store-categories">${tabs([['全部', 'U01'], ...categories.map(([k, label], i) => [label, ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'][i]])], category)}</div>`
      : '') +
    `<div class="toolbar directory-tools"><label class="searchbox">${ico('search')}<input type="search" aria-label="搜索应用" placeholder="搜索应用或能力" value="${esc(query)}" data-catalog-search></label><div class="grow"></div><select aria-label="安装状态" data-install-filter><option>全部状态</option>${installed ? '<option>需处理</option>' : '<option>已安装</option><option>未安装</option>'}</select><select aria-label="来源" data-source-filter><option>全部来源</option><option>KeeCo 内置</option><option>应用商店</option><option>企业提供</option></select></div>`
  );
}

function appPreview() {
  return `<div class="app-preview"><nav class="preview-nav" aria-label="预览内容"><button data-preview="calendar" class="active" aria-pressed="true"><span>日程</span></button><button data-preview="documents" aria-pressed="false"><span>文档</span></button><button data-preview="messages" aria-pressed="false"><span>消息</span></button><span class="grow"></span><span class="small muted">本地与飞书</span></nav><div data-preview-body>${previewContent('calendar')}</div></div>`;
}
function previewContent(kind) {
  if (kind === 'documents')
    return `<div class="preview-document"><span class="small muted">飞书 · 研发中心</span><h2>产品评审材料</h2><p>应用安装与权限管理</p><p class="muted">目录、安装流程与来源范围的评审记录。</p><div class="preview-file">${ico('file')} 评审附件.pdf</div></div>`;
  if (kind === 'messages')
    return `<div class="preview-document"><span class="small muted">飞书 · 本人私聊</span><h2>周会提醒</h2><p>周一 09:30 · 项目周会</p><div class="preview-file">${ico('chat')} 会议材料已整理</div><p class="small muted">送达目的地：林知</p></div>`;
  return `<div class="preview-agenda"><div class="agenda-date"><strong>11 月 2 日</strong><span class="muted">星期一</span></div><div class="agenda-event"><time>09:30</time><div><strong>项目周会</strong><span>飞书 · 研发中心</span></div><span class="event-length">30 分钟</span></div><div class="agenda-event local"><time>14:00</time><div><strong>方案整理</strong><span>本地 · 我的日程</span></div><span class="event-length">1 小时</span></div><div class="agenda-next"><span>明天</span><span>10:00 · 产品评审</span></div></div>`;
}

function storeDetail(s) {
  return (
    productHead(
      '飞书',
      '日程、消息、通知、组织与身份接入',
      btn('安装', 'S47', 'primary'),
      'U01',
      'link'
    ) +
    productFacts([
      ['类别', '外部应用'],
      ['发布者', 'KeeCo'],
      ['版本', '1.4.0'],
      ['此设备', '支持']
    ]) +
    `<div class="product-columns"><div class="product-main">${section('预览', appPreview())}${section('应用内容', '<p>将飞书日历、云文档和消息接入相应系统应用。外部内容保留来源，修改写回飞书。</p>')}${section('版本更新', '<div class="release-line"><span>1.4.0</span><span class="muted">日历来源、文档读取与消息送达</span></div>')}</div><aside class="product-aside">${section('权限与数据', `<div class="scope-fact">${ico('calendar')}<div><strong>日程</strong><p>读取你选择的日历</p></div></div><div class="scope-fact">${ico('file')}<div><strong>文档</strong><p>读取有权访问的云文档</p></div></div><div class="scope-fact">${ico('chat')}<div><strong>消息</strong><p>向指定会话发送消息</p></div></div><p class="permission-note">安装不授予以上权限。外部账号与实际范围在使用前由你确认。</p>`)}${section('数据去向', `<dl class="compact-facts"><div><dt>外部内容</dt><dd>保留在飞书</dd></div><div><dt>本机缓存</dt><dd>按安装独立加密</dd></div><div><dt>新建内容</dt><dd>默认保存到本地</dd></div></dl>`)}</aside></div>`
  );
}

function installedApplication(s) {
  const v = s.variant,
    info = ['information', 'info'].includes(v);
  const overview = v === 'overview';
  const action = overview ? btn('授权账号', 'S21', 'primary') : '';
  let html =
    productHead('飞书', '外部应用 · 本机安装 · 1.4.0', action, 'U03', 'link') +
    tabs(
      [
        ['概览', 'U04'],
        ['权限与账号', 'U05'],
        ['设置', 'S25'],
        ['信息', 'U06']
      ],
      overview ? '概览' : info ? '信息' : '权限与账号'
    );
  if (overview)
    return (
      html +
      `<div class="product-columns"><div class="product-main"><div class="readiness"><span class="readiness-icon">${ico('key')}</span><div><h2>等待外部账号授权</h2><p>应用已安装。授权账号后，再选择需要开启的来源。</p></div></div>${section(
        '可配置来源',
        rows([
          ['日程', '飞书日历与日程', '未开启', 'S25', 'calendar'],
          ['文档', '飞书云文档', '未开启', 'S25', 'file'],
          ['消息', '消息入口与送达', '未开启', 'S25', 'chat']
        ])
      )}</div><aside class="product-aside">${section(
        '安装信息',
        kv([
          ['状态', badge('已安装', 'neutral')],
          ['归属', '本机所有者'],
          ['来源', 'KeeCo'],
          ['生效版本', '1.4.0']
        ])
      )}${section('数据', '<p class="muted">外部内容保留在飞书，本机缓存按本次安装隔离。</p>')}<div class="aside-action">${btn('版本与更新', 'S52', '', 'clock')}</div></aside></div>`
    );
  if (info)
    return (
      html +
      `<div class="product-columns"><div class="product-main">${section(
        '版本',
        kv([
          ['当前版本', '1.4.0'],
          ['版本策略', '固定版本'],
          ['生效状态', badge('已生效')]
        ])
      )}<div class="aside-action">${btn('版本与更新', 'S52', '', 'clock')}</div>${section(
        '应用数据',
        kv([
          ['存储方式', '按本次安装隔离的加密容器'],
          ['外部内容', '以飞书为准，修改写回原处'],
          ['本机内容', '本地日程与文档独立保留']
        ])
      )}${section('卸载', '<p class="muted">撤销此安装的访问，清理容器密钥与缓存。本地业务内容保留。</p><div class="aside-action">' + btn('卸载应用', 'S56', 'danger') + '</div>')}</div><aside class="product-aside">${section(
        '安装来源',
        kv([
          ['安装归属', '本机所有者'],
          ['适配发布者', 'KeeCo'],
          ['当前设备', 'MacBook']
        ])
      )}${section('外部安装', btn('管理外部安装', 'S20', '', 'link'))}</aside></div>`
    );
  if (v === 'special')
    return (
      html +
      section(
        '特有权限声明',
        kv([
          ['原生审批', '查询审批定义与发起审批'],
          ['申请范围', '由当前外部账号确认'],
          ['当前状态', '尚未授予']
        ])
      ) +
      btn('查看外部授权', 'S21', 'outline')
    );
  return (
    html +
    `<div class="product-columns"><div class="product-main">${section('外部账号', `<button class="account-row" data-go="S21"><span class="account-avatar">林</span><span class="grow"><strong>林知</strong><span class="item-desc">个人自建应用</span></span>${badge('已授权', 'ok')}${ico('chevron')}</button>`)}${section('实际授权范围', `<div class="permission-summary"><div>${ico('calendar')}<span class="grow"><strong>日程</strong><span class="item-desc">仅我的日历</span></span>${badge('可读取', 'ok')}</div><div>${ico('file')}<span class="grow"><strong>文档</strong></span>${badge('未授予', 'neutral')}</div><div>${ico('chat')}<span class="grow"><strong>消息</strong></span>${badge('未授予', 'neutral')}</div></div>`)}<div class="form-actions">${btn('管理外部授权', 'S21', 'outline')}</div></div><aside class="product-aside">${section('来源与送达', '<p class="muted">已授权范围可用于所选系统应用来源。</p><div class="aside-action">' + btn('管理来源', 'S25', '', 'link') + '</div>')}${section('撤销授权', '<p class="muted">关闭此账号提供的来源访问，保留应用安装和其他账号授权。</p><div class="aside-action">' + btn('撤销外部授权', 'S92', 'danger') + '</div>')}</aside></div>`
  );
}

function rememberDirectory() {
  const scope = document.querySelector('#viewport .content');
  if (!scope?.querySelector('[data-catalog-search]')) return;
  directoryStates.set(currentId, {
    query: scope.querySelector('[data-catalog-search]').value,
    state: scope.querySelector('[data-install-filter]')?.value,
    source: scope.querySelector('[data-source-filter]')?.value,
    scroll: scope.scrollTop,
    focus: [...document.querySelectorAll('#viewport button')].indexOf(document.activeElement)
  });
}
function restoreDirectory() {
  const scope = document.querySelector('#viewport .content');
  const saved = directoryStates.get(currentId);
  if (!scope?.querySelector('[data-catalog-search]')) return;
  if (saved) {
    scope.querySelector('[data-catalog-search]').value = saved.query;
    if (scope.querySelector('[data-install-filter]'))
      scope.querySelector('[data-install-filter]').value = saved.state;
    if (scope.querySelector('[data-source-filter]'))
      scope.querySelector('[data-source-filter]').value = saved.source;
    filterDirectory(scope);
    scope.scrollTop = saved.scroll;
  }
}
