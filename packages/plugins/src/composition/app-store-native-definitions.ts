import {
  deviceApplicationDescription,
  legacyDeviceApplicationDescription
} from './app-store-device-definition.js';
import { retainedNativeSessionsDescriptions } from './app-store-sessions-history.js';
import { httpAppDescription } from './app-store-http-definition.js';
import { DATA_APPLICATION_PERMISSIONS } from '../builtin/data/application.js';
import {
  osAppStoreDescriptions,
  osAppStoreDescriptionHistory
} from './app-store-os-definitions.js';
import { retainedNativePresentationDescriptions } from './app-store-native-presentation-history.js';
import { appStoreManifestSchema, type AppStoreManifest } from '@keeco/contracts';
import { descriptionDigest, type AppStoreSourceInput } from '@keeco/app-store';

/** Source declarations only. These references describe existing implementation;
 * Cordis/host preparation must resolve them and verify ABI/version/live health.
 * The artifact hashes this description, never the referenced executable code. */
export interface NativeImplementationReference {
  path: string;
  symbol: string;
  operations: string[];
  authorization: string;
}
export interface NativeDescription {
  key: string;
  name: string;
  kind: 'system-app' | 'external-app';
  hosts: AppStoreManifest['hosts'];
  capabilities: AppStoreManifest['capabilities'];
  permissions: string[];
  implementations: NativeImplementationReference[];
  gaps: string[];
}
export interface NativeDescriptionArtifact {
  format: 'keeco-native-description';
  schemaVersion: 1;
  sourceIdentity: string;
  sourceKey: string;
  revision: string;
  predecessor: string | null;
  contentKind: 'data-only';
  implementationCodeHashed: false;
  signature: false;
  runtimeHealth: false;
  permissionIntegration: 'pending';
  hostPreparation: 'pending';
  item: AppStoreSourceInput['item'];
  manifest: AppStoreManifest;
  implementations: NativeImplementationReference[];
  gaps: string[];
}
const domain = (
  key: string,
  name: string,
  path: string,
  symbol: string,
  operations: string[],
  authorization: string,
  gaps: string[] = [],
  hosts: AppStoreManifest['hosts'] = ['desktop', 'web']
): NativeDescription => ({
  key,
  name,
  kind: 'system-app',
  hosts,
  capabilities: [{ key, name, systemApp: key, role: 'native', operations }],
  permissions: [],
  implementations: [{ path, symbol, operations, authorization }],
  gaps: [
    'System-app permission unification and actual host preparation are pending; this declaration grants no rights.',
    ...gaps
  ]
});

// Product-owned immutable release. Changes require a new revision/label and an
// explicit predecessor; persisted descriptions from older releases stay readable.
const release = { revision: '2026.10.31.1', predecessor: null } as const;
const definitions: NativeDescription[] = [
  domain(
    'agenda',
    '日程',
    'packages/plugins/src/builtin/meeting-agenda/service.ts',
    'createAgendaService',
    ['snapshot', 'createPersonalEvent', 'dismiss'],
    'AgendaServiceOptions.validateAccount; source ownership and provider authorization',
    ['External calendar write operations are not provided.']
  ),
  domain(
    'meeting',
    '会议',
    'packages/plugins/src/builtin/meeting/service.ts',
    'createMeetingService',
    ['get', 'update'],
    'authorizeMeeting checks session membership, role and personal data owner',
    [
      'Capture, transcription and model summarization require separately prepared host/model capabilities.'
    ]
  ),
  domain(
    'sessions',
    '会话与消息',
    'packages/plugins/src/builtin/sessions/service/src/service.ts',
    'SessionService',
    ['createDraft', 'submit'],
    'Session ledger admission and authenticated subject; shared session authority',
    ['This source does not create an execution binding or certify model availability.']
  ),
  domain(
    'todos',
    '待办',
    'apps/api/src/personal-todos.ts',
    'PersonalTodos',
    ['list', 'create', 'update'],
    'registerPersonalTodoRoutes resolves the authenticated personal subject',
    ['External tasks and retired WorkItem tracking are not provided.']
  ),
  domain(
    'documents',
    '文档',
    'packages/plugins/src/builtin/office/service/src/service.ts',
    'OfficeService',
    ['create', 'open', 'inspect', 'render', 'export'],
    'DocumentActor resource authorization and Office task permission boundary',
    ['Format support remains operation-specific; this does not provide Feishu documents or wiki.']
  ),
  domain(
    'files',
    '文件',
    'packages/plugins/src/builtin/files/operations.ts',
    'runFileOperationWithStore',
    ['create-folder', 'create-file', 'copy', 'move', 'rename', 'delete'],
    'FileOperationStore supplied by the authenticated host resource boundary',
    ['External drive sources are not provided.']
  ),
  domain(
    'data',
    '数据',
    'packages/plugins/src/builtin/data/store.ts',
    'UnifiedDataStore',
    ['list'],
    'DataInvocation subject/session and DataAuthority plus DataResourceOwner current authorization',
    [
      'Domain references do not bypass service authorization or provide external spreadsheet sources.'
    ]
  ),
  domain(
    'whiteboard',
    '白板',
    'packages/plugins/src/builtin/whiteboard/service.ts',
    'WhiteboardService',
    ['list', 'create', 'read'],
    'BoardActor owner and explicit per-session content scopes',
    ['No external whiteboard source; non-desktop host preparation has not been established.'],
    ['desktop']
  ),
  domain(
    'projects',
    '项目与代码',
    'packages/plugins/src/builtin/sessions/service/src/projects-pg.ts',
    'PgProjects',
    ['list', 'create'],
    'Project ownership and session membership; file/Git actions have separate authorization',
    ['Git write/push and external repository access are not conferred by this description.']
  ),
  {
    ...domain(
      'directory',
      '成员与通讯录',
      'packages/plugins/src/builtin/directory/service.ts',
      'DirectoryService',
      ['searchPeople', 'searchTeams'],
      'CapabilityPermissionPort authorized enterprise contexts',
      [
        'Enterprise membership required for enterprise directory data; personal directory aggregation remains pending.'
      ],
      ['web']
    ),
    permissions: ['organization.people.search', 'organization.teams.search']
  },
  domain(
    'notifications',
    '通知',
    'packages/notifications/src/service.ts',
    'NotificationService',
    ['list', 'markRead'],
    'NotificationService authenticated tenant/user ownership; destination delivery uses its own authority',
    ['Push subscription, credentials and destination availability are independent prerequisites.']
  ),
  {
    key: 'feishu',
    name: '飞书',
    kind: 'external-app',
    hosts: ['desktop', 'web'],
    permissions: [],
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
    implementations: [
      {
        path: 'packages/plugins/src/builtin/connectors/feishu/calendar-protocol.ts',
        symbol: 'invokeFeishuCalendar',
        operations: ['list-calendars', 'read-events'],
        authorization:
          'Existing provider credential and calendar scopes; unified agenda permission integration pending'
      },
      {
        path: 'apps/api/src/channels-feishu.ts',
        symbol: 'createFeishuChannelAdapter',
        operations: ['sendFeishuMessage', 'updateFeishuCard', 'decodeFeishuEvent'],
        authorization:
          'Channel destination/credential authority; inbound event verification; nativeActions=false'
      },
      {
        path: 'apps/api/src/org-sync-source.ts',
        symbol: 'orgSnapshotLoader',
        operations: ['orgSnapshotLoader'],
        authorization:
          'Enterprise credentials and organization sync authority; email/name prerequisites'
      }
    ],
    gaps: [
      'No docs/wiki, files/drive, spreadsheets/base, tasks, meeting-content/minutes, whiteboard or native approval implementation is provided.',
      'No arbitrary history-message read or native card-button execution is claimed.',
      'Organization sync is enterprise-scoped, not a default personal contacts sync.',
      'Feishu login is identity only and grants no business permissions.',
      'System-app permission integration, per-install encrypted containers and actual host preparation remain pending.'
    ]
  }
];

