import { descriptionDigest, type AppStoreSourceInput } from '@keeco/app-store/portable';
// Immutable released source bytes shared by Node and the trusted mobile host.
const retained = [
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'todos',
    revision: '2026.10.31.1',
    predecessor: null,
    item: {
      kind: 'system-app',
      name: '待办',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.10.31.1',
      artifactDigest: 'sha256:51e14f2b32e15e3987771ce77cc9c391931ce24142b1e4ae0c97193cae3c1b45',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'web'],
        capabilities: [
          {
            key: 'todos',
            name: '待办',
            systemApp: 'todos',
            role: 'native',
            operations: ['list', 'create', 'update']
          }
        ],
        permissions: []
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"todos","revision":"2026.10.31.1","predecessor":null,"contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"待办","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","web"],"capabilities":[{"key":"todos","name":"待办","systemApp":"todos","role":"native","operations":["list","create","update"]}],"permissions":[]},"implementations":[{"path":"apps/api/src/personal-todos.ts","symbol":"PersonalTodos","operations":["list","create","update"],"authorization":"registerPersonalTodoRoutes resolves the authenticated personal subject"}],"gaps":["System-app permission unification and actual host preparation are pending; this declaration grants no rights.","External tasks and retired WorkItem tracking are not provided."]}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'todos',
    revision: '2026.11.01.1',
    predecessor: '2026.10.31.1',
    item: {
      kind: 'system-app',
      name: '待办',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.1',
      artifactDigest: 'sha256:3a142de26d63008e9e9b03c456e4e43bf069c96cf049f7bd6741dd75212f3a03',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop'],
        capabilities: [
          {
            key: 'todos',
            name: '待办',
            systemApp: 'todos',
            role: 'native',
            operations: ['list', 'create', 'update']
          }
        ],
        permissions: ['todos.read', 'todos.create', 'todos.update'],
        presentation: {
          summary: '记录个人待办，修改标题并跟踪完成状态。',
          body: '待办保存在本机。可以新建待办、修改标题、标记完成或恢复为未完成；重新打开后保留已有内容。\n\n读取、新建与更新分别受权限声明控制。更新权限包含修改标题和完成状态；关闭权限会阻止对应操作，不删除已有内容。会话中的待答复与审批继续归属原会话。\n\n当前版本支持桌面端个人待办，不提供删除和外部任务同步。原生智能体每次调用仍需声明权限并通过任务授权。',
          releaseNotes:
            '支持从应用商店直接打开现有待办视图，新增应用级读取、新建与更新权限，保留已有待办与重试记录。原生智能体沿用真实任务声明和调用授权。',
          capabilityNotes: [
            {
              capabilityKey: 'todos',
              text: '读取本机个人待办；新建待办；更新标题与完成状态。三项权限独立生效，不包含删除、外部任务或会话审批。'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"todos","revision":"2026.11.01.1","predecessor":"2026.10.31.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"待办","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop"],"capabilities":[{"key":"todos","name":"待办","systemApp":"todos","role":"native","operations":["list","create","update"]}],"permissions":["todos.read","todos.create","todos.update"],"presentation":{"summary":"记录个人待办，修改标题并跟踪完成状态。","body":"待办保存在本机。可以新建待办、修改标题、标记完成或恢复为未完成；重新打开后保留已有内容。\\n\\n读取、新建与更新分别受权限声明控制。更新权限包含修改标题和完成状态；关闭权限会阻止对应操作，不删除已有内容。会话中的待答复与审批继续归属原会话。\\n\\n当前版本支持桌面端个人待办，不提供删除和外部任务同步。原生智能体每次调用仍需声明权限并通过任务授权。","releaseNotes":"支持从应用商店直接打开现有待办视图，新增应用级读取、新建与更新权限，保留已有待办与重试记录。原生智能体沿用真实任务声明和调用授权。","capabilityNotes":[{"capabilityKey":"todos","text":"读取本机个人待办；新建待办；更新标题与完成状态。三项权限独立生效，不包含删除、外部任务或会话审批。"}]}},"implementations":[{"path":"packages/plugins/src/builtin/personal-todos/service.ts","symbol":"PersonalTodos","operations":["list","create","update"],"authorization":"Trusted local owner, application policy, native declaration and dispatch evidence, installation and policy commit guards"}],"gaps":["No delete, external tasks, or Web host preparation. Unsupported execution principals are refused."],"hostABI":{"entryId":"keeco-personal-todos","name":"@keeco/plugins/builtin/personal-todos","version":"0.1.0","abi":"keeco-todos-local-v1","operations":["list","create","update"],"foundations":[]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'todos',
    revision: '2026.11.01.2',
    predecessor: '2026.11.01.1',
    item: {
      kind: 'system-app',
      name: '待办',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.01.2',
      artifactDigest: 'sha256:2bd808738a13a2395e60798c1bb3bab0557d5883e9dd7b4da68644de9b2db1ab',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'mobile'],
        capabilities: [
          {
            key: 'todos',
            name: '待办',
            systemApp: 'todos',
            role: 'native',
            operations: ['list', 'create', 'update']
          }
        ],
        permissions: ['todos.read', 'todos.create', 'todos.update'],
        presentation: {
          summary: '记录个人待办，修改标题并跟踪完成状态。',
          body: '待办保存在本机。可以新建待办、修改标题、标记完成或恢复为未完成；重新打开后保留已有内容。\n\n读取、新建与更新分别受权限声明控制。更新权限包含修改标题和完成状态；关闭权限会阻止对应操作，不删除已有内容。会话中的待答复与审批继续归属原会话。\n\n需要本机待办宿主可用，不提供删除和外部任务同步。原生智能体每次调用仍需声明权限并通过任务授权。',
          releaseNotes:
            '完善本机待办的准备与恢复，保留已有内容、重试记录和权限设置。读取、新建与更新继续受权限声明控制。',
          capabilityNotes: [
            {
              capabilityKey: 'todos',
              text: '读取本机个人待办；新建待办；更新标题与完成状态。三项权限独立生效，不包含删除、外部任务或会话审批。'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"todos","revision":"2026.11.01.2","predecessor":"2026.11.01.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"待办","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","mobile"],"capabilities":[{"key":"todos","name":"待办","systemApp":"todos","role":"native","operations":["list","create","update"]}],"permissions":["todos.read","todos.create","todos.update"],"presentation":{"summary":"记录个人待办，修改标题并跟踪完成状态。","body":"待办保存在本机。可以新建待办、修改标题、标记完成或恢复为未完成；重新打开后保留已有内容。\\n\\n读取、新建与更新分别受权限声明控制。更新权限包含修改标题和完成状态；关闭权限会阻止对应操作，不删除已有内容。会话中的待答复与审批继续归属原会话。\\n\\n需要本机待办宿主可用，不提供删除和外部任务同步。原生智能体每次调用仍需声明权限并通过任务授权。","releaseNotes":"完善本机待办的准备与恢复，保留已有内容、重试记录和权限设置。读取、新建与更新继续受权限声明控制。","capabilityNotes":[{"capabilityKey":"todos","text":"读取本机个人待办；新建待办；更新标题与完成状态。三项权限独立生效，不包含删除、外部任务或会话审批。"}]}},"implementations":[{"path":"packages/plugins/src/builtin/personal-todos/service.ts","symbol":"PersonalTodos","operations":["list","create","update"],"authorization":"Trusted local owner, application policy, native declaration and dispatch evidence, installation and policy commit guards"}],"gaps":["No delete, external tasks, or Web host preparation. Mobile platform bridge integration is not provided by this Node host-profile adapter. Unsupported execution principals are refused."],"hostABI":{"entryId":"keeco-personal-todos","name":"@keeco/plugins/builtin/personal-todos","version":"0.1.0","abi":"keeco-todos-local-v1","operations":["list","create","update"],"foundations":[]}}'
  },
  {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'todos',
    revision: '2026.11.05.1',
    predecessor: '2026.11.01.2',
    item: {
      kind: 'system-app',
      name: '待办',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: '2026.11.05.1',
      artifactDigest: 'sha256:74c50ac60ed9d7bf582a1149507ed2fa07193b091051ffd2ccbf1d27afc572cd',
      manifest: {
        schemaVersion: 1,
        hosts: ['desktop', 'mobile'],
        capabilities: [
          {
            key: 'todos',
            name: '待办',
            systemApp: 'todos',
            role: 'native',
            operations: ['list', 'create', 'update']
          }
        ],
        permissions: ['todos.read', 'todos.create', 'todos.update', 'todos.delete'],
        presentation: {
          summary: '管理待办、时间、子待办与关联内容。',
          body: '待办保存在当前数据所有者的存储中。可记录描述、时间、优先级、标签、关联人员、子待办和资料链接，查看活动与评论。完成重复待办会生成下一次。关联人员不分享内容，关联日程不改变日程权限。删除需要独立权限；关联日程与资料保留。',
          releaseNotes: '新增结构化待办、详情与筛选、重复实例及独立删除权限。',
          capabilityNotes: [
            {
              capabilityKey: 'todos',
              text: '读取、新建、更新与删除分别受权限声明控制；不授予外部任务、资料访问或人员通知权限。'
            }
          ]
        }
      }
    },
    artifact:
      '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"todos","revision":"2026.11.05.1","predecessor":"2026.11.01.2","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"待办","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","mobile"],"capabilities":[{"key":"todos","name":"待办","systemApp":"todos","role":"native","operations":["list","create","update"]}],"permissions":["todos.read","todos.create","todos.update","todos.delete"],"presentation":{"summary":"管理待办、时间、子待办与关联内容。","body":"待办保存在当前数据所有者的存储中。可记录描述、时间、优先级、标签、关联人员、子待办和资料链接，查看活动与评论。完成重复待办会生成下一次。关联人员不分享内容，关联日程不改变日程权限。删除需要独立权限；关联日程与资料保留。","releaseNotes":"新增结构化待办、详情与筛选、重复实例及独立删除权限。","capabilityNotes":[{"capabilityKey":"todos","text":"读取、新建、更新与删除分别受权限声明控制；不授予外部任务、资料访问或人员通知权限。"}]}},"implementations":[{"path":"packages/plugins/src/builtin/personal-todos/service.ts","symbol":"PersonalTodos","operations":["list","create","update"],"authorization":"Trusted local owner, application policy, native declaration and dispatch evidence, installation and policy commit guards"}],"gaps":["External task writeback and cross-owner assignment require separately admitted providers; association alone grants no access."],"hostABI":{"entryId":"keeco-personal-todos","name":"@keeco/plugins/builtin/personal-todos","version":"0.1.0","abi":"keeco-todos-local-v1","operations":["list","create","update"],"foundations":[]}}'
  }
];

// This artifact was distributed on dev under the already published November 8 label.
// Its exact bytes remain evidence for existing bindings; new publications use the corrected revision.
const sharedTodos: AppStoreSourceInput = {
  sourceIdentity: 'keeco.native-descriptions',
  sourceKey: 'todos',
  revision: '2026.11.08.1',
  predecessor: '2026.11.05.1',
  item: {
    kind: 'system-app',
    name: '待办',
    summary: '',
    publisherName: 'KeeCo',
    visibility: 'owner'
  },
  version: {
    label: '2026.11.08.1',
    artifactDigest: 'sha256:7c1f79a27ada536c1b52fe741089964e2ba39cc0d3488c7dba58a8ff73cbfce2',
    manifest: {
      schemaVersion: 1,
      hosts: ['desktop', 'mobile', 'web'],
      capabilities: [
        {
          key: 'todos',
          name: '待办',
          systemApp: 'todos',
          role: 'native',
          operations: ['list', 'create', 'update']
        }
      ],
      permissions: ['todos.read', 'todos.create', 'todos.update', 'todos.delete'],
      presentation: {
        summary: '管理待办、时间、子待办与关联内容。',
        body: '待办保存在当前数据所有者的存储中。可记录描述、时间、优先级、标签、关联人员、子待办和资料链接，查看活动与评论。完成重复待办会生成下一次。关联人员不分享内容，关联日程不改变日程权限。删除需要独立权限；关联日程与资料保留。',
        releaseNotes: '支持 Web 账号待办。设备待办与账号待办分别保存在各自的数据存储中。',
        capabilityNotes: [
          {
            capabilityKey: 'todos',
            text: '读取、新建、更新与删除分别受权限声明控制；不授予外部任务、资料访问或人员通知权限。'
          }
        ]
      }
    }
  },
  artifact:
    '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"todos","revision":"2026.11.08.1","predecessor":"2026.11.05.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"待办","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","mobile","web"],"capabilities":[{"key":"todos","name":"待办","systemApp":"todos","role":"native","operations":["list","create","update"]}],"permissions":["todos.read","todos.create","todos.update","todos.delete"],"presentation":{"summary":"管理待办、时间、子待办与关联内容。","body":"待办保存在当前数据所有者的存储中。可记录描述、时间、优先级、标签、关联人员、子待办和资料链接，查看活动与评论。完成重复待办会生成下一次。关联人员不分享内容，关联日程不改变日程权限。删除需要独立权限；关联日程与资料保留。","releaseNotes":"支持 Web 账号待办。设备待办与账号待办分别保存在各自的数据存储中。","capabilityNotes":[{"capabilityKey":"todos","text":"读取、新建、更新与删除分别受权限声明控制；不授予外部任务、资料访问或人员通知权限。"}]}},"implementations":[{"path":"packages/plugins/src/builtin/personal-todos/service.ts","symbol":"PersonalTodos","operations":["list","create","update"],"authorization":"Trusted local owner, application policy, native declaration and dispatch evidence, installation and policy commit guards"},{"path":"packages/plugins/src/builtin/personal-todos/service.ts","symbol":"PersonalTodos.postgres","operations":["list","create","update"],"authorization":"Authenticated initiating account, native call and approval, original installed revision and account capability at commit."},{"path":"packages/plugins/src/builtin/personal-todos/sharing.ts","symbol":"InternalTodos","operations":["list","get","create","update","delete","share"],"authorization":"Authenticated human or paired account device, live account application policy, original owner and active resource membership with installation and resource guards in the original transaction."}],"gaps":["External task writeback and cross-owner assignment require separately admitted providers; association alone grants no access."],"hostABI":{"entryId":"keeco-personal-todos","name":"@keeco/plugins/builtin/personal-todos","version":"0.1.0","abi":"keeco-todos-local-v1","operations":["list","create","update"],"foundations":[]},"webHostABI":{"entryId":"keeco-personal-todos","name":"@keeco/plugins/builtin/personal-todos","version":"0.1.0","abi":"keeco-todos-account-pg-v1","operations":["list","get","create","update","delete","share"],"foundations":[]}}'
};

export function previouslyPublishedTodoSharing(): AppStoreSourceInput {
  return structuredClone(sharedTodos);
}

const november8: AppStoreSourceInput = {
  ...sharedTodos,
  version: {
    ...sharedTodos.version,
    artifactDigest: 'sha256:3a9d1912a97cd6ba36cdbb09aa9410464175313c77daddd05fe114dbec7ef200'
  },
  artifact:
    '{"format":"keeco-native-description","schemaVersion":1,"sourceIdentity":"keeco.native-descriptions","sourceKey":"todos","revision":"2026.11.08.1","predecessor":"2026.11.05.1","contentKind":"data-only","implementationCodeHashed":false,"signature":false,"runtimeHealth":false,"permissionIntegration":"pending","hostPreparation":"pending","item":{"kind":"system-app","name":"待办","summary":"","publisherName":"KeeCo","visibility":"owner"},"manifest":{"schemaVersion":1,"hosts":["desktop","mobile","web"],"capabilities":[{"key":"todos","name":"待办","systemApp":"todos","role":"native","operations":["list","create","update"]}],"permissions":["todos.read","todos.create","todos.update","todos.delete"],"presentation":{"summary":"管理待办、时间、子待办与关联内容。","body":"待办保存在当前数据所有者的存储中。可记录描述、时间、优先级、标签、关联人员、子待办和资料链接，查看活动与评论。完成重复待办会生成下一次。关联人员不分享内容，关联日程不改变日程权限。删除需要独立权限；关联日程与资料保留。","releaseNotes":"支持 Web 账号待办。设备待办与账号待办分别保存在各自的数据存储中。","capabilityNotes":[{"capabilityKey":"todos","text":"读取、新建、更新与删除分别受权限声明控制；不授予外部任务、资料访问或人员通知权限。"}]}},"implementations":[{"path":"packages/plugins/src/builtin/personal-todos/service.ts","symbol":"PersonalTodos","operations":["list","create","update"],"authorization":"Trusted local owner, application policy, native declaration and dispatch evidence, installation and policy commit guards"},{"path":"packages/plugins/src/builtin/personal-todos/service.ts","symbol":"PersonalTodos.postgres","operations":["list","create","update"],"authorization":"Authenticated initiating account, native call and approval, original installed revision and account capability at commit."}],"gaps":["External task writeback and cross-owner assignment require separately admitted providers; association alone grants no access."],"hostABI":{"entryId":"keeco-personal-todos","name":"@keeco/plugins/builtin/personal-todos","version":"0.1.0","abi":"keeco-todos-local-v1","operations":["list","create","update"],"foundations":[]},"webHostABI":{"entryId":"keeco-personal-todos","name":"@keeco/plugins/builtin/personal-todos","version":"0.1.0","abi":"keeco-todos-account-pg-v1","operations":["list","create","update"],"foundations":[]}}'
};

const revision = '2026.11.11.1';
const artifact = JSON.stringify({
  ...JSON.parse(sharedTodos.artifact),
  revision,
  predecessor: november8.revision
});
const current: AppStoreSourceInput = {
  ...sharedTodos,
  revision,
  predecessor: november8.revision,
  version: { ...sharedTodos.version, label: revision, artifactDigest: descriptionDigest(artifact) },
  artifact
};

export function todoApplicationDescriptions(): AppStoreSourceInput[] {
  return structuredClone([...retained, november8, current]) as AppStoreSourceInput[];
}
export function todoApplicationDescription(): AppStoreSourceInput {
  return structuredClone(current);
}
