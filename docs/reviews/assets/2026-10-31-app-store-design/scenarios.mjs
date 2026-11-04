// Design-only scenarios. No business data, credentials or backend calls.
const groups = [
  [
    '目录与发现',
    '§3、§9.1–9.2',
    [
      [
        '系统应用 · 无企业首次使用',
        'catalog',
        'system',
        '入口默认系统应用；成员与通讯录始终可见。'
      ],
      ['外部应用目录', 'catalog', 'external', '外部来源与特有能力可区分，安装不表示授权。'],
      ['智能体目录', 'catalog', 'agent', '具体执行主体可发现，声明与安装状态分别呈现。'],
      ['技能目录', 'catalog', 'skill', '真实方法正文作为内容，引用工具不产生权限。'],
      ['工作流目录', 'catalog', 'workflow', '浏览发布版本，不把作者草稿当成可执行版本。'],
      ['模型目录', 'catalog', 'model', '模型接入、访问与网关可用性分别呈现。'],
      ['插件目录', 'catalog', 'plugin', '个人可见；装载事实与已安装状态分别呈现。'],
      ['按能力搜索', 'catalog', 'search', '搜索“读取日程”先定位系统权限，再定位来源。'],
      ['无搜索结果', 'catalog', 'empty', '无结果有清除搜索操作，不伪装成加载失败。'],
      ['目录加载中', 'catalog', 'loading', '保留导航和行结构，不使用虚假百分比。'],
      ['目录加载失败', 'catalog', 'error', '保留搜索条件，重试返回同一结果上下文。'],
      ['离线目录', 'catalog', 'offline', '缓存可浏览；无法核验的远端能力不可执行。']
    ]
  ],
  [
    '系统应用',
    '§3、§7.1、§9.3',
    [
      ['日程 · 来源', 'system', 'sources', '本地来源与两次外部安装分别管理；权威不搬家。'],
      [
        '日程 · 谁可以使用',
        'system',
        'permissions',
        '面向具体智能体管理系统权限，不重复申请飞书读取权限。'
      ],
      [
        '日程 · 默认去向',
        'system',
        'destination',
        '新建默认本地；改外部默认去向仍需明确写入授权。'
      ],
      ['日程 · 合并视图', 'system', 'calendar', '读合并视图、改写回原处；每条记录保留来源。'],
      [
        '成员与通讯录 · 无企业',
        'system',
        'members',
        '无企业不隐藏应用；个人联系人可用，企业来源为空。'
      ],
      ['文档 · 本地与外部', 'system', 'documents', '外部文档保留原处权威，衍生内容保留来源限制。']
    ]
  ],
  [
    '外部应用',
    '§4.2、§5.1–5.2、§7.3',
    [
      ['飞书 · 能力概览', 'external', 'overview', '系统能力按来源对应；外部特有权限单独列出。'],
      ['飞书 · 多次安装', 'external', 'installations', '个人和企业安装同屏区分，不切换身份空间。'],
      [
        '飞书 · 用户授权',
        'external',
        'authorization',
        '核对外部账号与真实范围；登录不等于应用授权。'
      ],
      [
        '网页授权 · 等待返回',
        'external',
        'oauth',
        '外部授权浏览器返回后复核，保留尝试与会话定位。'
      ],
      [
        '等待外部管理员审核',
        'external',
        'approval',
        '审核等待独立于 KeeCo 使用授权，无无效“允许”按钮。'
      ],
      ['外部授权过期', 'external', 'expired', '重新授权指向原安装与原账号，不静默切换令牌。'],
      ['飞书 · 来源与送达', 'external', 'sources', '逐项开启系统应用来源；不开启未选择能力。'],
      ['飞书 · 特有权限', 'external', 'special', '只有系统应用未覆盖的操作在这里委托。'],
      [
        '腾讯会议 · 宿主不支持',
        'external',
        'unsupported',
        '明确平台限制；不自动降级其他认证或执行方式。'
      ],
      [
        '外部账号选择',
        'external',
        'accounts',
        '发起人显式选择有权使用的账号，不混用个人和企业授权。'
      ],
      [
        '远程 MCP · 来源绑定',
        'external',
        'mcp',
        '服务来源、声明与权限分开；未知工具需要重新判定。'
      ],
      [
        'HTTP 服务 · 安全输入',
        'external',
        'http',
        '凭据仅在安全表单输入，普通设置与聊天不暴露秘密。'
      ]
    ]
  ],
  [
    '执行主体与实现',
    '§3、§6、§7.1',
    [
      ['智能体 · 使用契约', 'detail', 'agent', '展示做什么、使用哪些能力、读写范围与具体版本。'],
      [
        '智能体 · 应用权限',
        'detail',
        'agent-permissions',
        '声明、当前授权、资源和期限可逐项核对。'
      ],
      ['长期授权设置', 'dialog', 'long-grant', '长期授权不默认勾选；明确主体、资源与期限。'],
      ['工作流 · 节点与需求', 'detail', 'workflow', '节点并集只展示可能需求，实际执行仍按需授权。'],
      ['技能 · 方法正文', 'detail', 'skill', '技能正文可阅读；方法不能给加载它的智能体增加权限。'],
      ['模型 · 网关配置', 'detail', 'model', '保存、加载与消费闭环；实际验证调用须授权和计量。'],
      ['插件 · 真实运行状态', 'detail', 'plugin', '区分安装版本、宿主生效代次、受保护基础服务。'],
      ['依赖版本冲突', 'dialog', 'dependency', '明确冲突与受影响安装，不复制安装规避单例限制。']
    ]
  ],
  [
    '会话中的受控使用',
    '§7.2–7.4、§9.3–9.4',
    [
      [
        '会话 · 批量按需授权',
        'session',
        'batch',
        '一张卡片逐项选择，主体、来源、目的地、期限齐全。'
      ],
      ['会话 · 部分拒绝', 'session', 'partial', '只批准选中项，未批准项不被任务恢复隐式授予。'],
      ['会话 · 缺少外部安装', 'session', 'missing', '安装在原卡片进入，完成后继续同一任务。'],
      [
        '会话 · 范围扩大',
        'session',
        'expanded',
        '新目的地需重新确认；这是总纲中的待确认收紧提案。'
      ],
      ['会话 · 企业上限拒绝', 'session', 'denied', '上限拒绝不显示可越权点击的允许按钮。'],
      [
        '会话 · 授权后续行',
        'session',
        'resumed',
        '重新核验后恢复；不产生第二个任务或重复外部写入。'
      ],
      [
        '会话 · 取消与恢复',
        'session',
        'cancelled',
        '取消后不调用；恢复前检查期限、版本及最新授权。'
      ],
      [
        '外部卡片 · 拒绝无权点击',
        'session',
        'callback',
        '签名有效仍需校验点击者；重复或迟到回调不能重结算。'
      ]
    ]
  ],
  [
    '安装、版本与退出',
    '§5、§6.2',
    [
      ['安装计划预览', 'dialog', 'install', '明确归属、版本、必需依赖；安装不授予声明权限。'],
      ['安装准备中', 'dialog', 'preparing', '真实阶段反馈；无证据时不展示百分比或剩余时间。'],
      ['安装失败与重试', 'dialog', 'install-failed', '复用原操作重试，原安装和已生效版本保留。'],
      [
        '设置已保存 · 待生效',
        'detail',
        'settings-pending',
        '保存成功不冒充运行消费成功；旧调用保留旧配置绑定。'
      ],
      ['更新 · 声明差异', 'dialog', 'update', '增加的权限和目的地突出显示，不自动续用旧授权。'],
      ['版本策略', 'dialog', 'version', '固定或跟随最新；默认固定为待确认提案。'],
      ['更新 · 需要重启', 'dialog', 'restart', '无法热装载如实呈现；重启后才确认生效。'],
      ['版本已撤销', 'detail', 'revoked', '旧任务的后续调用也拒绝，不凭 pin 保持执行权。'],
      ['停用影响确认', 'dialog', 'disable', '说明受影响能力，后续调用立即拒绝，已发出效果不回滚。'],
      ['卸载与密钥销毁', 'dialog', 'uninstall', '明确不可逆容器清理，保留系统应用业务内容。'],
      ['卸载 · 清理未完成', 'detail', 'cleanup', '访问已关闭与文件待清理分别显示，可受控重试。']
    ]
  ],
  [
    '治理、记录与迁入',
    '§7.5、§8、§10',
    [
      ['系统权限 · 按权限项', 'governance', 'permissions', '跨条目查看谁可使用系统权限。'],
      [
        '系统权限 · 按执行主体',
        'governance',
        'subjects',
        '授权精确到执行主体，无“所有智能体”泛化授权。'
      ],
      ['调用记录', 'governance', 'calls', '同一账本可按提供能力或使用能力两个视角查看。'],
      [
        '调用详情 · 授权依据',
        'governance',
        'call-detail',
        '来源、目的地、版本、授权依据与实际效果可追溯。'
      ],
      ['外部效果不明', 'governance', 'unknown', '不能显示为可安全重试；保留核验与对账入口。'],
      ['企业安装管理', 'governance', 'enterprise', '企业安装默认不开放，不覆盖个人安装与设置。'],
      [
        '企业按权限项开放',
        'dialog',
        'enterprise-grant',
        '管理员开放是上限，不代替个人用户令牌的委托。'
      ],
      [
        '离开企业后的状态',
        'governance',
        'left',
        '只清理此人的企业访问及副本，其他人的共享容器保留。'
      ],
      ['来源与发布管理', 'governance', 'sources', '发布者与分发来源分开，摘要不等于可信。'],
      [
        '发布审核与不可变版本',
        'governance',
        'publish',
        '草稿、审核、发布分开；不能修改已发布声明。'
      ],
      [
        '历史迁移 · 归属冲突',
        'governance',
        'migration',
        '证据不足不认领、不扩大权限；旧数据可恢复。'
      ],
      ['宿主运行诊断', 'governance', 'runtime', '读取实际宿主事实；状态未知不显示已就绪。']
    ]
  ]
];
export const scenarios = [];
for (const [group, ref, list] of groups)
  for (const [title, type, variant, note] of list)
    scenarios.push({
      id: `S${String(scenarios.length + 1).padStart(2, '0')}`,
      group,
      ref,
      title,
      type,
      variant,
      note,
      size: 'desktop',
      theme: 'light'
    });
