import { appStoreManifestSchema, type AppStoreManifest } from '@keeco/contracts';
import { descriptionDigest, type AppStoreSourceInput } from '@keeco/app-store';

const revision = '2026.11.01.1';
const mobileImplementations = (operations: string[]) => [
  {
    path: 'apps/mobile/ios/App/App/KeeCo/KeeDeviceFacilities.swift',
    symbol: 'KeeDeviceFacilities',
    operations,
    authorization:
      'Trusted device owner, foreground system UI, OS permission and per-operation confirmation.'
  },
  {
    path: 'apps/mobile/android/app/src/main/java/ac/cn/tlaic/keeco/KeecoDeviceFacilities.kt',
    symbol: 'KeecoDeviceFacilities',
    operations,
    authorization:
      'Trusted device owner, foreground system UI, OS permission and per-operation confirmation.'
  }
];
const definitions: {
  key: string;
  name: string;
  summary: string;
  body: string;
  hosts: AppStoreManifest['hosts'];
  capabilities: AppStoreManifest['capabilities'];
  implementations: ReturnType<typeof mobileImplementations>;
}[] = [
  {
    key: 'photos',
    name: '相册',
    summary: '选择照片或视频，将图片保存到系统相册。',
    body: 'iPhone、iPad 和 Android：通过系统选择器选择一张照片或一段视频，仅交付选中的内容，不读取整个照片库。所选文件进入本机附件，原始照片仍保留在系统相册。\n\n保存图片使用已有附件权限和系统确认；Android 相册写入要求 Android 10 及以上。Mac、Windows 和 Linux 的相册接入尚未提供。',
    hosts: ['mobile'],
    capabilities: [
      {
        key: 'photos',
        name: '照片与视频',
        systemApp: 'files',
        role: 'source',
        operations: ['media.pick']
      },
      {
        key: 'photo-save',
        name: '保存图片',
        systemApp: 'files',
        role: 'delivery',
        operations: ['photo.save']
      }
    ],
    implementations: mobileImplementations(['media.pick', 'photo.save'])
  },
  {
    key: 'contacts',
    name: '通讯录',
    summary: '从系统通讯录选择联系人号码。',
    body: 'iPhone、iPad 和 Android：由用户在系统通讯录中选择联系人号码，仅返回所选姓名和号码。不会批量读取、同步或修改通讯录。\n\n联系人原始记录保留在系统通讯录中。Mac、Windows 和 Linux 的通讯录接入尚未提供。',
    hosts: ['mobile'],
    capabilities: [
      {
        key: 'contacts',
        name: '联系人号码',
        systemApp: 'directory',
        role: 'source',
        operations: ['contact.pick']
      }
    ],
    implementations: mobileImplementations(['contact.pick'])
  },
  {
    key: 'calendar',
    name: '日历',
    summary: '读取系统日历，在手机系统编辑器中新建日程。',
    body: 'macOS：授权后读取日历列表和选定日历的日程，尚不提供新增、修改或删除。\n\niPhone、iPad 和 Android：按用户指定的时间范围查询日历，或打开系统日程编辑器新建日程。查询最多覆盖 31 天、返回 100 条，超出时标明截断；Android 新建只确认编辑器已打开，不代表已经保存。\n\n读取日历需另行获得操作系统授权。原始日程保留在系统日历中；系统授权不替代 KeeCo 日程权限。Windows 和 Linux 适配尚未提供。',
    hosts: ['desktop', 'mobile'],
    capabilities: [
      {
        key: 'calendar',
        name: 'macOS 日历读取',
        systemApp: 'agenda',
        role: 'source',
        operations: ['list', 'read']
      },
      {
        key: 'mobile-calendar',
        name: '手机日历查询与新建',
        systemApp: 'agenda',
        role: 'source',
        operations: ['calendar.list', 'calendar.create']
      }
    ],
    implementations: [
      ...mobileImplementations(['calendar.list', 'calendar.create']),
      {
        path: 'apps/desktop/native/system-calendar.swift',
        symbol: 'EKEventStore',
        operations: ['status', 'authorize', 'list', 'read'],
        authorization:
          'Trusted desktop host permission channel and current macOS EventKit authorization; read-only calendar and time scope.'
      }
    ]
  },
  {
    key: 'sms',
    name: '短信',
    summary: '填写收件人和正文，由用户在系统短信界面发送。',
    body: '支持短信功能的 iOS、Android 设备：将收件人和正文交给系统短信编辑器，最终发送由用户确认。不会读取短信记录、监听新短信或在后台自动发送。\n\n打开编辑器或收到完成回调均不证明短信已经送达。设备不支持短信或系统界面不可用时应明确返回失败。桌面短信接入尚未提供。',
    hosts: ['mobile'],
    capabilities: [
      {
        key: 'sms',
        name: '撰写短信',
        systemApp: 'sessions',
        role: 'delivery',
        operations: ['sms.compose']
      }
    ],
    implementations: mobileImplementations(['sms.compose'])
  }
];

