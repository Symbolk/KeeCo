import type { AppStoreSourceInput } from '@keeco/app-store/portable';
// Immutable source bytes; shared by the Node and mobile trusted compositions.
const retained = [
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'agenda',
    revision: '2026.10.31.1',
    predecessor: null,
    item: {
      kind: 'system-app',
      name: '日程',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.10.31.1',
      artifactDigest: 'sha256:a7115d4fa9057782580f14af0a593eca0896f03ea40ae68b87d14dd42e6c1b99',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'web'],
        capabilities: [
          {
            key: 'agenda',
            name: '日程',
            systemApp: 'agenda',
            role: 'native',
            operations: ['snapshot', 'createPersonalEvent', 'dismiss']
          }
        ],
        permissions: []
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"agenda","revision":"2026.10.31.1","predecessor":null,"contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"日程","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","web"],"capabilities":[{"key":"agenda","name":"日程","systemApp":"agenda","role":"native","operations":["snapshot","createPersonalEvent","dismiss"]}],"permissions":[]},"implementations":[{"path":"packages/plugins/src/builtin/meeting-agenda/service.ts","symbol":"createAgendaService","operations":["snapshot","createPersonalEvent","dismiss"],"authorization":"AgendaServiceOptions.validateAccount; source ownership and provider authorization"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","External calendar write operations are not provided."]}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'directory',
    revision: '2026.10.31.1',
    predecessor: null,
    item: {
      kind: 'system-app',
      name: '成员与通讯录',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.10.31.1',
      artifactDigest: 'sha256:100788ff032f81940e6c24c29990a4a614afc387c025d9ce1c0c78c7cf240ed2',
      manifest: {
        schemaVersion: 1,
        hosts: ['web'],
        capabilities: [
          {
            key: 'directory',
            name: '成员与通讯录',
            systemApp: 'directory',
            role: 'native',
            operations: ['searchPeople', 'searchTeams']
          }
        ],
        permissions: ['organization.people.search', 'organization.teams.search']
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"directory","revision":"2026.10.31.1","predecessor":null,"contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"成员与通讯录","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["web"],"capabilities":[{"key":"directory","name":"成员与通讯录","systemApp":"directory","role":"native","operations":["searchPeople","searchTeams"]}],"permissions":["organization.people.search","organization.teams.search"]},"implementations":[{"path":"packages/plugins/src/builtin/directory/service.ts","symbol":"DirectoryService","operations":["searchPeople","searchTeams"],"authorization":"CapabilityPermissionPort authorized enterprise contexts"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","Enterprise membership required for enterprise directory data; personal directory aggregation remains pending."]}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'notifications',
    revision: '2026.10.31.1',
    predecessor: null,
    item: {
      kind: 'system-app',
      name: '通知',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.10.31.1',
      artifactDigest: 'sha256:2d9f7776b2dfb3a5ed68a741594b08b122d7de117676cf0b25fa5ac45e104ac6',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'web'],
        capabilities: [
          {
            key: 'notifications',
            name: '通知',
            systemApp: 'notifications',
            role: 'native',
            operations: ['list', 'markRead']
          }
        ],
        permissions: []
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"notifications","revision":"2026.10.31.1","predecessor":null,"contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"通知","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","web"],"capabilities":[{"key":"notifications","name":"通知","systemApp":"notifications","role":"native","operations":["list","markRead"]}],"permissions":[]},"implementations":[{"path":"packages/notifications/src/service.ts","symbol":"NotificationService","operations":["list","markRead"],"authorization":"NotificationService authenticated tenant/user ownership; destination delivery uses its own authority"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","Push subscription, credentials and destination availability are independent prerequisites."]}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'agenda',
    revision: '2026.11.01.1',
    predecessor: '2026.10.31.1',
    item: {
      kind: 'system-app',
      name: '日程',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.1',
      artifactDigest: 'sha256:3a0415b6c7995f0d1205f27b8fdea99a6611f2603fefa0d1c2acd087db62fabb',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop'],
        capabilities: [
          {
            key: 'agenda',
            name: '日程',
            systemApp: 'agenda',
            role: 'native',
            operations: ['snapshot', 'createPersonalEvent', 'dismiss']
          }
        ],
        permissions: ['agenda.events.read', 'agenda.events.create']
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"agenda","revision":"2026.11.01.1","predecessor":"2026.10.31.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"日程","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop"],"capabilities":[{"key":"agenda","name":"日程","systemApp":"agenda","role":"native","operations":["snapshot","createPersonalEvent","dismiss"]}],"permissions":["agenda.events.read","agenda.events.create"]},"implementations":[{"path":"packages/plugins/src/builtin/meeting-agenda/service.ts","symbol":"createAgendaService","operations":["snapshot","createPersonalEvent","dismiss"],"authorization":"AgendaServiceOptions.validateAccount; source ownership and provider authorization"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","External calendar write operations are not provided."],"hostABI":{"entryId":"keeco-meeting-agenda","name":"@keeco/plugins/builtin/meeting-agenda","version":"0.1.0","abi":"keeco-agenda-local-v1","operations":["snapshot","createPersonalEvent","dismiss","project"],"foundations":["personal-local-sessions"]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'notifications',
    revision: '2026.11.01.1',
    predecessor: '2026.10.31.1',
    item: {
      kind: 'system-app',
      name: '通知',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.1',
      artifactDigest: 'sha256:d620278def2b092013d0471225129573c6624f03bcf54270c7df74608e0ac95c',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'mobile'],
        capabilities: [
          {
            key: 'notifications',
            name: '通知',
            systemApp: 'notifications',
            role: 'native',
            operations: ['list', 'markRead']
          }
        ],
        permissions: ['notifications.read', 'notifications.markRead'],
        presentation: {
          summary: '查看通知并标记已读。',
          body: '通知保存在本机，包含需要留意的事项和已有工作的结果。可以查看最近通知、标记已读；有关联事项时可打开原资源，原资源仍独立校验访问权限。\n\n读取权限用于查看通知内容，标记已读权限仅修改已读状态并返回状态回执。关闭读取或标记权限不删除已有通知，也不停止安全事件与审批记录的留存。重新打开后保留已读状态。\n\n本版本需要本机通知宿主可用，不提供通知内容编辑、删除或任意发送。桌面系统通知、浏览器推送与外部应用送达另需各自的设备、订阅、目的地和授权。',
          releaseNotes:
            '支持从应用商店直接打开通知，新增应用级读取与标记已读权限。保留已有通知与已读状态；原生智能体沿用实际任务声明、调用授权和提交校验。',
          capabilityNotes: [
            {
              capabilityKey: 'notifications',
              text: '读取当前本机所有者的最近通知；标记指定通知已读。两项权限分别控制，不授予关联资源访问、推送订阅或外部发送权限。'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"notifications","revision":"2026.11.01.1","predecessor":"2026.10.31.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"通知","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","mobile"],"capabilities":[{"key":"notifications","name":"通知","systemApp":"notifications","role":"native","operations":["list","markRead"]}],"permissions":["notifications.read","notifications.markRead"],"presentation":{"summary":"查看通知并标记已读。","body":"通知保存在本机，包含需要留意的事项和已有工作的结果。可以查看最近通知、标记已读；有关联事项时可打开原资源，原资源仍独立校验访问权限。\\n\\n读取权限用于查看通知内容，标记已读权限仅修改已读状态并返回状态回执。关闭读取或标记权限不删除已有通知，也不停止安全事件与审批记录的留存。重新打开后保留已读状态。\\n\\n本版本需要本机通知宿主可用，不提供通知内容编辑、删除或任意发送。桌面系统通知、浏览器推送与外部应用送达另需各自的设备、订阅、目的地和授权。","releaseNotes":"支持从应用商店直接打开通知，新增应用级读取与标记已读权限。保留已有通知与已读状态；原生智能体沿用实际任务声明、调用授权和提交校验。","capabilityNotes":[{"capabilityKey":"notifications","text":"读取当前本机所有者的最近通知；标记指定通知已读。两项权限分别控制，不授予关联资源访问、推送订阅或外部发送权限。"}]}},"implementations":[{"path":"packages/notifications/src/service.ts","symbol":"NotificationService","operations":["list","markRead"],"authorization":"Trusted local owner mapping, application policy, native declaration and dispatch evidence, installation and policy commit guards. Internal producers retain their independent event authority."}],"gaps":["No Web application preparation or policy integration. Node mobile host-profile adaptation is not native mobile bridge verification. No arbitrary notification creation, external delivery, subscription authorization, editing or deletion."],"hostABI":{"entryId":"keeco-notifications","name":"@keeco/plugins/builtin/notifications","version":"0.1.0","abi":"keeco-notifications-local-v1","operations":["list","markRead"],"foundations":[]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'directory',
    revision: '2026.11.01.1',
    predecessor: '2026.10.31.1',
    item: {
      kind: 'system-app',
      name: '成员与通讯录',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.1',
      artifactDigest: 'sha256:c72ee9893f364c5e960baa299bf5942baf375e5de0f41f3d878fdf4fbbc40fad',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop'],
        capabilities: [
          {
            key: 'directory',
            name: '成员与通讯录',
            systemApp: 'directory',
            role: 'native',
            operations: ['list', 'create', 'update', 'remove']
          }
        ],
        permissions: ['directory.read', 'directory.create', 'directory.update', 'directory.delete']
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"directory","revision":"2026.11.01.1","predecessor":"2026.10.31.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"成员与通讯录","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop"],"capabilities":[{"key":"directory","name":"成员与通讯录","systemApp":"directory","role":"native","operations":["list","create","update","remove"]}],"permissions":["directory.read","directory.create","directory.update","directory.delete"]},"implementations":[{"path":"packages/plugins/src/builtin/directory/personal.ts","symbol":"PersonalContacts","operations":["list","create","update","remove"],"authorization":"Current local owner and application invocation; contacts do not create accounts or enterprise memberships. Original enterprise directory authority remains separate."}],"gaps":["Current host preparation, application policy and original resource authority are all required. Online Web and physical mobile preparation remain separately gated."],"hostABI":{"entryId":"keeco-personal-contacts","name":"@keeco/plugins/builtin/directory","version":"0.1.0","abi":"keeco-directory-local-v1"}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'directory',
    revision: '2026.11.01.2',
    predecessor: '2026.11.01.1',
    item: {
      kind: 'system-app',
      name: '成员与通讯录',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.2',
      artifactDigest: 'sha256:57c4668b2afc611472c61d8c1c4a30eb6d5df58e2e65cd2ead603d8b34d17c5a',
      manifest: {
        schemaVersion: 1,
        hosts: ['web', 'desktop'],
        capabilities: [
          {
            key: 'directory',
            name: '成员与通讯录',
            systemApp: 'directory',
            role: 'native',
            operations: ['searchPeople', 'searchTeams', 'list', 'create', 'update', 'remove']
          }
        ],
        permissions: ['directory.read', 'directory.create', 'directory.update', 'directory.delete']
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"directory","revision":"2026.11.01.2","predecessor":"2026.11.01.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"成员与通讯录","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["web","desktop"],"capabilities":[{"key":"directory","name":"成员与通讯录","systemApp":"directory","role":"native","operations":["searchPeople","searchTeams","list","create","update","remove"]}],"permissions":["directory.read","directory.create","directory.update","directory.delete"]},"implementations":[{"path":"packages/plugins/src/builtin/directory/service.ts","symbol":"DirectoryService","operations":["searchPeople","searchTeams"],"authorization":"CapabilityPermissionPort authorized enterprise contexts"},{"path":"packages/plugins/src/builtin/directory/personal.ts","symbol":"PersonalContacts","operations":["list","create","update","remove"],"authorization":"Current local owner and application invocation; contacts do not create accounts or enterprise memberships. Original enterprise directory authority remains separate."}],"gaps":["Current host preparation, application policy and original resource authority are all required. Online Web and physical mobile preparation remain separately gated."],"hostABI":{"entryId":"keeco-personal-contacts","name":"@keeco/plugins/builtin/directory","version":"0.1.0","abi":"keeco-directory-local-v1"}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'agenda',
    revision: '2026.11.01.2',
    predecessor: '2026.11.01.1',
    item: {
      kind: 'system-app',
      name: '日程',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.2',
      artifactDigest: 'sha256:32a80a116fdfeeea02605ca59c00336e6479883c48bb99cb9f77ff3476bc0e44',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop'],
        capabilities: [
          {
            key: 'agenda',
            name: '日程',
            systemApp: 'agenda',
            role: 'native',
            operations: ['snapshot', 'createPersonalEvent', 'dismiss']
          }
        ],
        permissions: ['agenda.events.read', 'agenda.events.create'],
        presentation: {
          summary: '查看本机日程，记录带时间和时区的个人安排。',
          body: '在日程工作区查看安排，按标题、开始时间、结束时间和时区创建个人日程。新建的安排保存在本机，重新打开后仍可查看。\n\n读取和创建分别受权限声明中的“读取日程”和“创建日程”控制。关闭读取权限会阻止读取已有安排；关闭创建权限会阻止新增，已有内容不会因此删除。\n\n当前版本由桌面宿主准备。准备失败时可在此重试；宿主不可用时需要先恢复本机服务。外部日历的授权和写入不包含在本版本的本机日程能力内。',
          releaseNotes:
            '补充本机日程的使用正文、创建页面预览和权限范围。沿用现有日程功能、数据与授权；已准备的旧版本保持原执行绑定。',
          capabilityNotes: [
            {
              capabilityKey: 'agenda',
              text: '数据保存在当前本机所有者名下。读取、创建分别需要对应权限；宿主须处于可用状态。关闭访问不删除原有安排。'
            }
          ],
          media: [
            {
              url: '/app-store/agenda/2026.11.01.2/create-event.png',
              alt: '新建日程：标题、开始和结束时间、时区',
              host: 'desktop'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"agenda","revision":"2026.11.01.2","predecessor":"2026.11.01.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"日程","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop"],"capabilities":[{"key":"agenda","name":"日程","systemApp":"agenda","role":"native","operations":["snapshot","createPersonalEvent","dismiss"]}],"permissions":["agenda.events.read","agenda.events.create"],"presentation":{"summary":"查看本机日程，记录带时间和时区的个人安排。","body":"在日程工作区查看安排，按标题、开始时间、结束时间和时区创建个人日程。新建的安排保存在本机，重新打开后仍可查看。\\n\\n读取和创建分别受权限声明中的“读取日程”和“创建日程”控制。关闭读取权限会阻止读取已有安排；关闭创建权限会阻止新增，已有内容不会因此删除。\\n\\n当前版本由桌面宿主准备。准备失败时可在此重试；宿主不可用时需要先恢复本机服务。外部日历的授权和写入不包含在本版本的本机日程能力内。","releaseNotes":"补充本机日程的使用正文、创建页面预览和权限范围。沿用现有日程功能、数据与授权；已准备的旧版本保持原执行绑定。","capabilityNotes":[{"capabilityKey":"agenda","text":"数据保存在当前本机所有者名下。读取、创建分别需要对应权限；宿主须处于可用状态。关闭访问不删除原有安排。"}],"media":[{"url":"/app-store/agenda/2026.11.01.2/create-event.png","alt":"新建日程：标题、开始和结束时间、时区","host":"desktop"}]}},"implementations":[{"path":"packages/plugins/src/builtin/meeting-agenda/service.ts","symbol":"createAgendaService","operations":["snapshot","createPersonalEvent","dismiss"],"authorization":"AgendaServiceOptions.validateAccount; source ownership and provider authorization"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","External calendar write operations are not provided."],"hostABI":{"entryId":"keeco-meeting-agenda","name":"@keeco/plugins/builtin/meeting-agenda","version":"0.1.0","abi":"keeco-agenda-local-v1","operations":["snapshot","createPersonalEvent","dismiss","project"],"foundations":["personal-local-sessions"]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'agenda',
    revision: '2026.11.01.3',
    predecessor: '2026.11.01.2',
    item: {
      kind: 'system-app',
      name: '日程',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.3',
      artifactDigest: 'sha256:bf3a85d7f1251fda60463cfb90db419647e53f34667018c15a5b3b174e84ef58',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop'],
        capabilities: [
          {
            key: 'agenda',
            name: '日程',
            systemApp: 'agenda',
            role: 'native',
            operations: ['snapshot', 'createPersonalEvent', 'dismiss']
          }
        ],
        permissions: ['agenda.events.read', 'agenda.events.create'],
        presentation: {
          summary: '查看本机日程，记录带时间和时区的个人安排。',
          body: '在日程工作区查看安排，按标题、开始时间、结束时间和时区创建个人日程。新建的安排保存在本机，重新打开后仍可查看。\n\n读取和创建分别受权限声明中的“读取日程”和“创建日程”控制。关闭读取权限会阻止读取已有安排；关闭创建权限会阻止新增，已有内容不会因此删除。\n\n当前版本仅支持桌面端。暂时无法打开时，可在此重试或刷新状态。外部日历的授权和写入不包含在本版本的本机日程能力内。',
          releaseNotes:
            '完善本机日程介绍与权限范围，沿用现有日程功能和页面预览。已有日程与权限设置保持不变。',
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
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"agenda","revision":"2026.11.01.3","predecessor":"2026.11.01.2","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"日程","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop"],"capabilities":[{"key":"agenda","name":"日程","systemApp":"agenda","role":"native","operations":["snapshot","createPersonalEvent","dismiss"]}],"permissions":["agenda.events.read","agenda.events.create"],"presentation":{"summary":"查看本机日程，记录带时间和时区的个人安排。","body":"在日程工作区查看安排，按标题、开始时间、结束时间和时区创建个人日程。新建的安排保存在本机，重新打开后仍可查看。\\n\\n读取和创建分别受权限声明中的“读取日程”和“创建日程”控制。关闭读取权限会阻止读取已有安排；关闭创建权限会阻止新增，已有内容不会因此删除。\\n\\n当前版本仅支持桌面端。暂时无法打开时，可在此重试或刷新状态。外部日历的授权和写入不包含在本版本的本机日程能力内。","releaseNotes":"完善本机日程介绍与权限范围，沿用现有日程功能和页面预览。已有日程与权限设置保持不变。","capabilityNotes":[{"capabilityKey":"agenda","text":"日程保存在本机。读取、创建分别需要对应权限。关闭访问不删除原有安排。"}],"media":[{"url":"/app-store/agenda/2026.11.01.3/create-event.png","alt":"新建日程：标题、开始和结束时间、时区","host":"desktop"}]}},"implementations":[{"path":"packages/plugins/src/builtin/meeting-agenda/service.ts","symbol":"createAgendaService","operations":["snapshot","createPersonalEvent","dismiss"],"authorization":"AgendaServiceOptions.validateAccount; source ownership and provider authorization"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","External calendar write operations are not provided."],"hostABI":{"entryId":"keeco-meeting-agenda","name":"@keeco/plugins/builtin/meeting-agenda","version":"0.1.0","abi":"keeco-agenda-local-v1","operations":["snapshot","createPersonalEvent","dismiss","project"],"foundations":["personal-local-sessions"]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'agenda',
    revision: '2026.11.03.1',
    predecessor: '2026.11.01.3',
    item: {
      kind: 'system-app',
      name: '日程',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.03.1',
      artifactDigest: 'sha256:bdbc14452acc47ebede890bb2817102815a4e974a6cb21e51c503d93bf28b6f1',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop'],
        capabilities: [
          {
            key: 'agenda',
            name: '日程',
            systemApp: 'agenda',
            role: 'native',
            operations: ['snapshot', 'createPersonalEvent', 'dismiss', 'mutateEvent']
          }
        ],
        permissions: [
          'agenda.events.read',
          'agenda.events.create',
          'agenda.events.update',
          'agenda.events.delete'
        ],
        presentation: {
          summary: '查看本机日程，记录带时间和时区的个人安排。',
          body: '查看本机日程及已授权的外部日历。新建日程默认保存在本机。\n\n智能体可按独立的修改或删除权限，操作已读取的飞书日程并写回原日历；需要有效飞书授权及所选日历范围。修改可能影响参与者，结果未确认时须先核对原日程。',
          releaseNotes: '接通已授权飞书日程的原生修改与删除，保留原任务回执及结果未确认状态。',
          capabilityNotes: [
            {
              capabilityKey: 'agenda',
              text: '读取、新建、修改和删除权限分别生效。外部修改与删除写回原日历；本机新建不会发送邀请。'
            }
          ],
          media: [
            {
              url: '/app-store/agenda/2026.11.01.3/create-event.png',
              alt: '新建日程：标题、开始和结束时间、时区',
              host: 'desktop'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"agenda","revision":"2026.11.03.1","predecessor":"2026.11.01.3","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"日程","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop"],"capabilities":[{"key":"agenda","name":"日程","systemApp":"agenda","role":"native","operations":["snapshot","createPersonalEvent","dismiss","mutateEvent"]}],"permissions":["agenda.events.read","agenda.events.create","agenda.events.update","agenda.events.delete"],"presentation":{"summary":"查看本机日程，记录带时间和时区的个人安排。","body":"查看本机日程及已授权的外部日历。新建日程默认保存在本机。\\n\\n智能体可按独立的修改或删除权限，操作已读取的飞书日程并写回原日历；需要有效飞书授权及所选日历范围。修改可能影响参与者，结果未确认时须先核对原日程。","releaseNotes":"接通已授权飞书日程的原生修改与删除，保留原任务回执及结果未确认状态。","capabilityNotes":[{"capabilityKey":"agenda","text":"读取、新建、修改和删除权限分别生效。外部修改与删除写回原日历；本机新建不会发送邀请。"}],"media":[{"url":"/app-store/agenda/2026.11.01.3/create-event.png","alt":"新建日程：标题、开始和结束时间、时区","host":"desktop"}]}},"implementations":[{"path":"packages/plugins/src/builtin/meeting-agenda/service.ts","symbol":"createAgendaService","operations":["snapshot","createPersonalEvent","dismiss"],"authorization":"AgendaServiceOptions.validateAccount; source ownership and provider authorization"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","External calendar write operations are not provided."],"hostABI":{"entryId":"keeco-meeting-agenda","name":"@keeco/plugins/builtin/meeting-agenda","version":"0.1.0","abi":"keeco-agenda-local-v1","operations":["snapshot","createPersonalEvent","dismiss","project"],"foundations":["personal-local-sessions"]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'agenda',
    revision: '2026.11.03.2',
    predecessor: '2026.11.03.1',
    item: {
      kind: 'system-app',
      name: '日程',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.03.2',
      artifactDigest: 'sha256:f113f24224201de4086b723606c6073e9ef36ce67a6479ccdc59e735785568ed',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop'],
        capabilities: [
          {
            key: 'agenda',
            name: '日程',
            systemApp: 'agenda',
            role: 'native',
            operations: ['snapshot', 'createPersonalEvent', 'dismiss', 'mutateEvent']
          }
        ],
        permissions: [
          'agenda.events.read',
          'agenda.events.create',
          'agenda.events.update',
          'agenda.events.delete'
        ],
        presentation: {
          summary: '查看本机日程，记录带时间和时区的个人安排。',
          body: '查看本机日程及已授权的外部日历。新建日程默认保存在本机。\n\n智能体可按独立的修改或删除权限，操作已读取的飞书日程并写回原日历；需要有效飞书授权及所选日历范围。修改可能影响参与者，结果未确认时须先核对原日程。',
          releaseNotes: '接通已授权飞书日程的原生修改与删除，保留原任务回执及结果未确认状态。',
          capabilityNotes: [
            {
              capabilityKey: 'agenda',
              text: '读取、新建、修改和删除权限分别生效。外部修改与删除写回原日历；本机新建不会发送邀请。'
            }
          ],
          media: [
            {
              url: '/app-store/agenda/2026.11.01.3/create-event.png',
              alt: '新建日程：标题、开始和结束时间、时区',
              host: 'desktop'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"agenda","revision":"2026.11.03.2","predecessor":"2026.11.03.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"日程","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop"],"capabilities":[{"key":"agenda","name":"日程","systemApp":"agenda","role":"native","operations":["snapshot","createPersonalEvent","dismiss","mutateEvent"]}],"permissions":["agenda.events.read","agenda.events.create","agenda.events.update","agenda.events.delete"],"presentation":{"summary":"查看本机日程，记录带时间和时区的个人安排。","body":"查看本机日程及已授权的外部日历。新建日程默认保存在本机。\\n\\n智能体可按独立的修改或删除权限，操作已读取的飞书日程并写回原日历；需要有效飞书授权及所选日历范围。修改可能影响参与者，结果未确认时须先核对原日程。","releaseNotes":"接通已授权飞书日程的原生修改与删除，保留原任务回执及结果未确认状态。","capabilityNotes":[{"capabilityKey":"agenda","text":"读取、新建、修改和删除权限分别生效。外部修改与删除写回原日历；本机新建不会发送邀请。"}],"media":[{"url":"/app-store/agenda/2026.11.01.3/create-event.png","alt":"新建日程：标题、开始和结束时间、时区","host":"desktop"}]}},"implementations":[{"path":"packages/plugins/src/builtin/meeting-agenda/service.ts","symbol":"createAgendaService","operations":["snapshot","createPersonalEvent","dismiss"],"authorization":"AgendaServiceOptions.validateAccount; source ownership and provider authorization"},{"path":"apps/api/src/local-feishu-agenda.ts","symbol":"localFeishuAgenda","operations":["update-event","delete-event"],"authorization":"Original native Run dispatch, immutable installed source, domain permissions, user credential and resource fences"}],"gaps":["External writes require the native agent dispatch; human HTTP writes and external event creation are not mounted.","Web and mobile external calendar hosts are not mounted."],"hostABI":{"entryId":"keeco-meeting-agenda","name":"@keeco/plugins/builtin/meeting-agenda","version":"0.1.0","abi":"keeco-agenda-local-v1","operations":["snapshot","createPersonalEvent","dismiss","project","mutateEvent"],"foundations":["personal-local-sessions"]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'agenda',
    revision: '2026.11.05.1',
    predecessor: '2026.11.03.2',
    item: {
      kind: 'system-app',
      name: '日程',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.05.1',
      artifactDigest: 'sha256:dd5661eb1ba2d74069244ef8f2089ffb7785a50a641ba26e242e8f3eeaa995f9',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'mobile'],
        capabilities: [
          {
            key: 'agenda',
            name: '日程',
            systemApp: 'agenda',
            role: 'native',
            operations: ['snapshot', 'createPersonalEvent', 'dismiss', 'mutateEvent']
          }
        ],
        permissions: [
          'agenda.events.read',
          'agenda.events.create',
          'agenda.events.update',
          'agenda.events.delete'
        ],
        presentation: {
          summary: '查看本机日程，记录带时间和时区的个人安排。',
          body: '查看本机日程及已授权的外部日历。新建日程默认保存在本机。\n\n智能体可按独立的修改或删除权限，操作已读取的飞书日程并写回原日历；需要有效飞书授权及所选日历范围。修改可能影响参与者，结果未确认时须先核对原日程。',
          releaseNotes: '接通已授权飞书日程的原生修改与删除，保留原任务回执及结果未确认状态。',
          capabilityNotes: [
            {
              capabilityKey: 'agenda',
              text: '读取、新建、修改和删除权限分别生效。外部修改与删除写回原日历；本机新建不会发送邀请。'
            }
          ],
          media: [
            {
              url: '/app-store/agenda/2026.11.01.3/create-event.png',
              alt: '新建日程：标题、开始和结束时间、时区',
              host: 'desktop'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"agenda","revision":"2026.11.05.1","predecessor":"2026.11.03.2","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"日程","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","mobile"],"capabilities":[{"key":"agenda","name":"日程","systemApp":"agenda","role":"native","operations":["snapshot","createPersonalEvent","dismiss","mutateEvent"]}],"permissions":["agenda.events.read","agenda.events.create","agenda.events.update","agenda.events.delete"],"presentation":{"summary":"查看本机日程，记录带时间和时区的个人安排。","body":"查看本机日程及已授权的外部日历。新建日程默认保存在本机。\\n\\n智能体可按独立的修改或删除权限，操作已读取的飞书日程并写回原日历；需要有效飞书授权及所选日历范围。修改可能影响参与者，结果未确认时须先核对原日程。","releaseNotes":"接通已授权飞书日程的原生修改与删除，保留原任务回执及结果未确认状态。","capabilityNotes":[{"capabilityKey":"agenda","text":"读取、新建、修改和删除权限分别生效。外部修改与删除写回原日历；本机新建不会发送邀请。"}],"media":[{"url":"/app-store/agenda/2026.11.01.3/create-event.png","alt":"新建日程：标题、开始和结束时间、时区","host":"desktop"}]}},"implementations":[{"path":"packages/plugins/src/builtin/meeting-agenda/service.ts","symbol":"createAgendaService","operations":["snapshot","createPersonalEvent","dismiss"],"authorization":"AgendaServiceOptions.validateAccount; source ownership and provider authorization"},{"path":"apps/api/src/local-feishu-agenda.ts","symbol":"localFeishuAgenda","operations":["update-event","delete-event"],"authorization":"Original native Run dispatch, immutable installed source, domain permissions, user credential and resource fences"},{"path":"apps/mobile/host/trusted-personal-entries.ts","symbol":"openTrustedPersonalApplications","operations":["list","create","update","remove"],"authorization":"Trusted local owner, current installed revision, application policy and atomic commit guards; personal content remains local."}],"gaps":["External writes require the native agent dispatch; human HTTP writes and external event creation are not mounted.","Web and mobile external calendar hosts are not mounted."],"hostABI":{"entryId":"keeco-meeting-agenda","name":"@keeco/plugins/builtin/meeting-agenda","version":"0.1.0","abi":"keeco-agenda-local-v1","operations":["snapshot","createPersonalEvent","dismiss","project","mutateEvent"],"foundations":["personal-local-sessions"]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'directory',
    revision: '2026.11.05.1',
    predecessor: '2026.11.01.2',
    item: {
      kind: 'system-app',
      name: '成员与通讯录',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.05.1',
      artifactDigest: 'sha256:f208103f8cc1cff0345b9d91c2bb752b75e8604f0d05ab82ef15d8c744e41294',
      manifest: {
        schemaVersion: 1,
        hosts: ['web', 'desktop', 'mobile'],
        capabilities: [
          {
            key: 'directory',
            name: '成员与通讯录',
            systemApp: 'directory',
            role: 'native',
            operations: ['searchPeople', 'searchTeams', 'list', 'create', 'update', 'remove']
          }
        ],
        permissions: ['directory.read', 'directory.create', 'directory.update', 'directory.delete']
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"directory","revision":"2026.11.05.1","predecessor":"2026.11.01.2","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"成员与通讯录","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["web","desktop","mobile"],"capabilities":[{"key":"directory","name":"成员与通讯录","systemApp":"directory","role":"native","operations":["searchPeople","searchTeams","list","create","update","remove"]}],"permissions":["directory.read","directory.create","directory.update","directory.delete"]},"implementations":[{"path":"packages/plugins/src/builtin/directory/service.ts","symbol":"DirectoryService","operations":["searchPeople","searchTeams"],"authorization":"CapabilityPermissionPort authorized enterprise contexts"},{"path":"packages/plugins/src/builtin/directory/personal.ts","symbol":"PersonalContacts","operations":["list","create","update","remove"],"authorization":"Current local owner and application invocation; contacts do not create accounts or enterprise memberships. Original enterprise directory authority remains separate."},{"path":"apps/mobile/host/trusted-personal-entries.ts","symbol":"openTrustedPersonalApplications","operations":["list","create","update","remove"],"authorization":"Trusted local owner, current installed revision, application policy and atomic commit guards; personal content remains local."}],"gaps":["Current host preparation, application policy and original resource authority are all required. Online Web and physical mobile preparation remain separately gated."],"hostABI":{"entryId":"keeco-personal-contacts","name":"@keeco/plugins/builtin/directory","version":"0.1.0","abi":"keeco-directory-local-v1"}}'
  }
];
export function personalApplicationDescriptions(
  key: 'directory' | 'agenda' | 'notifications'
): AppStoreSourceInput[] {
  return structuredClone(retained.filter((r) => r.sourceKey === key)) as AppStoreSourceInput[];
}
export function personalApplicationDescription(
  key: 'directory' | 'agenda' | 'notifications'
): AppStoreSourceInput {
  return personalApplicationDescriptions(key).at(-1)!;
}