const mobiles = [
  ['S01', '手机 · 系统应用目录'],
  ['S20', '手机 · 飞书安装'],
  ['S32', '手机 · 智能体权限'],
  ['S39', '手机 · 批量授权'],
  ['S43', '手机 · 企业拒绝'],
  ['S56', '手机 · 卸载确认'],
  ['S60', '手机 · 调用记录'],
  ['S15', '平板 · 默认去向']
];
for (const [i, [source, title]] of mobiles.entries())
  scenarios.push({
    ...scenarios.find((s) => s.id === source),
    id: `M${String(i + 1).padStart(2, '0')}`,
    group: '手机与平板',
    title,
    size: i === 7 ? 'tablet' : 'mobile',
    source,
    note: '沿用同一业务与授权契约；触控、横向表格与焦点路径单独适配。'
  });
for (const [i, [title, variant, note]] of [
  [
    '能力治理全景',
    'governance-map',
    '商店管理事实与契约；授权端口和运行时强制执行；不另建权限系统。'
  ],
  ['首次外部来源使用', 'first-use', '从缺能力到安装、外部授权、来源开启、使用委托，再恢复原任务。'],
  [
    '授权判定与拒绝分支',
    'authorization-map',
    '上限、声明、委托与确认逐层取交集；任何一层不扩大其他层。'
  ],
  ['版本更新与撤销', 'version-map', '候选、准备、提交、生效与旧绑定分开；撤销约束所有后续调用。'],
  [
    '安装、来源与数据归属',
    'ownership-map',
    '商店安装一对多外部安装；缓存按外部安装隔离；业务内容权威不迁移。'
  ]
].entries())
  scenarios.push({
    id: `F${String(i + 1).padStart(2, '0')}`,
    group: '结构与流程',
    title,
    type: 'flow',
    variant,
    note,
    ref: '§1–8',
    size: 'desktop',
    theme: 'light'
  });
