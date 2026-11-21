import { appStoreManifestSchema, type AppStoreManifest } from '@keeco/contracts';
import { descriptionDigest, type AppStoreSourceInput } from '@keeco/plugin-platform/resources';
import { calendarReleaseBaseline } from './calendar-release-baseline.js';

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
const feishuPresentation = withPresentation(calendarReleaseBaseline[1]!, {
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
});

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

export function feishuCalendarReleases(): AppStoreSourceInput[] {
  return structuredClone([
    ...calendarReleaseBaseline,
    feishuPresentation,
    feishuCredentialSource,
    feishuCalendarSource,
    ...feishuInstalledDescriptions()
  ]);
}