const projectDescription = definitions.find((definition) => definition.key === 'projects')!;
projectDescription.implementations.push({
  path: 'packages/plugins/src/builtin/sessions/service/src/projects-sqlite.ts',
  symbol: 'SqliteProjects',
  operations: ['list', 'create'],
  authorization: 'Local trusted owner and project/session membership'
});

function compile(description: NativeDescription): AppStoreSourceInput {
  const item = {
    kind: description.kind,
    name: description.name,
    summary: '',
    publisherName: 'KeeCo',
    visibility: 'owner' as const
  };
  const manifest = appStoreManifestSchema.parse({
    schemaVersion: 1,
    hosts: description.hosts,
    capabilities: description.capabilities,
    permissions: description.permissions
  });
  const content: NativeDescriptionArtifact = {
    format: 'keeco-native-description',
    schemaVersion: 1,
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: description.key,
    ...release,
    contentKind: 'data-only',
    implementationCodeHashed: false,
    signature: false,
    runtimeHealth: false,
    permissionIntegration: 'pending',
    hostPreparation: 'pending',
    item,
    manifest,
    implementations: description.implementations,
    gaps: description.gaps
  };
  const artifact = JSON.stringify(content);
  return {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: description.key,
    ...release,
    item,
    version: { label: release.revision, artifactDigest: descriptionDigest(artifact), manifest },
    artifact
  };
}
// Return fresh parsed copies: a caller cannot mutate the trusted producer closure.
const compiled = definitions.map(compile).map((value) => JSON.stringify(value));
export function nativeAppStoreDescriptions(): AppStoreSourceInput[] {
  return [
    JSON.stringify(agendaWriteScope),
    ...compiled
      .slice(1, -1)
      .map((value) =>
        JSON.parse(value).sourceKey === 'whiteboard'
          ? JSON.stringify(whiteboardCurrent)
          : JSON.parse(value).sourceKey === 'meeting'
            ? JSON.stringify(meetingCurrent)
            : JSON.parse(value).sourceKey === 'documents'
              ? JSON.stringify(documentsPresentation)
              : JSON.parse(value).sourceKey === 'files'
                ? JSON.stringify(filesNativeAttachments)
                : JSON.parse(value).sourceKey === 'sessions'
                  ? JSON.stringify(sessionsCurrent)
                  : JSON.parse(value).sourceKey === 'notifications'
                    ? JSON.stringify(notificationsCurrent)
                    : JSON.parse(value).sourceKey === 'todos'
                      ? JSON.stringify(todosLocalHosts)
                      : JSON.parse(value).sourceKey === 'projects'
                        ? JSON.stringify(projectsCurrent)
                        : JSON.parse(value).sourceKey === 'directory'
                          ? JSON.stringify(directoryCurrent)
                          : JSON.parse(value).sourceKey === 'data'
                            ? JSON.stringify(dataCurrent)
                            : value
      ),
    // OS sources have independent identities; retained built-in releases are never reclassified.
    ...osAppStoreDescriptions().map((value) => JSON.stringify(value)),
    JSON.stringify(feishuWriteSource),
    JSON.stringify(httpAppDescription())
  ].map((value) => JSON.parse(value) as AppStoreSourceInput);
}

/** Shipped host ABI, not executable verification or a runtime-readiness assertion. */
const AGENDA_WRITE_REVISION = '2026.11.03.1';
export const AGENDA_NATIVE_REVISION = '2026.11.03.2';
export const AGENDA_COMPATIBLE_REVISIONS = [
  '2026.11.01.1',
  '2026.11.01.2',
  '2026.11.01.3',
  AGENDA_WRITE_REVISION,
  AGENDA_NATIVE_REVISION
] as const;
export const AGENDA_HOST_ABI = {
  entryId: 'keeco-meeting-agenda',
  name: '@keeco/plugins/builtin/meeting-agenda',
  version: '0.1.0',
  abi: 'keeco-agenda-local-v1',
  operations: ['snapshot', 'createPersonalEvent', 'dismiss', 'project'],
  foundations: ['personal-local-sessions']
} as const;
const agendaPrevious = JSON.parse(compiled[0]!) as AppStoreSourceInput;
const agendaManifest = appStoreManifestSchema.parse({
  ...agendaPrevious.version.manifest,
  hosts: ['desktop'],
  permissions: ['agenda.events.read', 'agenda.events.create']
});
const agendaArtifact = JSON.stringify({
  ...JSON.parse(agendaPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: agendaPrevious.revision,
  manifest: agendaManifest,
  hostABI: AGENDA_HOST_ABI
});
const agendaCurrent: AppStoreSourceInput = {
  ...agendaPrevious,
  revision: '2026.11.01.1',
  predecessor: agendaPrevious.revision,
  artifact: agendaArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(agendaArtifact),
    manifest: agendaManifest
  }
};
export function nativeAppStoreDescriptionHistory(): AppStoreSourceInput[] {
  return [
    JSON.stringify(legacyDeviceApplicationDescription()),
    JSON.stringify(deviceApplicationDescription()),
    ...compiled,
    JSON.stringify(agendaCurrent),
    JSON.stringify(todosCurrent),
    JSON.stringify(todosLocalHosts),
    JSON.stringify(notificationsCurrent),
    JSON.stringify(filesCurrent),
    JSON.stringify(filesNativeAttachments),
    JSON.stringify(documentsCurrent),
    JSON.stringify(documentsPresentation),
    JSON.stringify(meetingCurrent),
    retainedNativeSessionsDescriptions[0]!,
    JSON.stringify(sessionsCurrent),
    JSON.stringify(whiteboardCurrent),
    JSON.stringify(projectsPermissionV1),
    JSON.stringify(directoryPermissionV1),
    JSON.stringify(projectsCurrent),
    JSON.stringify(directoryCurrent),
    JSON.stringify(dataCurrent),
    ...retainedNativePresentationDescriptions,
    JSON.stringify(agendaPresentation),
    JSON.stringify(agendaExternalWrites),
    JSON.stringify(agendaWriteScope),
    ...osAppStoreDescriptionHistory().map((value) => JSON.stringify(value)),
    JSON.stringify(feishuPresentation),
    JSON.stringify(feishuCredentialSource),
    JSON.stringify(feishuCalendarSource),
    JSON.stringify(feishuInstallSource),
    JSON.stringify(feishuUnifiedSource),
    JSON.stringify(feishuBindingSource),
    JSON.stringify(feishuWriteSource),
    JSON.stringify(httpAppDescription())
  ].map((value) => JSON.parse(value) as AppStoreSourceInput);
}