for (const [i, source] of ['S01', 'S39', 'S61'].entries())
  scenarios.push({
    ...scenarios.find((s) => s.id === source),
    id: `T${String(i + 1).padStart(2, '0')}`,
    group: '暗色主题',
    title: `暗色 · ${scenarios.find((s) => s.id === source).title}`,
    theme: 'dark',
    source
  });
export const categories = [
  ['system', '系统应用'],
  ['external', '外部应用'],
  ['agent', '智能体'],
  ['skill', '技能'],
  ['workflow', '工作流'],
  ['model', '模型'],
  ['plugin', '插件']
];
export const catalogs = {
  system: [
    ['日程', '日历、日程与会议安排', '本机可用', 'S13', 'calendar'],
    ['会议', '录音、转写与会议纪要', '本机可用', 'S18', 'mic'],
    ['会话与消息', '会话、消息与外部入口', '本机可用', 'S39', 'chat'],
    ['待办与任务', '待办、期限与任务记录', '本机可用', 'S16', 'check'],
    ['文档', '文档、知识库与来源', '本机可用', 'S18', 'file'],
    ['文件', '本机文件与外部文件来源', '本机可用', 'S18', 'folder'],
    ['数据', '数据集、表格与分析', '本机可用', 'S18', 'grid'],
    ['白板', '画板与图形内容', '本机可用', 'S18', 'grid'],
    ['项目与代码', '项目文件、仓库与变更', '本机可用', 'S18', 'code'],
    ['成员与通讯录', '个人联系人与企业目录', '未添加企业来源', 'S17', 'users'],
    ['通知', '通知与外部送达', '本机可用', 'S25', 'bell']
  ],
  external: [
    ['飞书', '日程、文档、会话与通讯录来源', '已安装 · 需授权', 'S19', 'link'],
    ['企业微信', '会话入口、通讯录与通知', '未安装', 'S47', 'users'],
    ['钉钉', '通讯录、登录与消息入口', '未安装', 'S47', 'chat'],
    ['微信', '消息入口', '待核实接入限制', 'S19', 'chat'],
    ['Telegram', '消息入口', '未安装', 'S47', 'chat'],
    ['腾讯会议', '日程与会议记录来源', '本机不支持 CLI', 'S27', 'video'],
    ['CalDAV', '日程来源', '未安装', 'S47', 'calendar'],
    ['GitHub', '项目与代码来源', '未安装', 'S47', 'code'],
    ['Gitee', '项目与代码来源', '未安装', 'S47', 'code'],
    ['HTTP 服务', '指定来源的请求操作', '需配置', 'S30', 'link'],
    ['远程 MCP', '远程工具与特有能力', '未安装', 'S29', 'plug']
  ],
  agent: [
    ['日程助手', '整理日程、发现冲突并起草安排', '已安装 · 部分授权', 'S31', 'spark'],
    ['资料研究员', '检索资料并生成带来源的文档', '已安装 · 未授权', 'S31', 'file'],
    ['代码协作者', '检查项目变更并提出修改', '未安装', 'S47', 'code'],
    ['外部编程智能体', '经 A2A 或 CLI 委托任务', '仅桌面可用', 'S27', 'terminal']
  ],
  skill: [
    ['会议纪要整理', '从逐字稿提取议题、结论与待办', '已安装', 'S35', 'file'],
    ['资料核对', '逐项核对事实与资料出处', '未安装', 'S35', 'check'],
    ['项目审查', '检查项目变更与影响范围', '未安装', 'S35', 'code']
  ],
  workflow: [
    ['会前准备', '读取日程 → 整理材料 → 保存文档', '已安装 · 按需授权', 'S34', 'flow'],
    ['每周工作回顾', '汇总指定来源并生成回顾', '未安装', 'S34', 'flow'],
    ['资料归档', '校验来源并保存本地资料', '未安装', 'S34', 'folder']
  ],
  model: [
    ['通用文本模型', '文本、工具调用与长文档', '已安装 · 需配置', 'S36', 'spark'],
    ['视觉理解模型', '图片理解与文档识别', '已安装 · 可用', 'S36', 'image'],
    ['本地语言模型', '本机推理与工具调用', '宿主未就绪', 'S69', 'terminal']
  ],
  plugin: [
    ['日程实现', '日程操作与来源端口', '已装载 · 基础能力', 'S37', 'plug'],
    ['飞书实现', '认证、日历与消息适配', '已安装 · 待配置', 'S37', 'plug'],
    ['文档编辑器', '文档编辑与预览', '已装载', 'S37', 'file'],
    ['扩展工具包', '隔离运行的工具实现', '未安装', 'S47', 'plug']
  ]
};
const expanded = [
  [
    '会议 · 录音与外部记录',
    'system',
    'meeting',
    '现有会议流程仍在共享会话；外部记录作为来源汇入。'
  ],
  [
    '会话与消息 · 入口',
    'system',
    'messages',
    '发送者须有绑定身份；入口开启不授予成员或智能体权限。'
  ],
  ['待办 · 来源与新建', 'system', 'tasks', '新建默认本地；外部待办修改写回原处。'],
  ['文件 · 外部预览', 'system', 'files', '预览保留来源；手机文件不提供内容编辑。'],
  ['数据 · 表格来源', 'system', 'data', '系统数据权限消费已开启来源，不另建飞书数据权限副本。'],
  ['白板 · 来源', 'system', 'whiteboard', '外部画板与本地画板区分，写回原处。'],
  ['项目与代码 · 仓库', 'system', 'projects', '全局项目会话导航保留，项目文件与 Git 位于工作区。'],
  ['通知 · 送达', 'system', 'notifications', '消息目的地明确；送达许可不能转为读取个人会话权限。'],
  ['CalDAV · 服务设置', 'external', 'caldav', '凭据仅输入安全表单；具体平台能力须真实验收。'],
  [
    'GitHub · 安装与仓库范围',
    'external',
    'github',
    '外部安装与仓库资源范围独立，声明不得自动扩展到全部仓库。'
  ],
  ['企业微信 · 企业安装', 'external', 'wecom', '管理员显式建立外部企业映射，企业安装默认不开放。'],
  ['Telegram · 消息入口', 'external', 'telegram', '未知发送者不可借机器人使用本机所有者权限。'],
  ['设备码授权', 'external', 'device-code', '设备码是认证流程示意；授权完成不等于使用委托。'],
  [
    '授权返回 · 账号不匹配',
    'external',
    'mismatch',
    '返回另一外部账号时不能替换原绑定，需重新选择或重新授权。'
  ],
  ['外部写入失败', 'system', 'write-failed', '失败后不自动另存本地冒充成功，保留待提交内容。'],
  ['配置保存失败', 'detail', 'save-failed', '不报保存成功；保留输入与原生效配置。'],
  ['来源暂不可用', 'system', 'source-offline', '标明部分来源未返回，不把不完整结果当完整日程。']
];
for (const [i, [title, type, variant, note]] of expanded.entries())
  scenarios.push({
    id: `S${70 + i}`,
    group: type === 'system' ? '系统领域补充' : '接入与失败补充',
    title,
    type,
    variant,
    note,
    ref: '§3、§5、§7、§9',
    size: 'desktop',
    theme: 'light'
  });