const compiled = definitions.map((definition) => {
  const item = {
    kind: 'os-app' as const,
    name: definition.name,
    summary: definition.summary,
    publisherName: 'KeeCo',
    visibility: 'owner' as const
  };
  const manifest = appStoreManifestSchema.parse({
    schemaVersion: 1,
    hosts: definition.hosts,
    capabilities: definition.capabilities,
    // Existing device actions are documented, not granted a new dispatch path by this publication.
    permissions: [],
    presentation: {
      summary: definition.summary,
      body: definition.body,
      capabilityNotes: definition.capabilities.map((capability) => ({
        capabilityKey: capability.key,
        text: '商店调用尚未接通。使用时须分别满足 KeeCo 领域权限、设备能力与系统授权。'
      }))
    }
  });
  const source = {
    sourceIdentity: 'keeco.os-descriptions',
    sourceKey: definition.key,
    revision,
    predecessor: null
  };
  const artifact = JSON.stringify({
    format: 'keeco-native-description',
    schemaVersion: 1,
    ...source,
    contentKind: 'data-only',
    implementationCodeHashed: false,
    signature: false,
    runtimeHealth: false,
    permissionIntegration: 'pending',
    hostPreparation: 'pending',
    item,
    manifest,
    implementations: definition.implementations,
    gaps: [
      'Store installation, domain authorization and operation dispatch are not integrated; no OS permission or execution authority is granted.'
    ]
  });
  return JSON.stringify({
    ...source,
    item,
    version: { label: revision, artifactDigest: descriptionDigest(artifact), manifest },
    artifact
  });
});

// Keep revision .1 byte-for-byte reproducible for existing source proofs.
const installationPresentation = compiled.map((value) => {
  const previous = JSON.parse(value) as AppStoreSourceInput;
  const revision = '2026.11.01.2';
  const manifest = appStoreManifestSchema.parse({
    ...previous.version.manifest,
    presentation: {
      ...previous.version.manifest.presentation,
      capabilityNotes: previous.version.manifest.capabilities.map((capability) => ({
        capabilityKey: capability.key,
        text: '使用此权限项须获得 KeeCo 领域授权和设备系统授权；安装应用不授予这些权限。'
      }))
    }
  });
  const artifact = JSON.stringify({
    ...JSON.parse(previous.artifact),
    revision,
    predecessor: previous.revision,
    manifest
  });
  return JSON.stringify({
    ...previous,
    revision,
    predecessor: previous.revision,
    version: {
      ...previous.version,
      label: revision,
      artifactDigest: descriptionDigest(artifact),
      manifest
    },
    artifact
  });
});

const calendarInstallation = installationPresentation.map((value) => {
  const previous = JSON.parse(value) as AppStoreSourceInput;
  if (previous.sourceKey !== 'calendar') return value;
  const revision = '2026.11.03.1';
  const manifest = appStoreManifestSchema.parse({
    ...previous.version.manifest,
    permissions: ['agenda.events.read', 'agenda.events.create'],
    presentation: {
      ...previous.version.manifest.presentation,
      body:
        previous.version.manifest.presentation!.body +
        '\n\nmacOS：安装后可查看和请求系统日历授权。日程工作区暂不显示系统日历内容。',
      releaseNotes: '支持桌面端安装、系统授权、停用和卸载。卸载不删除系统日历和日程。'
    }
  });
  const artifact = JSON.stringify({
    ...JSON.parse(previous.artifact),
    revision,
    predecessor: previous.revision,
    manifest,
    permissionIntegration: 'desktop-agenda-read-v1',
    hostPreparation: 'desktop-os-calendar-v1',
    gaps: [
      'Agenda source selection and merged views, agent dispatch and mobile installation are not integrated. OS permissions remain independent.'
    ]
  });
  return JSON.stringify({
    ...previous,
    revision,
    predecessor: previous.revision,
    version: {
      ...previous.version,
      label: revision,
      artifactDigest: descriptionDigest(artifact),
      manifest
    },
    artifact
  });
});

/** A published description is immutable; future content changes require a new revision. */
export function osAppStoreDescriptions(): AppStoreSourceInput[] {
  return calendarInstallation.map((value) => JSON.parse(value) as AppStoreSourceInput);
}

export function osAppStoreDescriptionHistory(): AppStoreSourceInput[] {
  return [
    ...compiled,
    ...installationPresentation,
    ...calendarInstallation.filter((value) => JSON.parse(value).revision === '2026.11.03.1')
  ].map((value) => JSON.parse(value) as AppStoreSourceInput);
}