function withPresentation(
  previous: AppStoreSourceInput,
  presentation: NonNullable<AppStoreManifest['presentation']>,
  revision = '2026.11.01.3'
): AppStoreSourceInput {
  const manifest = appStoreManifestSchema.parse({ ...previous.version.manifest, presentation });
  const artifact = JSON.stringify({
    ...JSON.parse(previous.artifact),
    revision,
    predecessor: previous.revision,
    manifest
  });
  return {
    ...previous,
    revision,
    predecessor: previous.revision,
    artifact,
    version: { label: revision, artifactDigest: descriptionDigest(artifact), manifest }
  };
}
const retainedPresentations = retainedNativePresentationDescriptions.map(
  (value) => JSON.parse(value) as AppStoreSourceInput
);
const agendaPresentation = withPresentation(
  retainedPresentations.find((entry) => entry.sourceKey === 'agenda')!,
  {
    summary: '查看本机日程，记录带时间和时区的个人安排。',
    body: '在日程工作区查看安排，按标题、开始时间、结束时间和时区创建个人日程。新建的安排保存在本机，重新打开后仍可查看。\n\n读取和创建分别受权限声明中的“读取日程”和“创建日程”控制。关闭读取权限会阻止读取已有安排；关闭创建权限会阻止新增，已有内容不会因此删除。\n\n当前版本仅支持桌面端。暂时无法打开时，可在此重试或刷新状态。外部日历的授权和写入不包含在本版本的本机日程能力内。',
    capabilityNotes: [
      {
        capabilityKey: 'agenda',
        text: '日程保存在本机。读取、创建分别需要对应权限。关闭访问不删除原有安排。'
      }
    ],
    media: [
      {
        url: '/app-store/agenda/2026.11.01.3/create-event.png',
        alt: '新建日程：标题、开始和结束时间、时区',
        host: 'desktop'
      }
    ],
    releaseNotes:
      '完善本机日程介绍与权限范围，沿用现有日程功能和页面预览。已有日程与权限设置保持不变。'
  }
);
const agendaWriteManifest = appStoreManifestSchema.parse({
  ...agendaPresentation.version.manifest,
  permissions: [
    ...agendaPresentation.version.manifest.permissions,
    'agenda.events.update',
    'agenda.events.delete'
  ],
  capabilities: agendaPresentation.version.manifest.capabilities.map((entry) =>
    entry.key === 'agenda' ? { ...entry, operations: [...entry.operations, 'mutateEvent'] } : entry
  ),
  presentation: {
    ...agendaPresentation.version.manifest.presentation,
    body: '查看本机日程及已授权的外部日历。新建日程默认保存在本机。\n\n智能体可按独立的修改或删除权限，操作已读取的飞书日程并写回原日历；需要有效飞书授权及所选日历范围。修改可能影响参与者，结果未确认时须先核对原日程。',
    capabilityNotes: [
      {
        capabilityKey: 'agenda',
        text: '读取、新建、修改和删除权限分别生效。外部修改与删除写回原日历；本机新建不会发送邀请。'
      }
    ],
    releaseNotes: '接通已授权飞书日程的原生修改与删除，保留原任务回执及结果未确认状态。'
  }
});
const agendaWriteArtifact = JSON.stringify({
  ...JSON.parse(agendaPresentation.artifact),
  revision: AGENDA_WRITE_REVISION,
  predecessor: agendaPresentation.revision,
  manifest: agendaWriteManifest
});
const agendaExternalWrites: AppStoreSourceInput = {
  ...agendaPresentation,
  revision: AGENDA_WRITE_REVISION,
  predecessor: agendaPresentation.revision,
  artifact: agendaWriteArtifact,
  version: {
    label: AGENDA_WRITE_REVISION,
    artifactDigest: descriptionDigest(agendaWriteArtifact),
    manifest: agendaWriteManifest
  }
};
// The first write revision may already be retained by a running workspace host.
// Correct implementation metadata through a successor, preserving its exact bytes.
const agendaWriteScopeArtifact = JSON.stringify({
  ...JSON.parse(agendaWriteArtifact),
  revision: AGENDA_NATIVE_REVISION,
  predecessor: AGENDA_WRITE_REVISION,
  hostABI: { ...AGENDA_HOST_ABI, operations: [...AGENDA_HOST_ABI.operations, 'mutateEvent'] },
  implementations: [
    ...JSON.parse(agendaPresentation.artifact).implementations,
    {
      path: 'apps/api/src/local-feishu-agenda.ts',
      symbol: 'localFeishuAgenda',
      operations: ['update-event', 'delete-event'],
      authorization:
        'Original native Run dispatch, immutable installed source, domain permissions, user credential and resource fences'
    }
  ],
  gaps: [
    'External writes require the native agent dispatch; human HTTP writes and external event creation are not mounted.',
    'Web and mobile external calendar hosts are not mounted.'
  ]
});
const agendaWriteScope: AppStoreSourceInput = {
  ...agendaExternalWrites,
  revision: AGENDA_NATIVE_REVISION,
  predecessor: AGENDA_WRITE_REVISION,
  artifact: agendaWriteScopeArtifact,
  version: {
    label: AGENDA_NATIVE_REVISION,
    artifactDigest: descriptionDigest(agendaWriteScopeArtifact),
    manifest: agendaWriteManifest
  }
};
const feishuPresentation = withPresentation(
  retainedPresentations.find((entry) => entry.sourceKey === 'feishu')!,
  {
    summary: '飞书日历、消息和组织信息的来源与送达能力。',
    body: '飞书日历作为日程的外部来源，读取日历列表和日程。消息与卡片用于会话消息和通知送达；经验证的飞书消息事件可作为消息入口。组织读取用于企业成员与通讯录。各领域使用各自的外部凭据、范围和资源授权。\n\n本版本尚不支持在应用商店完成安装和授权，也不能从此处打开使用。下列内容描述已有接入范围，不表示当前所有者已经获得这些能力。\n\n使用飞书登录仅用于确认身份，不授予日历、消息、组织或其他业务权限。组织同步受企业范围限制，不是默认的个人通讯录同步。\n\n本版本不提供飞书文档、知识库、云盘、表格、多维表格、任务、会议内容、妙记、白板或原生审批；也不提供任意历史消息读取或卡片按钮执行。',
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
    ],
    releaseNotes: '明确本版本的使用前提与业务权限范围，未增加可调用领域。'
  }
);