const systemTargets = {
  会议: 'S70',
  会话与消息: 'S71',
  待办与任务: 'S72',
  文件: 'S73',
  数据: 'S74',
  白板: 'S75',
  项目与代码: 'S76',
  通知: 'S77'
};
for (const item of catalogs.system) if (systemTargets[item[0]]) item[3] = systemTargets[item[0]];
const externalTargets = { 企业微信: 'S80', Telegram: 'S81', CalDAV: 'S78', GitHub: 'S79' };
for (const item of catalogs.external)
  if (externalTargets[item[0]]) item[3] = externalTargets[item[0]];
for (const [id, title, type, variant, note] of [
  [
    'S87',
    '会话 · 仅完成已批准操作',
    'session',
    'resumed-partial',
    '只批准读取时，不发送消息；结果明确列出未执行项。'
  ],
  [
    'S88',
    '停用完成',
    'detail',
    'disabled',
    '停用保留版本、配置和授权记录；它不同于发布版本被撤销。'
  ],
  [
    'S89',
    '卸载清理完成',
    'detail',
    'removed',
    '容器密钥与缓存已清理，系统应用业务内容及合法审计保留。'
  ]
])
  scenarios.push({
    id,
    title,
    type,
    variant,
    note,
    group: '控制结果补充',
    ref: '§5.4、§7.3',
    size: 'desktop',
    theme: 'light'
  });
