// Design evidence and example states; never a runtime capability registry.
export const capabilityDomains = [
  {
    key: 'calendar',
    name: '日历与日程',
    icon: 'calendar',
    target: '日程',
    role: '来源',
    identity: '用户身份',
    operations: '读取日历列表、读取日程',
    status: '待授权',
    go: 'E03',
    supported: true
  },
  {
    key: 'messages',
    name: '消息与卡片',
    icon: 'chat',
    target: '会话与消息',
    role: '入口与送达',
    identity: '应用身份',
    operations: '接收消息、发送消息、更新卡片',
    status: '待配置',
    go: 'E04',
    supported: true
  },
  {
    key: 'notifications',
    name: '通知送达',
    icon: 'bell',
    target: '通知',
    role: '送达',
    identity: '应用身份',
    operations: '向指定用户或群发送通知',
    status: '未启用',
    go: 'E04',
    supported: true
  },
  {
    key: 'contacts',
    name: '组织与通讯录',
    icon: 'users',
    target: '成员与通讯录',
    role: '来源',
    identity: '应用身份',
    operations: '读取部门与成员、同步组织目录',
    status: '需企业安装',
    go: 'E09',
    supported: true
  },
  {
    key: 'login',
    name: '飞书登录',
    icon: 'key',
    target: '身份验证',
    role: '登录方式',
    identity: '用户身份',
    operations: '验证外部身份并关联统一账号',
    status: '仅 Web 管理',
    go: 'E09',
    supported: true
  },
  {
    key: 'documents',
    name: '云文档与知识库',
    icon: 'file',
    target: '文档',
    role: '来源与写回',
    identity: '按操作确认',
    operations: '云文档、知识空间与评论',
    status: '当前版本未提供',
    go: 'E06',
    supported: false
  },
  {
    key: 'files',
    name: '云空间与附件',
    icon: 'folder',
    target: '文件',
    role: '来源与写回',
    identity: '按操作确认',
    operations: '云空间文件与资料附件',
    status: '当前版本未提供',
    go: 'E06',
    supported: false
  },
  {
    key: 'data',
    name: '表格与多维表格',
    icon: 'grid',
    target: '数据',
    role: '来源与写回',
    identity: '按操作确认',
    operations: '电子表格、多维表格与记录',
    status: '当前版本未提供',
    go: 'E06',
    supported: false
  },
  {
    key: 'tasks',
    name: '飞书任务',
    icon: 'check',
    target: '待办与任务',
    role: '来源与写回',
    identity: '按操作确认',
    operations: '待办、任务清单与协作',
    status: '当前版本未提供',
    go: 'E06',
    supported: false
  },
  {
    key: 'meetings',
    name: '妙记与会议内容',
    icon: 'mic',
    target: '会议',
    role: '来源',
    identity: '按操作确认',
    operations: '会议内容与转写资料',
    status: '当前版本未提供',
    go: 'E06',
    supported: false
  },
  {
    key: 'whiteboard',
    name: '画板',
    icon: 'image',
    target: '白板',
    role: '来源与写回',
    identity: '按操作确认',
    operations: '外部画板与图形内容',
    status: '当前版本未提供',
    go: 'E06',
    supported: false
  },
  {
    key: 'approval',
    name: '原生审批',
    icon: 'shield',
    target: '飞书特有能力',
    role: '外部操作',
    identity: '按操作确认',
    operations: '审批定义、实例与原生审批流程',
    status: '当前版本未提供',
    go: 'E06',
    supported: false
  }
];
export const capabilityPermissions = [
  {
    key: 'calendar-list',
    domain: '日程',
    name: '读取日历列表',
    identity: '用户身份',
    platform: '已开通',
    grant: '待用户授权',
    resource: '尚未选择日历',
    scope: 'calendar:calendar:read',
    go: 'E03',
    eligible: true
  },
  {
    key: 'calendar-read',
    domain: '日程',
    name: '读取日程',
    identity: '用户身份',
    platform: '已开通',
    grant: '待用户授权',
    resource: '尚未选择日历',
    scope: 'calendar:calendar.event:read',
    go: 'E03',
    eligible: true
  },
  {
    key: 'message-read',
    domain: '会话与消息',
    name: '接收机器人消息',
    identity: '应用身份',
    platform: '已开通',
    grant: '事件待配置',
    resource: '与机器人交互的已绑定会话',
    scope: 'im:message.p2p_msg:readonly / im:message.group_at_msg:readonly（按入口择需）',
    go: 'E04',
    eligible: false
  },
  {
    key: 'message-send',
    domain: '通知',
    name: '发送消息与通知',
    identity: '应用身份',
    platform: '已开通',
    grant: '目的地未选择',
    resource: '未指定用户或群',
    scope: 'im:message:send_as_bot',
    go: 'E04',
    eligible: false
  },
  {
    key: 'card-update',
    domain: '会话与消息',
    name: '更新已发送卡片',
    identity: '应用身份',
    platform: '已开通',
    grant: '待配置',
    resource: '此安装发送的卡片',
    scope: '平台权限与当前卡片版本逐项核对',
    go: 'E04',
    eligible: false
  },
  {
    key: 'contacts-read',
    domain: '成员与通讯录',
    name: '读取部门与成员',
    identity: '应用身份',
    platform: '需企业安装',
    grant: '当前个人安装不可用',
    resource: '选择企业安装后配置',
    scope: '部门、成员及所需字段权限分别核对',
    go: 'E09',
    eligible: false
  },
  {
    key: 'doc-read',
    domain: '文档',
    name: '读取云文档',
    identity: '按操作确认',
    platform: '待核验',
    grant: '当前版本未提供',
    resource: '无可用来源',
    scope: 'docx:document:readonly（平台权限示例）',
    go: 'E06',
    eligible: false
  },
  {
    key: 'base-read',
    domain: '数据',
    name: '读取多维表格',
    identity: '按操作确认',
    platform: '待核验',
    grant: '当前版本未提供',
    resource: '无可用来源',
    scope: 'bitable:app（平台权限示例）',
    go: 'E06',
    eligible: false
  }
];
export const providerCoverage = [
  [
    '飞书',
    '日程；会话与消息；通知；成员与通讯录',
    '用户身份 / 应用身份分开',
    '登录属于身份层；其他领域逐版本判断',
    'E01'
  ],
  [
    '企业微信',
    '会话与消息；通知',
    '企业应用身份',
    'Web 身份接入另管；通讯录与待办来源待接入',
    'S80'
  ],
  [
    '钉钉',
    '会话与消息；通知；成员与通讯录',
    '应用身份 / 企业范围',
    'Web 身份接入另管；按领域检查',
    'E12'
  ],
  ['微信、Telegram', '会话与消息；通知', '各自平台身份', '不继承企业通讯录、日历或文档权限', 'S81'],
  [
    '腾讯会议',
    '日程',
    'CLI / CalDAV 各自授权',
    '读取会议安排；创建会议与会议内容未确认可用',
    'E11'
  ],
  ['CalDAV', '日程', '服务账号与指定日历', '按实际实现提供读取，不推导会议内容', 'S78'],
  [
    'GitHub、Gitee',
    '项目与代码',
    '外部账号与仓库范围',
    '读取与写入链路分开，宽 scope 不等于可写',
    'S79'
  ],
  [
    'HTTP 服务、远程 MCP',
    '按具体操作映射；未映射项为外部特有能力',
    '按该服务声明',
    '不按接入协议名推断具备所有系统能力',
    'S29'
  ]
];