/** Explicit metadata reference support only; no host preparation/readiness claim. */
const FEISHU_CREDENTIAL_REVISION = '2026.11.02.1';
const feishuCredentialManifest = appStoreManifestSchema.parse({
  ...feishuPresentation.version.manifest,
  configuration: [{ key: 'credential', kind: 'secret-reference', required: true }]
});
const feishuCredentialArtifact = JSON.stringify({
  ...JSON.parse(feishuPresentation.artifact),
  revision: FEISHU_CREDENTIAL_REVISION,
  predecessor: feishuPresentation.revision,
  manifest: feishuCredentialManifest
});
const feishuCredentialSource: AppStoreSourceInput = {
  ...feishuPresentation,
  revision: FEISHU_CREDENTIAL_REVISION,
  predecessor: feishuPresentation.revision,
  artifact: feishuCredentialArtifact,
  version: {
    label: FEISHU_CREDENTIAL_REVISION,
    artifactDigest: descriptionDigest(feishuCredentialArtifact),
    manifest: feishuCredentialManifest
  }
};
/** Explicit selection is metadata only; preparation and domain authorization remain required. */
const FEISHU_CALENDAR_REVISION = '2026.11.02.2';
const feishuCalendarManifest = appStoreManifestSchema.parse({
  ...feishuCredentialManifest,
  configuration: [
    ...feishuCredentialManifest.configuration!,
    { key: 'calendarIds', kind: 'string-list', required: false }
  ]
});
const feishuCalendarArtifact = JSON.stringify({
  ...JSON.parse(feishuCredentialArtifact),
  revision: FEISHU_CALENDAR_REVISION,
  predecessor: feishuCredentialSource.revision,
  manifest: feishuCalendarManifest
});
const feishuCalendarSource: AppStoreSourceInput = {
  ...feishuCredentialSource,
  revision: FEISHU_CALENDAR_REVISION,
  predecessor: feishuCredentialSource.revision,
  artifact: feishuCalendarArtifact,
  version: {
    label: FEISHU_CALENDAR_REVISION,
    artifactDigest: descriptionDigest(feishuCalendarArtifact),
    manifest: feishuCalendarManifest
  }
};
const FEISHU_INSTALL_REVISION = '2026.11.02.3';
const feishuInstallManifest = appStoreManifestSchema.parse({
  ...feishuCalendarManifest,
  hosts: ['desktop'],
  presentation: {
    ...feishuCalendarManifest.presentation,
    body: '在桌面端安装时选择已授权的飞书身份，保存凭据引用及日历选择。每份安装使用独立加密的数据容器；停用保留数据，卸载删除该安装的缓存，不删除飞书原始内容。\n\n安装不授予日程、消息、通知或通讯录权限，也不会自动读取、发送或同步飞书数据。各领域仍须校验权限、实际平台授权及资源范围；现有日历、消息与卡片、通知、消息入口和企业组织接入不会因安装而自动启用。\n\n使用飞书登录仅用于确认身份，不授予业务权限。当前不从此详情直接打开飞书，也不提供完整飞书文档、知识库、云盘、表格、多维表格、任务、会议内容、妙记、白板或原生审批的使用入口。',
    releaseNotes:
      '接通桌面安装、授权引用绑定、独立加密容器、重启恢复、停用和卸载。安装不授予业务权限，不自动同步外部数据。'
  }
});
const feishuInstallArtifact = JSON.stringify({
  ...JSON.parse(feishuCalendarArtifact),
  revision: FEISHU_INSTALL_REVISION,
  predecessor: FEISHU_CALENDAR_REVISION,
  manifest: feishuInstallManifest,
  hostPreparation: 'desktop-installation-v1',
  gaps: [
    'Installation prepares the current desktop provider and encrypted per-install data container; it grants no domain or provider permissions.',
    'Domain integrations and external resource operations remain independently authorized; installation does not enable automatic synchronization or delivery.',
    'Web and mobile installation hosts and a direct application open action are not provided.'
  ]
});
const feishuInstallSource: AppStoreSourceInput = {
  ...feishuCalendarSource,
  revision: FEISHU_INSTALL_REVISION,
  predecessor: FEISHU_CALENDAR_REVISION,
  artifact: feishuInstallArtifact,
  version: {
    label: FEISHU_INSTALL_REVISION,
    artifactDigest: descriptionDigest(feishuInstallArtifact),
    manifest: feishuInstallManifest
  }
};
const FEISHU_FIRST_INSTALL_REVISION = '2026.11.03.1';
const feishuUnifiedManifest = appStoreManifestSchema.parse({
  ...feishuInstallManifest,
  configuration: feishuInstallManifest.configuration!.map((field) =>
    field.key === 'calendarIds' ? { ...field, configureAt: 'usage' as const } : field
  ),
  presentation: {
    ...feishuInstallManifest.presentation,
    body: '绑定飞书账号后，在相应功能中选择日历等资源。应用与用户授权、资源范围分别生效；使用飞书登录不授予业务权限。\n\n每份安装使用独立加密缓存。停用保留缓存；卸载删除本次安装的缓存，保留飞书原始内容。',
    releaseNotes:
      '首次安装绑定授权身份，日历选择移到安装后的资源设置。已有安装保留原身份和日历范围。'
  }
});
const feishuUnifiedArtifact = JSON.stringify({
  ...JSON.parse(feishuInstallArtifact),
  revision: FEISHU_FIRST_INSTALL_REVISION,
  predecessor: FEISHU_INSTALL_REVISION,
  manifest: feishuUnifiedManifest
});
const feishuUnifiedSource: AppStoreSourceInput = {
  ...feishuInstallSource,
  revision: FEISHU_FIRST_INSTALL_REVISION,
  predecessor: FEISHU_INSTALL_REVISION,
  artifact: feishuUnifiedArtifact,
  version: {
    label: FEISHU_FIRST_INSTALL_REVISION,
    artifactDigest: descriptionDigest(feishuUnifiedArtifact),
    manifest: feishuUnifiedManifest
  }
};
const FEISHU_BINDING_REVISION = '2026.11.03.2';
const feishuBindingManifest = appStoreManifestSchema.parse({
  ...feishuUnifiedManifest,
  configuration: [
    ...feishuUnifiedManifest.configuration!,
    {
      key: 'applicationCredential',
      kind: 'secret-reference',
      required: false,
      configureAt: 'usage'
    }
  ],
  presentation: {
    ...feishuUnifiedManifest.presentation,
    releaseNotes:
      '同一安装可分别保存用户与应用身份授权，核对同一飞书应用和企业；日历读取接入内置日程。新增授权不扩大原有资源范围。'
  }
});
const feishuBindingArtifact = JSON.stringify({
  ...JSON.parse(feishuUnifiedArtifact),
  revision: FEISHU_BINDING_REVISION,
  predecessor: FEISHU_FIRST_INSTALL_REVISION,
  manifest: feishuBindingManifest
});
const feishuBindingSource: AppStoreSourceInput = {
  ...feishuUnifiedSource,
  revision: FEISHU_BINDING_REVISION,
  predecessor: FEISHU_FIRST_INSTALL_REVISION,
  artifact: feishuBindingArtifact,
  version: {
    label: FEISHU_BINDING_REVISION,
    artifactDigest: descriptionDigest(feishuBindingArtifact),
    manifest: feishuBindingManifest
  }
};
export const FEISHU_APP_REVISION = '2026.11.03.3';
const feishuWriteManifest = appStoreManifestSchema.parse({
  ...feishuBindingManifest,
  capabilities: feishuBindingManifest.capabilities.map((entry) =>
    entry.key === 'calendar'
      ? {
          ...entry,
          name: '日历',
          operations: [...entry.operations, 'update-event', 'delete-event']
        }
      : entry
  ),
  presentation: {
    ...feishuBindingManifest.presentation,
    capabilityNotes: feishuBindingManifest.presentation?.capabilityNotes?.map((entry) =>
      entry.capabilityKey === 'calendar'
        ? {
            ...entry,
            text: '作为日程来源读取日历和事件；经独立修改或删除授权可写回已读取的日程。需要用户身份、对应平台权限和所选日历范围。'
          }
        : entry
    ),
    releaseNotes:
      '支持原生智能体按独立日程权限修改或删除已选飞书日历中的已读取事件。超时或未确认结果不自动重试；安装不授予写入权限。'
  }
});
const feishuWriteArtifact = JSON.stringify({
  ...JSON.parse(feishuBindingArtifact),
  revision: FEISHU_APP_REVISION,
  predecessor: FEISHU_BINDING_REVISION,
  manifest: feishuWriteManifest
});
const feishuWriteSource: AppStoreSourceInput = {
  ...feishuBindingSource,
  revision: FEISHU_APP_REVISION,
  predecessor: FEISHU_BINDING_REVISION,
  artifact: feishuWriteArtifact,
  version: {
    label: FEISHU_APP_REVISION,
    artifactDigest: descriptionDigest(feishuWriteArtifact),
    manifest: feishuWriteManifest
  }
};
export function feishuAppDescription(): AppStoreSourceInput {
  return structuredClone(feishuWriteSource);
}
/** Installed historical revisions remain admitted; updates never rewrite a pinned source. */
export function feishuInstalledDescriptions(): AppStoreSourceInput[] {
  return structuredClone([
    feishuInstallSource,
    feishuUnifiedSource,
    feishuBindingSource,
    feishuWriteSource
  ]);
}