for (const [id, title, type, variant, note] of [
  [
    'S90',
    '撤销单项使用授权',
    'dialog',
    'revoke-grant',
    '仅撤销这个执行主体的这一项委托，不停用安装、不撤销其他权限。'
  ],
  [
    'S91',
    '单项使用授权已撤销',
    'detail',
    'agent-permissions-revoked',
    '读取日程的后续调用被拒绝，声明与其他权限记录保留。'
  ],
  [
    'S92',
    '撤销外部账号授权',
    'dialog',
    'revoke-external',
    '只撤销指定账号与外部安装的用户授权，不等同于卸载整个应用。'
  ],
  [
    'S93',
    '外部账号授权已撤销',
    'external',
    'authorization-revoked',
    '商店安装保留；对应来源不可继续访问，其他账号授权不受影响。'
  ]
])
  scenarios.push({
    id,
    title,
    type,
    variant,
    note,
    group: '控制结果补充',
    ref: '§5.4、§7.1–7.3',
    size: 'desktop',
    theme: 'light'
  });

// Latest application-centered path. Existing scenario IDs remain stable.
scenarios.unshift(
  ...[
    ['U01', '浏览应用 · 全部', 'all', '全部汇总七类条目；日常默认仍为系统应用，可主动切换全部。'],
    [
      'U02',
      '安装前 · 应用详情',
      'store-detail',
      '安装前查看真实内容、版本和所需权限；无停用、卸载或可写授权。'
    ],
    [
      'U03',
      '已安装应用',
      'installed',
      '按具体安装再次进入应用；内置、个人安装与企业提供同屏区分。'
    ],
    [
      'U04',
      '安装后 · 应用管理',
      'overview',
      '安装成功进入应用管理；未配置与未授权保持可见，可稍后处理。'
    ],
    ['U05', '应用内 · 权限', 'permissions', '外部授权与使用委托分开；系统能力仍引用系统权限权威。'],
    ['U06', '应用内 · 信息', 'information', '当前安装的版本、来源、数据与卸载统一收在应用中。'],
    [
      'U07',
      '手机 · 已安装应用管理',
      'overview',
      '手机沿用同一应用管理路径；主要操作可达，页签可横向滚动。'
    ]
  ].map(([id, title, variant, note]) => ({
    id,
    title,
    variant,
    note,
    type: 'application',
    group: '应用安装与管理主路径',
    ref: '§9.1–9.3',
    size: id === 'U07' ? 'mobile' : 'desktop',
    theme: 'light'
  }))
);

