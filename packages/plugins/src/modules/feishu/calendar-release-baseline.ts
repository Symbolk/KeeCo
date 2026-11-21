import type { AppStoreSourceInput } from '@keeco/plugin-platform/resources';
/** Original source bytes for the two releases preceding calendar configuration. */
export const calendarReleaseBaseline: readonly AppStoreSourceInput[] = [
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'feishu',
    revision: '2026.10.31.1',
    predecessor: null,
    item: {
      kind: 'external-app',
      name: '飞书',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.10.31.1',
      artifactDigest: 'sha256:18a49c978fb7a7da9849e8addccf4df7b06e2ea3b742ec7b450ed2662112dc4b',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'web'],
        capabilities: [
          {
            key: 'calendar',
            name: '日历读取',
            systemApp: 'agenda',
            role: 'source',
            operations: ['list-calendars', 'read-events']
          },
          {
            key: 'messages',
            name: '消息与卡片',
            systemApp: 'sessions',
            role: 'delivery',
            operations: ['sendFeishuMessage', 'updateFeishuCard']
          },
          {
            key: 'message-ingress',
            name: '消息入口',
            systemApp: 'sessions',
            role: 'source',
            operations: ['decodeFeishuEvent']
          },
          {
            key: 'notification-delivery',
            name: '通知送达',
            systemApp: 'notifications',
            role: 'delivery',
            operations: ['sendFeishuMessage']
          },
          {
            key: 'organization',
            name: '组织读取',
            systemApp: 'directory',
            role: 'source',
            operations: ['orgSnapshotLoader']
          }
        ],
        permissions: []
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"feishu","revision":"2026.10.31.1","predecessor":null,"contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"external-app","name":"飞书","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","web"],"capabilities":[{"key":"calendar","name":"日历读取","systemApp":"agenda","role":"source","operations":["list-calendars","read-events"]},{"key":"messages","name":"消息与卡片","systemApp":"sessions","role":"delivery","operations":["sendFeishuMessage","updateFeishuCard"]},{"key":"message-ingress","name":"消息入口","systemApp":"sessions","role":"source","operations":["decodeFeishuEvent"]},{"key":"notification-delivery","name":"通知送达","systemApp":"notifications","role":"delivery","operations":["sendFeishuMessage"]},{"key":"organization","name":"组织读取","systemApp":"directory","role":"source","operations":["orgSnapshotLoader"]}],"permissions":[]},"implementations":[{"path":"packages/plugins/src/builtin/connectors/feishu/calendar-protocol.ts","symbol":"invokeFeishuCalendar","operations":["list-calendars","read-events"],"authorization":"Existing provider credential and calendar scopes; unified agenda permission integration pending"},{"path":"apps/api/src/channels-feishu.ts","symbol":"createFeishuChannelAdapter","operations":["sendFeishuMessage","updateFeishuCard","decodeFeishuEvent"],"authorization":"Channel destination/credential authority; inbound event verification; nativeActions=false"},{"path":"apps/api/src/org-sync-source.ts","symbol":"orgSnapshotLoader","operations":["orgSnapshotLoader"],"authorization":"Enterprise credentials and organization sync authority; email/name prerequisites"}],"gaps":["No docs/wiki, files/drive, spreadsheets/base, tasks, meeting-content/minutes, whiteboard or native approval implementation is provided.","No arbitrary history-message read or native card-button execution is claimed.","Organization sync is enterprise-scoped, not a default personal contacts sync.","Feishu login is identity only and grants no business permissions.","System-app permission integration, per-install encrypted containers and actual host preparation remain pending."]}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'feishu',
    revision: '2026.11.01.2',
    predecessor: '2026.10.31.1',
    item: {
      kind: 'external-app',
      name: '飞书',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.2',
      artifactDigest: 'sha256:db4ab10a3dd01bd9e820d9b280cadcadfd8721e935f518907bdb37d6317c92e0',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'web'],
        capabilities: [
          {
            key: 'calendar',
            name: '日历读取',
            systemApp: 'agenda',
            role: 'source',
            operations: ['list-calendars', 'read-events']
          },
          {
            key: 'messages',
            name: '消息与卡片',
            systemApp: 'sessions',
            role: 'delivery',
            operations: ['sendFeishuMessage', 'updateFeishuCard']
          },
          {
            key: 'message-ingress',
            name: '消息入口',
            systemApp: 'sessions',
            role: 'source',
            operations: ['decodeFeishuEvent']
          },
          {
            key: 'notification-delivery',
            name: '通知送达',
            systemApp: 'notifications',
            role: 'delivery',
            operations: ['sendFeishuMessage']
          },
          {
            key: 'organization',
            name: '组织读取',
            systemApp: 'directory',
            role: 'source',
            operations: ['orgSnapshotLoader']
          }
        ],
        permissions: [],
        presentation: {
          summary: '飞书日历、消息和组织信息的来源与送达能力。',
          body: '飞书日历作为日程的外部来源，读取日历列表和日程。消息与卡片用于会话消息和通知送达；经验证的飞书消息事件可作为消息入口。组织读取用于企业成员与通讯录。各领域使用各自的外部凭据、范围和资源授权。\n\n本版本尚未接通从应用商店安装、准备和统一授权的完整路径。下列内容描述已有接入范围，不表示当前所有者已经获得这些能力。\n\n使用飞书登录仅用于确认身份，不授予日历、消息、组织或其他业务权限。组织同步受企业范围限制，不是默认的个人通讯录同步。\n\n本版本不提供飞书文档、知识库、云盘、表格、多维表格、任务、会议内容、妙记、白板或原生审批；也不提供任意历史消息读取或卡片按钮执行。',
          releaseNotes:
            '补充各业务领域、内置应用去向和使用前提，明确身份登录与业务权限的边界；未增加可调用领域。',
          capabilityNotes: [
            {
              capabilityKey: 'calendar',
              text: '作为日程来源读取飞书日历和事件；需要对应凭据及日历范围。本版本不提供外部日历写入。'
            },
            {
              capabilityKey: 'messages',
              text: '向已授权的飞书目标发送消息、更新卡片；受目标与凭据授权约束，不包含任意历史消息读取或卡片按钮执行。'
            },
            {
              capabilityKey: 'message-ingress',
              text: '将已验证的飞书事件接入消息。事件真实性须经验证，接收事件本身不授予后续操作权限。'
            },
            {
              capabilityKey: 'notification-delivery',
              text: '通过飞书向指定目标送达通知；凭据、目标和送达授权须分别有效。'
            },
            {
              capabilityKey: 'organization',
              text: '在企业范围读取组织目录；需要企业凭据、组织同步授权及有效成员资料，不默认同步个人通讯录。'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"feishu","revision":"2026.11.01.2","predecessor":"2026.10.31.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"external-app","name":"飞书","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","web"],"capabilities":[{"key":"calendar","name":"日历读取","systemApp":"agenda","role":"source","operations":["list-calendars","read-events"]},{"key":"messages","name":"消息与卡片","systemApp":"sessions","role":"delivery","operations":["sendFeishuMessage","updateFeishuCard"]},{"key":"message-ingress","name":"消息入口","systemApp":"sessions","role":"source","operations":["decodeFeishuEvent"]},{"key":"notification-delivery","name":"通知送达","systemApp":"notifications","role":"delivery","operations":["sendFeishuMessage"]},{"key":"organization","name":"组织读取","systemApp":"directory","role":"source","operations":["orgSnapshotLoader"]}],"permissions":[],"presentation":{"summary":"飞书日历、消息和组织信息的来源与送达能力。","body":"飞书日历作为日程的外部来源，读取日历列表和日程。消息与卡片用于会话消息和通知送达；经验证的飞书消息事件可作为消息入口。组织读取用于企业成员与通讯录。各领域使用各自的外部凭据、范围和资源授权。\\n\\n本版本尚未接通从应用商店安装、准备和统一授权的完整路径。下列内容描述已有接入范围，不表示当前所有者已经获得这些能力。\\n\\n使用飞书登录仅用于确认身份，不授予日历、消息、组织或其他业务权限。组织同步受企业范围限制，不是默认的个人通讯录同步。\\n\\n本版本不提供飞书文档、知识库、云盘、表格、多维表格、任务、会议内容、妙记、白板或原生审批；也不提供任意历史消息读取或卡片按钮执行。","releaseNotes":"补充各业务领域、内置应用去向和使用前提，明确身份登录与业务权限的边界；未增加可调用领域。","capabilityNotes":[{"capabilityKey":"calendar","text":"作为日程来源读取飞书日历和事件；需要对应凭据及日历范围。本版本不提供外部日历写入。"},{"capabilityKey":"messages","text":"向已授权的飞书目标发送消息、更新卡片；受目标与凭据授权约束，不包含任意历史消息读取或卡片按钮执行。"},{"capabilityKey":"message-ingress","text":"将已验证的飞书事件接入消息。事件真实性须经验证，接收事件本身不授予后续操作权限。"},{"capabilityKey":"notification-delivery","text":"通过飞书向指定目标送达通知；凭据、目标和送达授权须分别有效。"},{"capabilityKey":"organization","text":"在企业范围读取组织目录；需要企业凭据、组织同步授权及有效成员资料，不默认同步个人通讯录。"}]}},"implementations":[{"path":"packages/plugins/src/builtin/connectors/feishu/calendar-protocol.ts","symbol":"invokeFeishuCalendar","operations":["list-calendars","read-events"],"authorization":"Existing provider credential and calendar scopes; unified agenda permission integration pending"},{"path":"apps/api/src/channels-feishu.ts","symbol":"createFeishuChannelAdapter","operations":["sendFeishuMessage","updateFeishuCard","decodeFeishuEvent"],"authorization":"Channel destination/credential authority; inbound event verification; nativeActions=false"},{"path":"apps/api/src/org-sync-source.ts","symbol":"orgSnapshotLoader","operations":["orgSnapshotLoader"],"authorization":"Enterprise credentials and organization sync authority; email/name prerequisites"}],"gaps":["No docs/wiki, files/drive, spreadsheets/base, tasks, meeting-content/minutes, whiteboard or native approval implementation is provided.","No arbitrary history-message read or native card-button execution is claimed.","Organization sync is enterprise-scoped, not a default personal contacts sync.","Feishu login is identity only and grants no business permissions.","System-app permission integration, per-install encrypted containers and actual host preparation remain pending."]}'
  }
];