// Complete version authored before publication. Prior source descriptions remain byte-exact.
const todosPrevious = JSON.parse(
  compiled.find((value) => JSON.parse(value).sourceKey === 'todos')!
) as AppStoreSourceInput;
const todosManifest = appStoreManifestSchema.parse({
  ...todosPrevious.version.manifest,
  hosts: ['desktop'],
  permissions: ['todos.read', 'todos.create', 'todos.update'],
  presentation: {
    summary: '记录个人待办，修改标题并跟踪完成状态。',
    body: '待办保存在本机。可以新建待办、修改标题、标记完成或恢复为未完成；重新打开后保留已有内容。\n\n读取、新建与更新分别受权限声明控制。更新权限包含修改标题和完成状态；关闭权限会阻止对应操作，不删除已有内容。会话中的待答复与审批继续归属原会话。\n\n当前版本支持桌面端个人待办，不提供删除和外部任务同步。原生智能体每次调用仍需声明权限并通过任务授权。',
    capabilityNotes: [
      {
        capabilityKey: 'todos',
        text: '读取本机个人待办；新建待办；更新标题与完成状态。三项权限独立生效，不包含删除、外部任务或会话审批。'
      }
    ],
    releaseNotes:
      '支持从应用商店直接打开现有待办视图，新增应用级读取、新建与更新权限，保留已有待办与重试记录。原生智能体沿用真实任务声明和调用授权。'
  }
});
const todosArtifact = JSON.stringify({
  ...JSON.parse(todosPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: todosPrevious.revision,
  manifest: todosManifest,
  implementations: [
    {
      path: 'packages/plugins/src/builtin/personal-todos/service.ts',
      symbol: 'PersonalTodos',
      operations: ['list', 'create', 'update'],
      authorization:
        'Trusted local owner, application policy, native declaration and dispatch evidence, installation and policy commit guards'
    }
  ],
  gaps: [
    'No delete, external tasks, or Web host preparation. Unsupported execution principals are refused.'
  ],
  hostABI: {
    entryId: 'keeco-personal-todos',
    name: '@keeco/plugins/builtin/personal-todos',
    version: '0.1.0',
    abi: 'keeco-todos-local-v1',
    operations: ['list', 'create', 'update'],
    foundations: []
  }
});
const todosCurrent: AppStoreSourceInput = {
  ...todosPrevious,
  revision: '2026.11.01.1',
  predecessor: todosPrevious.revision,
  artifact: todosArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(todosArtifact),
    manifest: todosManifest
  }
};

// Forward-only host-profile adaptation; the shipped .1 description above stays byte-exact.
const todosLocalHostsManifest = appStoreManifestSchema.parse({
  ...todosManifest,
  hosts: ['desktop', 'mobile'],
  presentation: {
    ...todosManifest.presentation!,
    body: '待办保存在本机。可以新建待办、修改标题、标记完成或恢复为未完成；重新打开后保留已有内容。\n\n读取、新建与更新分别受权限声明控制。更新权限包含修改标题和完成状态；关闭权限会阻止对应操作，不删除已有内容。会话中的待答复与审批继续归属原会话。\n\n需要本机待办宿主可用，不提供删除和外部任务同步。原生智能体每次调用仍需声明权限并通过任务授权。',
    releaseNotes:
      '完善本机待办的准备与恢复，保留已有内容、重试记录和权限设置。读取、新建与更新继续受权限声明控制。'
  }
});
const todosLocalHostsArtifact = JSON.stringify({
  ...JSON.parse(todosCurrent.artifact),
  revision: '2026.11.01.2',
  predecessor: todosCurrent.revision,
  manifest: todosLocalHostsManifest,
  gaps: [
    'No delete, external tasks, or Web host preparation. Mobile platform bridge integration is not provided by this Node host-profile adapter. Unsupported execution principals are refused.'
  ]
});
const todosLocalHosts: AppStoreSourceInput = {
  ...todosCurrent,
  revision: '2026.11.01.2',
  predecessor: todosCurrent.revision,
  artifact: todosLocalHostsArtifact,
  version: {
    label: '2026.11.01.2',
    artifactDigest: descriptionDigest(todosLocalHostsArtifact),
    manifest: todosLocalHostsManifest
  }
};

// Finalized before first consumption; prior notification and other domain releases are immutable.
const notificationsPrevious = JSON.parse(
  compiled.find((value) => JSON.parse(value).sourceKey === 'notifications')!
) as AppStoreSourceInput;
const notificationsManifest = appStoreManifestSchema.parse({
  ...notificationsPrevious.version.manifest,
  hosts: ['desktop', 'mobile'],
  permissions: ['notifications.read', 'notifications.markRead'],
  presentation: {
    summary: '查看通知并标记已读。',
    body: '通知保存在本机，包含需要留意的事项和已有工作的结果。可以查看最近通知、标记已读；有关联事项时可打开原资源，原资源仍独立校验访问权限。\n\n读取权限用于查看通知内容，标记已读权限仅修改已读状态并返回状态回执。关闭读取或标记权限不删除已有通知，也不停止安全事件与审批记录的留存。重新打开后保留已读状态。\n\n本版本需要本机通知宿主可用，不提供通知内容编辑、删除或任意发送。桌面系统通知、浏览器推送与外部应用送达另需各自的设备、订阅、目的地和授权。',
    capabilityNotes: [
      {
        capabilityKey: 'notifications',
        text: '读取当前本机所有者的最近通知；标记指定通知已读。两项权限分别控制，不授予关联资源访问、推送订阅或外部发送权限。'
      }
    ],
    releaseNotes:
      '支持从应用商店直接打开通知，新增应用级读取与标记已读权限。保留已有通知与已读状态；原生智能体沿用实际任务声明、调用授权和提交校验。'
  }
});
const notificationsArtifact = JSON.stringify({
  ...JSON.parse(notificationsPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: notificationsPrevious.revision,
  manifest: notificationsManifest,
  implementations: [
    {
      path: 'packages/notifications/src/service.ts',
      symbol: 'NotificationService',
      operations: ['list', 'markRead'],
      authorization:
        'Trusted local owner mapping, application policy, native declaration and dispatch evidence, installation and policy commit guards. Internal producers retain their independent event authority.'
    }
  ],
  gaps: [
    'No Web application preparation or policy integration. Node mobile host-profile adaptation is not native mobile bridge verification. No arbitrary notification creation, external delivery, subscription authorization, editing or deletion.'
  ],
  hostABI: {
    entryId: 'keeco-notifications',
    name: '@keeco/plugins/builtin/notifications',
    version: '0.1.0',
    abi: 'keeco-notifications-local-v1',
    operations: ['list', 'markRead'],
    foundations: []
  }
});
const notificationsCurrent: AppStoreSourceInput = {
  ...notificationsPrevious,
  revision: '2026.11.01.1',
  predecessor: notificationsPrevious.revision,
  artifact: notificationsArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(notificationsArtifact),
    manifest: notificationsManifest
  }
};