scenarios.splice(
  7,
  0,
  ...[
    [
      'U08',
      '应用内 · 授权确认',
      'dialog',
      'app-grant',
      '在当前应用内明确执行主体、系统权限、具体来源与期限；不跳离应用管理。'
    ],
    [
      'U09',
      '应用内 · 授权结果',
      'application',
      'permissions-granted',
      '批准后返回同一应用权限页；仅改变批准项，不开放其他来源或智能体。'
    ]
  ].map(([id, title, type, variant, note]) => ({
    id,
    title,
    type,
    variant,
    note,
    group: '应用安装与管理主路径',
    ref: '§7.3、§9.1–9.3',
    size: 'desktop',
    theme: 'light'
  }))
);

scenarios.splice(
  9,
  0,
  ...[
    [
      'V01',
      '受信工具 · 直接发布',
      'publication',
      'trusted',
      '免人工审核；校验构建来源、完整性、声明与依赖，明确发布范围。'
    ],
    [
      'V02',
      '外部来源 · 扫描中',
      'publication',
      'scanning',
      '扫描未完成不可发布或安装，不用假百分比表示进度。'
    ],
    [
      'V03',
      '外部来源 · 扫描通过',
      'publication',
      'passed',
      '结果绑定当前产物与依赖，不表示所有后续行为安全或已获权限。'
    ],
    [
      'V04',
      '外部来源 · 扫描阻断',
      'publication',
      'blocked',
      '发现凭据或未声明入口则阻断，修改后新产物重新扫描。'
    ],
    [
      'V05',
      '安装完成 · 直接打开',
      'application',
      'native-ready',
      '安装完成依赖准备，可立即打开；资源访问在首次需要时按需授权。'
    ],
    [
      'V06',
      '手机 · 应用详情',
      'application',
      'store-detail',
      '应用图标、用途与安装动作优先；元信息、预览与权限说明向下展开。'
    ]
  ].map(([id, title, type, variant, note]) => ({
    id,
    title,
    type,
    variant,
    note,
    group: '发布准入与直接使用',
    ref: '§6.3、§9.2',
    size: id === 'V06' ? 'mobile' : 'desktop',
    theme: 'light'
  }))
);