// Forward-only personal library and attachment consumer release. Prior descriptions remain byte-identical.
const filesPrevious = JSON.parse(
  compiled.find((value) => JSON.parse(value).sourceKey === 'files')!
) as AppStoreSourceInput;
const filesManifest = appStoreManifestSchema.parse({
  ...filesPrevious.version.manifest,
  hosts: ['desktop', 'mobile'],
  permissions: ['files.list', 'files.read', 'files.manage', 'files.import'],
  capabilities: [
    {
      key: 'files',
      name: '个人文件与会话附件',
      systemApp: 'files',
      role: 'native',
      operations: [
        'list',
        'get',
        'create-folder',
        'create-file',
        'copy',
        'move',
        'rename',
        'delete',
        'import',
        'attachment-read'
      ]
    }
  ],
  presentation: {
    summary: '浏览个人文件、预览内容并整理目录。',
    body: '个人文件库包含当前本机所有者的文档与会话附件，沿用原目录、文档版本和文件位置。可浏览目录、查看文件信息和文本预览；桌面可新建文本或 Markdown 文件、建立目录、复制、移动、重命名或移出文件库。移出文件库不会删除原文档与附件正文。\n\n浏览目录与读取内容分别使用浏览和读取权限；复制同时需要读取与管理权限。会话附件导入将选择的内容保存到本机，使用独立的导入权限。关闭权限或暂停应用不删除已有资料。\n\n手机文件浏览仅提供浏览和预览，不提供目录管理或内容编辑；会话输入仍可在导入权限允许时添加附件。实际移动端入口取决于设备宿主是否具备对应能力。\n\nOffice 文档的内容编辑与结构化预览使用原文档权限；项目文件与 Git 属于项目与代码。此文件应用不授予任意磁盘、外部网盘或远端项目访问权。',
    capabilityNotes: [
      {
        capabilityKey: 'files',
        text: '范围为当前本机所有者的个人文件目录及会话附件。附件详情、文本与下载使用读取权限；目录操作使用管理权限，复制还需读取权限。文档、项目与外部来源保留各自的资源授权。'
      }
    ],
    releaseNotes:
      '支持从应用商店直接打开个人文件库，在权限声明中管理浏览、读取、管理和导入。保留原文件标识、目录位置与软删除状态；原生文件调用核验真实任务声明与提交权限。'
  }
});
const filesArtifact = JSON.stringify({
  ...JSON.parse(filesPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: filesPrevious.revision,
  manifest: filesManifest,
  implementations: [
    {
      path: 'packages/plugins/src/builtin/files/service.ts',
      symbol: 'PersonalFilesService',
      operations: ['list', 'get', 'createFolder', 'place', 'operate', 'command', 'lookupReceipt'],
      authorization:
        'Original SQLite FileCatalog and Document ownership; trusted invocation, native declaration/dispatch, application and installation commit guards.'
    },
    {
      path: 'apps/api/src/local-agent-attachments.ts',
      symbol: 'mountLocalAgentAttachments',
      operations: ['import', 'detail', 'text', 'parse-retry', 'download'],
      authorization:
        'Original artifact owner and immutable publication. Consumer imports retire on interrupted publication; internal producers retain their independent authority.'
    }
  ],
  gaps: [
    'Web application preparation/policy integration remains pending; original PostgreSQL file domain is retained. Node mobile host profile is not verification of iOS/Android bridge support. Office content, project files and external sources retain separate domain authorities.'
  ],
  hostABI: {
    entryId: 'keeco-personal-files',
    name: '@keeco/plugins/builtin/files',
    version: '0.1.0',
    abi: 'keeco-files-local-v1',
    operations: ['list', 'get', 'createFolder', 'place', 'operate', 'command', 'lookupReceipt'],
    foundations: []
  }
});
const filesCurrent: AppStoreSourceInput = {
  ...filesPrevious,
  revision: '2026.11.01.1',
  predecessor: filesPrevious.revision,
  artifact: filesArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(filesArtifact),
    manifest: filesManifest
  }
};

// Forward-only native attachment consumers; files .1 remains an unchanged fixed target.
const filesNativeAttachmentsManifest = appStoreManifestSchema.parse({
  ...filesCurrent.version.manifest,
  capabilities: filesCurrent.version.manifest.capabilities.map((capability) => ({
    ...capability,
    operations: [...capability.operations, 'session.attachment.read']
  })),
  presentation: {
    ...filesCurrent.version.manifest.presentation,
    capabilityNotes: [
      {
        capabilityKey: 'files',
        text: '个人文件与会话附件共用读取权限。考拉读取附件仍须声明真实工具调用；会话输入进入模型前再次核验原输入和读取权限。管理、复制、导入保留各自权限范围。'
      }
    ],
    releaseNotes:
      '考拉的会话附件读取接入同一项读取权限。文件详情、下载、会话输入及媒体读取保留原归属和版本校验。已有固定版本可明确更新；停止或关闭权限不会因更新而恢复。'
  }
});
const filesNativeAttachmentsArtifact = JSON.stringify({
  ...JSON.parse(filesCurrent.artifact),
  revision: '2026.11.01.2',
  predecessor: filesCurrent.revision,
  manifest: filesNativeAttachmentsManifest,
  nativePermissionMappings: [{ capability: 'session.attachment.read', permission: 'files.read' }],
  implementations: [
    ...JSON.parse(filesCurrent.artifact).implementations,
    {
      path: 'apps/api/src/local-file-artifacts.ts',
      symbol: 'localFileArtifacts',
      operations: ['put', 'get', 'list', 'remove', 'openReader'],
      authorization:
        'Original owner plus document-host namespace or durable managed-import provenance; current files permission and publication guards.'
    },
    {
      path: 'packages/plugins/src/builtin/sessions/tools.ts',
      symbol: 'sessionRuntimeTools',
      operations: ['session.attachment.read'],
      authorization:
        'Real sealed Run/native dispatch and declaration; files.read application policy; original immutable artifact ownership.'
    },
    {
      path: 'packages/execution-plane/src/session-run-port.ts',
      symbol: 'createAgentRunSessionExecutionPort',
      operations: ['prepare-attachment-input'],
      authorization:
        'Original authenticated Session input/version and visibility before and after preparation; files.read policy.'
    },
    {
      path: 'apps/api/src/local-entry.ts',
      symbol: 'startPersonalLocal',
      operations: [
        'model-input-read',
        'session-media-read',
        'steer-attachment-read',
        'peer-material-read'
      ],
      authorization:
        'Existing actual input/Run/dispatch/peer evidence plus original owner and current files.read policy; trusted producers remain separate.'
    }
  ]
});
const filesNativeAttachments: AppStoreSourceInput = {
  ...filesCurrent,
  revision: '2026.11.01.2',
  predecessor: filesCurrent.revision,
  artifact: filesNativeAttachmentsArtifact,
  version: {
    label: '2026.11.01.2',
    artifactDigest: descriptionDigest(filesNativeAttachmentsArtifact),
    manifest: filesNativeAttachmentsManifest
  }
};

// Forward-only documents release. The original .2026.10.31.1 bytes above remain readable.
const documentsPrevious = JSON.parse(
  compiled.find((value) => JSON.parse(value).sourceKey === 'documents')!
) as AppStoreSourceInput;
const documentsOperationGroups = {
  read: [
    'capabilities',
    'inspect',
    'render',
    'listproposals',
    'listtemplates',
    'listthemes',
    'listbrands',
    'getdefaults',
    'previewtemplate'
  ],
  create: ['create', 'open'],
  edit: [
    'compose',
    'transact',
    'undo',
    'startgeneration',
    'generatepage',
    'updateoutline',
    'applybrand'
  ],
  review: ['propose', 'confirm', 'reject'],
  export: ['export'],
  templates: ['savetemplate', 'confirmtemplate', 'revoketemplate', 'savebrand'],
  defaults: ['setdefaults']
};
const documentsOperations = Object.values(documentsOperationGroups).flat();
const documentsManifest = appStoreManifestSchema.parse({
  ...documentsPrevious.version.manifest,
  hosts: ['desktop', 'mobile'],
  permissions: Object.keys(documentsOperationGroups).map((group) => `documents.${group}`),
  capabilities: [
    {
      key: 'documents',
      name: '文档',
      systemApp: 'documents',
      role: 'native',
      operations: [
        ...documentsOperations,
        ...documentsOperations.map((operation) => `office.${operation}`),
        'session.office'
      ]
    }
  ],
  presentation: {
    summary: '浏览、创建、编辑和导出本机文档。',
    body: '在文件工作区浏览文档，并在原编辑器中打开。支持新建 Word、Excel、PowerPoint、Markdown、文本与代码文档；具体格式以当前文档服务提供的能力为准。PDF 支持预览及现有批注、页面旋转能力，不支持新建或任意正文改写。\n\n读取、新建与导入、编辑、提案、导出、模板与品牌、默认值分别受权限声明控制。修改和导出仍需读取权限；读取附件或引用图片时还需文件读取权限。提案采纳与模板用途确认保留人工确认，智能体不能代为确认。浏览目录沿用文件浏览权限，已知文档的直接操作仍按原文档归属校验。\n\n文档、版本、提案、模板、品牌与默认值保存在原本机数据中。关闭权限或暂停应用不删除内容；默认值保存后用于后续新建。原生智能体仍需真实任务声明与派发授权，且不能超出发起人的资源和选区范围。\n\n手机仅提供浏览、导入预览与导出，不提供内容编辑；设备是否可用由实际宿主能力决定。当前未接入飞书文档、知识库或外部网盘，也未完成在线 Web 应用权限接通。',
    capabilityNotes: [
      {
        capabilityKey: 'documents',
        text: '操作原本机文档与模板；读取、创建、编辑、提案、导出、模板与默认值各自受控。原版本、归属、选区与人工确认继续生效，文件目录和外部来源保留独立授权。'
      }
    ],
    releaseNotes:
      '从应用商店直接进入文件工作区的文档视图，保留已有文件页签与未保存保护。新增七项文档权限，模板与默认值使用原仓储的原子提交和重试回执。'
  }
});
const documentsArtifact = JSON.stringify({
  ...JSON.parse(documentsPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: documentsPrevious.revision,
  manifest: documentsManifest,
  nativePermissionMappings: Object.entries(documentsOperationGroups).flatMap(
    ([group, operations]) =>
      operations.map((operation) => ({
        capability: `office.${operation}`,
        permission: `documents.${group}`,
        readDependency: 'documents.read'
      }))
  ),
  argumentPermissionMappings: [
    {
      capability: 'session.office',
      argument: 'operation',
      groups: documentsOperationGroups,
      proof:
        'original sealed arguments; original Session task narrowing; no replacement of dispatch digest'
    }
  ],
  implementations: [
    {
      path: 'packages/plugins/src/builtin/office/service/src/service.ts',
      symbol: 'OfficeService',
      operations: documentsOperations,
      authorization:
        'Original installation, DocumentActor, review selection, human confirmation and CAS/receipt; trusted invocation with current application/native/runtime commit guards.'
    },
    {
      path: 'packages/plugins/src/builtin/office/template-catalog.ts',
      symbol: 'OfficeTemplateCatalog',
      operations: documentsOperationGroups.templates.concat(documentsOperationGroups.defaults),
      authorization:
        'Original scoped repository projection/transaction, blob references and pins; atomic canonical request receipt; current admission before replay and publication.'
    },
    {
      path: 'apps/api/src/local-documents-authority.ts',
      symbol: 'localDocumentsAuthority',
      operations: ['invoke', 'input'],
      authorization:
        'Actual HTTP principal/native dispatch or original authenticated Session, project, Data, peer and GenUI proof; current app policy; original files authority for consumed attachments and assets.'
    },
    {
      path: 'apps/api/src/local-session-capabilities.ts',
      symbol: 'openLocalSessionCapabilities',
      operations: ['describe', 'read', 'export', 'document-change', 'receipt'],
      authorization:
        'Original Session relation/visibility and exact durable GenUI action; original revision metadata only for internal receipt reconciliation; no metadata fallback to document bytes.'
    }
  ],
  gaps: [
    'Web application preparation and policy integration remain pending; original Web domain gates are retained. Node mobile profile is not verification of physical iOS/Android bridges. External document sources and real model acceptance are not certified by this description.'
  ],
  hostABI: {
    entryId: 'keeco-office',
    name: '@keeco/plugins/builtin/office',
    version: '0.1.0',
    abi: 'keeco-documents-local-v1',
    operations: documentsOperations,
    foundations: []
  }
});
const documentsCurrent: AppStoreSourceInput = {
  ...documentsPrevious,
  revision: '2026.11.01.1',
  predecessor: documentsPrevious.revision,
  artifact: documentsArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(documentsArtifact),
    manifest: documentsManifest
  }
};

// Presentation-only successor; keep the published document authority and old bytes.
const documentsPresentation = withPresentation(
  documentsCurrent,
  {
    summary: 'Word、Excel、PPT 与 PDF',
    body: '桌面端可新建和编辑 Word、Excel、PPT、Markdown、文本与代码文档。PDF 支持预览、批注和页面旋转，不支持新建或改写正文。\n\n模板提供周报、路演、公文、汇总表和六套主题。可上传自己的模板，或将已保存的文档存为模板；新建时生成独立文档。默认主题和品牌用于后续新建。\n\n文档保存在本机。手机和平板仅支持浏览、导入预览与导出。暂不支持在在线 Web 使用，也未接入飞书文档、知识库或外部网盘。',
    capabilityNotes: [
      {
        capabilityKey: 'documents',
        text: '读取、创建、编辑、提案、导出、模板与默认值分别授权。编辑和导出需要读取权限；引用附件或图片还需文件读取权限。采纳提案、确认模板用途由本人操作。'
      }
    ],
    releaseNotes: '模板入口、预览和品牌管理整理。'
  },
  '2026.11.02.1'
);

// Forward revision only; the original get/update description remains byte-exact above.
const meetingPrevious = JSON.parse(
  compiled.find((value) => JSON.parse(value).sourceKey === 'meeting')!
) as AppStoreSourceInput;
const meetingOperations = [
  'get',
  'catalog',
  'overview',
  'evidence',
  'context',
  'next',
  'start',
  'heartbeat',
  'append',
  'state',
  'audio',
  'analyze',
  'research',
  'update',
  'recoverResearch'
];
const meetingManifest = appStoreManifestSchema.parse({
  ...meetingPrevious.version.manifest,
  hosts: ['desktop', 'mobile'],
  capabilities: [
    {
      key: 'meeting',
      name: '会议',
      systemApp: 'meeting',
      role: 'native',
      operations: meetingOperations
    }
  ],
  permissions: ['meeting.read', 'meeting.capture', 'meeting.organize', 'meeting.research']
});
const meetingArtifact = JSON.stringify({
  ...JSON.parse(meetingPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: meetingPrevious.revision,
  manifest: meetingManifest,
  implementations: [
    {
      path: 'packages/plugins/src/builtin/meeting/service.ts',
      symbol: 'createMeetingService',
      operations: meetingOperations,
      authorization:
        'Original Session membership, owner, captures, revisions and submission tokens; current application permission and native dispatch guards.'
    }
  ],
  nativePermissionMappings: [
    { capability: 'session.meeting.read', permission: 'meeting.read' },
    { capability: 'session.meeting.next', permission: 'meeting.read' },
    {
      capability: 'session.meeting.update',
      permission: 'meeting.organize',
      readDependency: 'meeting.read'
    }
  ],
  hostABI: {
    entryId: 'keeco-meeting',
    name: '@keeco/plugins/builtin/meeting',
    version: '0.1.0',
    abi: 'keeco-meeting-local-v1',
    operations: meetingOperations,
    foundations: ['personal-local-sessions']
  },
  gaps: [
    'Preparation does not establish microphone permission, ASR service or model availability. Online Web/worker application authority and physical native mobile preparation remain pending; original domain gates remain authoritative.'
  ]
});
const meetingCurrent: AppStoreSourceInput = {
  ...meetingPrevious,
  revision: '2026.11.01.1',
  predecessor: meetingPrevious.revision,
  artifact: meetingArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(meetingArtifact),
    manifest: meetingManifest
  }
};

// The host identity correction is a new release; never recompute either shipped .1 artifact.
const sessionsPrevious = JSON.parse(retainedNativeSessionsDescriptions[1]!) as AppStoreSourceInput;
const sessionsArtifact = JSON.stringify({
  ...JSON.parse(sessionsPrevious.artifact),
  revision: '2026.11.01.2',
  predecessor: sessionsPrevious.revision
});
const sessionsCurrent: AppStoreSourceInput = {
  ...sessionsPrevious,
  revision: '2026.11.01.2',
  predecessor: sessionsPrevious.revision,
  artifact: sessionsArtifact,
  version: {
    ...sessionsPrevious.version,
    label: '2026.11.01.2',
    artifactDigest: descriptionDigest(sessionsArtifact)
  }
};