scenarios.splice(
  15,
  0,
  ...[
    [
      'V07',
      '发布完成 · 尚未安装',
      'publication',
      'published',
      '发布与安装分开；市场可见不意味着自动安装或获得运行权限。'
    ],
    [
      'V08',
      '受信应用 · 安装前',
      'application',
      'native-store',
      '发布版本可查看内容与权限声明，未安装不出现可写管理控件。'
    ],
    [
      'V09',
      '受信应用 · 安装确认',
      'dialog',
      'native-install',
      '完成依赖准备后可直接打开；安装过程不替用户批准资源权限。'
    ]
  ].map(([id, title, type, variant, note]) => ({
    id,
    title,
    type,
    variant,
    note,
    group: '发布准入与直接使用',
    ref: '§6.3、§9.2',
    size: 'desktop',
    theme: 'light'
  }))
);

// Current delivery scope: storefront and installation prerequisites only.
const frontExcluded = new Set([
  'U08',
  'U09',
  'S14',
  'S16',
  'S32',
  'S33',
  ...Array.from({ length: 8 }, (_, i) => 'S' + (39 + i)),
  ...Array.from({ length: 5 }, (_, i) => 'S' + (58 + i)),
  'S68',
  'S84',
  'S86',
  'S87',
  'S90',
  'S91',
  'M03',
  'M04',
  'M05',
  'M07',
  'T02',
  'T03',
  'F01',
  'F02',
  'F03',
  'F04',
  'F05'
]);
for (let i = scenarios.length - 1; i >= 0; i--)
  if (frontExcluded.has(scenarios[i].id)) scenarios.splice(i, 1);
for (const s of scenarios) {
  if (s.id === 'S31') {
    s.title = '智能体 · 商店信息';
    s.note = '只展示条目内容、版本、安装及依赖；应用使用交由装配系统。';
  }
  if (s.id === 'S34') {
    s.title = '工作流 · 商店信息';
    s.note = '只展示工作流条目、发布版本与安装信息，不展开执行节点。';
  }
  if (s.id === 'U05') {
    s.title = '应用自身 · 权限与账号';
    s.note = '管理应用外部账号授权与来源，不提供智能体使用委托界面。';
  }
  if (s.id === 'V05') s.note = '安装完成可打开；图纸止于交接，不展开装配或实际运行。';
  if (s.id === 'S18') {
    s.title = '文档 · 来源设置';
    s.note = '管理应用来源与默认保存位置，不展开文档业务界面。';
  }
  if (s.type === 'system') {
    s.group = '系统应用前置设置';
    s.note = '应用信息、来源与默认去向；打开后的领域界面不在本册范围。';
  }
  if (s.id === 'S37') s.note = '查看安装版本、必要依赖与宿主准备状态，不展开智能体装配。';
  if (s.group === '执行主体与实现') s.group = '条目信息与安装前提';
  if (s.group === '治理、记录与迁入') s.group = '来源、发布与安装管理';
  if (s.id === 'S69') {
    s.title = '安装环境检查';
    s.note = '检查宿主与安装前提，不展开运行任务或调用记录。';
  }
}