const whiteboardPrevious = JSON.parse(
  compiled.find((value) => JSON.parse(value).sourceKey === 'whiteboard')!
) as AppStoreSourceInput;
const whiteboardOperations = [
  'list',
  'create',
  'import',
  'read',
  'scopes',
  'apply',
  'revert',
  'rename',
  'scope',
  'note',
  'editNote',
  'export',
  'share'
];
const whiteboardManifest = appStoreManifestSchema.parse({
  ...whiteboardPrevious.version.manifest,
  hosts: ['desktop'],
  capabilities: [
    {
      key: 'whiteboard',
      name: '白板',
      systemApp: 'whiteboard',
      role: 'native',
      operations: whiteboardOperations
    }
  ],
  permissions: [
    'whiteboard.read',
    'whiteboard.create',
    'whiteboard.edit',
    'whiteboard.notes',
    'whiteboard.share',
    'whiteboard.export'
  ]
});
const whiteboardArtifact = JSON.stringify({
  ...JSON.parse(whiteboardPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: whiteboardPrevious.revision,
  manifest: whiteboardManifest,
  implementations: [
    {
      path: 'packages/plugins/src/builtin/whiteboard/service.ts',
      symbol: 'WhiteboardService',
      operations: whiteboardOperations,
      authorization:
        'Original owner, Session selection/expiry, version/CAS and current application/native invocation authority.'
    }
  ],
  hostABI: {
    entryId: 'keeco-whiteboard',
    name: '@keeco/plugins/builtin/whiteboard',
    version: '0.1.0',
    abi: 'keeco-whiteboard-local-v1',
    operations: whiteboardOperations,
    foundations: ['personal-local-sessions']
  },
  gaps: [
    'Only original Node desktop SQLite authority is prepared. Online Web/PG and physical mobile host authority remain pending.'
  ]
});
const whiteboardCurrent: AppStoreSourceInput = {
  ...whiteboardPrevious,
  revision: '2026.11.01.1',
  predecessor: whiteboardPrevious.revision,
  artifact: whiteboardArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(whiteboardArtifact),
    manifest: whiteboardManifest
  }
};

/** Forward-only domain descriptions. Existing source bytes and admission proofs stay unchanged. */
function domainPermissionRevision(
  key: 'projects' | 'directory',
  permissions: string[],
  implementation: NativeImplementationReference,
  hostABI: { entryId: string; name: string; version: string; abi: string }
): AppStoreSourceInput {
  const previous = JSON.parse(
    compiled.find((value) => JSON.parse(value).sourceKey === key)!
  ) as AppStoreSourceInput;
  const revision = '2026.11.01.1';
  const manifest = appStoreManifestSchema.parse({
    ...previous.version.manifest,
    hosts: ['desktop'],
    permissions,
    capabilities: [
      { ...previous.version.manifest.capabilities[0]!, operations: implementation.operations }
    ]
  });
  const artifact = JSON.stringify({
    ...JSON.parse(previous.artifact),
    revision,
    predecessor: previous.revision,
    manifest,
    implementations: [implementation],
    hostABI,
    gaps: [
      'Current host preparation, application policy and original resource authority are all required. Online Web and physical mobile preparation remain separately gated.'
    ]
  });
  return {
    ...previous,
    revision,
    predecessor: previous.revision,
    artifact,
    version: { label: revision, artifactDigest: descriptionDigest(artifact), manifest }
  };
}
const projectsPermissionV1 = domainPermissionRevision(
  'projects',
  [
    'projects.read',
    'projects.create',
    'projects.manage',
    'projects.files.read',
    'projects.files.write',
    'projects.execute',
    'projects.git'
  ],
  {
    path: 'packages/plugins/src/builtin/sessions/service/src/projects-sqlite.ts',
    symbol: 'SqliteProjects',
    operations: [
      'list',
      'create',
      'update',
      'archive',
      'restore',
      'files.read',
      'files.write',
      'execute',
      'git'
    ],
    authorization:
      'Original project owner, Session visibility, selected resource roots and process/Git authority intersect current project application permission at final use.'
  },
  {
    entryId: 'personal-local-sessions',
    name: '@keeco/personal-local-sessions',
    version: '0.1.0',
    abi: 'keeco-projects-local-v1'
  }
);
const directoryPermissionV1 = domainPermissionRevision(
  'directory',
  ['directory.read', 'directory.create', 'directory.update', 'directory.delete'],
  {
    path: 'packages/plugins/src/builtin/directory/personal.ts',
    symbol: 'PersonalContacts',
    operations: ['list', 'create', 'update', 'remove'],
    authorization:
      'Current local owner and application invocation; contacts do not create accounts or enterprise memberships. Original enterprise directory authority remains separate.'
  },
  {
    entryId: 'keeco-personal-contacts',
    name: '@keeco/plugins/builtin/directory',
    version: '0.1.0',
    abi: 'keeco-directory-local-v1'
  }
);

function retainDomainCoverage(previous: AppStoreSourceInput): AppStoreSourceInput {
  const original = JSON.parse(
    compiled.find((value) => JSON.parse(value).sourceKey === previous.sourceKey)!
  ) as AppStoreSourceInput;
  const revision = '2026.11.01.2';
  const manifest = appStoreManifestSchema.parse({
    ...previous.version.manifest,
    hosts: [...new Set([...original.version.manifest.hosts, ...previous.version.manifest.hosts])],
    capabilities: previous.version.manifest.capabilities.map((capability) => ({
      ...capability,
      operations: [
        ...new Set([
          ...(original.version.manifest.capabilities.find((entry) => entry.key === capability.key)
            ?.operations ?? []),
          ...capability.operations
        ])
      ]
    }))
  });
  const previousArtifact = JSON.parse(previous.artifact) as NativeDescriptionArtifact;
  const originalArtifact = JSON.parse(original.artifact) as NativeDescriptionArtifact;
  const artifact = JSON.stringify({
    ...previousArtifact,
    revision,
    predecessor: previous.revision,
    manifest,
    implementations: [...originalArtifact.implementations, ...previousArtifact.implementations]
  });
  return {
    ...previous,
    revision,
    predecessor: previous.revision,
    artifact,
    version: { label: revision, artifactDigest: descriptionDigest(artifact), manifest }
  };
}
const projectsCurrent = retainDomainCoverage(projectsPermissionV1);
const directoryCurrent = retainDomainCoverage(directoryPermissionV1);

const dataPrevious = JSON.parse(
  compiled.find((value) => JSON.parse(value).sourceKey === 'data')!
) as AppStoreSourceInput;
const dataManifest = appStoreManifestSchema.parse({
  ...dataPrevious.version.manifest,
  permissions: [...DATA_APPLICATION_PERMISSIONS],
  capabilities: dataPrevious.version.manifest.capabilities.map((capability) => ({
    ...capability,
    operations: [...new Set([...capability.operations, ...DATA_APPLICATION_PERMISSIONS])]
  }))
});
const dataArtifact = JSON.stringify({
  ...JSON.parse(dataPrevious.artifact),
  revision: '2026.11.01.1',
  predecessor: dataPrevious.revision,
  manifest: dataManifest,
  implementations: [
    ...(JSON.parse(dataPrevious.artifact) as NativeDescriptionArtifact).implementations,
    {
      path: 'apps/api/src/local-data-chat.ts',
      symbol: 'mountLocalDataChat',
      operations: [...DATA_APPLICATION_PERMISSIONS],
      authorization:
        'Original DataAuthority, source consumers, pinned run binding, current application declaration and permission intersect at use and commit. Retained StandardResourceContext is historical only.'
    }
  ],
  hostABI: {
    entryId: 'keeco-data-chat',
    name: '@keeco/plugins/builtin/data',
    version: '0.1.0',
    abi: 'keeco-data-local-v1'
  },
  gaps: [
    'Preparation requires an attached live data consumer and current owner binding. Online Web, mobile and external data providers require separate actual adapters.'
  ]
});
const dataCurrent: AppStoreSourceInput = {
  ...dataPrevious,
  revision: '2026.11.01.1',
  predecessor: dataPrevious.revision,
  artifact: dataArtifact,
  version: {
    label: '2026.11.01.1',
    artifactDigest: descriptionDigest(dataArtifact),
    manifest: dataManifest
  }
};