// Multi-domain app relationships. Evidence is recorded outside these example states.
scenarios.splice(
  7,
  0,
  ...[
    [
      'E01',
      '飞书 · 多领域能力与系统去向',
      'overview',
      '一个安装提供多个领域；逐项呈现来源、入口、送达、身份与前提，不将全应用标为已授权。'
    ],
    [
      'E02',
      '飞书 · 按身份与领域管理权限',
      'permissions',
      '外部安装、调用身份、权限开通、授权范围与来源状态分别表达；只申请本次选择的受支持用户权限。'
    ],
    [
      'E03',
      '日程能力 · 操作与权限',
      'calendar',
      '当前读取适配只提供日历列表和日程读取，不由宽 scope 推导写入；显示对应系统应用。'
    ],
    [
      'E04',
      '消息与通知 · 共享能力、独立范围',
      'messages',
      '接收消息映射会话与消息，通知发送映射通知；同一应用身份不等于所有会话可访问。'
    ],
    [
      'E05',
      '通讯录 · 企业范围与成员同步',
      'contacts',
      '应用身份、外部数据范围及企业开放分别校验；同步成员关系不隐式创建账号。'
    ],
    [
      'E06',
      '领域未提供 · 不误导重复授权',
      'unsupported',
      '文档、文件、数据、待办、会议内容、白板及原生审批保留去向，本版本未提供时不能靠授权变成可用。'
    ],
    [
      'E07',
      '增量授权 · 核对本次选择',
      'request',
      '只带入勾选的受支持用户身份操作，取消不授权，前往外部平台不等于授权成功。'
    ],
    [
      'E08',
      '平台配置 · 生效与候选分开',
      'platform',
      '权限发布、用户授权、数据范围、事件入口和当前版本支持分别核对，不暴露秘密。'
    ],
    [
      'E09',
      '外部安装与调用身份',
      'identities',
      '同一商店安装下的个人与企业外部安装、用户与应用身份分别管理；登录不授予业务权限。'
    ],
    [
      'E10',
      '日程 · 多个外部来源',
      'sources',
      '从系统应用反查具体安装、资源与状态；新来源须显式开启，内容仍由原处持有。'
    ],
    [
      'E11',
      '腾讯会议 · 不同接入方式的能力',
      'tencent',
      'CLI 和 CalDAV 分别检查，只将已确认的日程读取列为本版本能力；会议写入或内容来源不自动成立。'
    ],
    [
      'E12',
      '外部应用 · 按实际能力比较',
      'providers',
      '飞书、企业微信、钉钉、消息平台、日历与仓库应用各自映射；不复制同一套权限模板。'
    ],
    [
      'E13',
      '手机 · 多领域能力清单',
      'overview',
      '窄屏将系统去向、角色与状态保留在每个领域条目内，管理权限动作可达。'
    ],
    ['E14', '暗色 · 领域权限清单', 'permissions', '深色主题保留身份、状态、范围层级与可见焦点。'],
    [
      'E15',
      '日程 · 选择具体资源范围',
      'resources',
      '不默认选择日历，保留操作范围；外部令牌权限更宽也不自动包含未选择资源。'
    ],
    [
      'E16',
      '授权后 · 来源尚未开启',
      'authorized',
      '授权成功、资源选择与来源开启是不同步骤；不得静默启用全部应用领域。'
    ]
  ].map(([id, title, variant, note]) => ({
    id,
    title,
    type: 'capability',
    variant,
    note,
    group: '外部应用多领域关系',
    ref: '§9.2–9.3；能力证据记录',
    size: id === 'E13' ? 'mobile' : 'desktop',
    theme: id === 'E14' ? 'dark' : 'light'
  }))
);
for (const s of scenarios) {
  if (s.id === 'U04') s.title = '安装后 · 多领域能力管理';
  if (s.id === 'U05') s.title = '应用自身 · 领域权限清单';
}
for (const [key, rows] of Object.entries(catalogs))
  for (const row of rows) {
    if (row[0] === '飞书') row[1] = '日程、消息、通知、组织与身份接入';
    if (row[0] === '腾讯会议') {
      row[1] = '通过 CLI 或 CalDAV 读取会议安排';
      row[3] = 'E11';
    }
  }
