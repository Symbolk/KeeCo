function doc(id, label, options = {}) {
  return { id, label, ...options };
}

function centerDoc(id, label, navigationKey, route) {
  return doc(id, label, { navigationKey, routes: [route], source: 'center' });
}

function tenantDoc(id, label, navigationKey, route) {
  return doc(id, label, { navigationKey, routes: [route], source: 'tenant' });
}

function appDoc(id, label, routes, sourceRoutesOrOptions, maybeOptions) {
  const hasArraySource = Array.isArray(sourceRoutesOrOptions);
  const sourceRoutes = hasArraySource ? sourceRoutesOrOptions : routes;
  const options = hasArraySource ? maybeOptions || {} : sourceRoutesOrOptions || {};
  return doc(id, label, { routes, source: 'app', sourceRoutes, ...options });
}

function codingAgentToolDoc(id, label, section) {
  return appDoc(id, label, [`/maas/coding-agent?section=${section}`], ['/maas/coding-agent']);
}

const sections = [
  {
    key: 'platform',
    label: '中心管理台',
    startDocId: 'platform/index',
    groups: [
      {
        key: 'start',
        label: '开始',
        collapsed: false,
        items: [doc('platform/index', '中心管理台文档')]
      },
      {
        key: 'workbench',
        label: '运营工作台',
        collapsed: false,
        items: [
          centerDoc('platform/workbench/overview', '总览驾驶舱', 'overview', '/center'),
          centerDoc('platform/workbench/risks', '风险与待办', 'risks', '/center/risks'),
          centerDoc(
            'platform/workbench/workspaces',
            '租户 / 工作区',
            'tenants',
            '/center/workspaces'
          )
        ]
      },
      {
        key: 'ai-resources',
        label: 'AI 资源供给',
        items: [
          centerDoc(
            'platform/ai-resources/model-specs',
            '标准模型资产',
            'model-specs',
            '/center/model-specs'
          )
        ]
      },
      {
        key: 'operations',
        label: '运行与运维',
        items: [
          centerDoc(
            'platform/operations/instances',
            '实例与运行时',
            'instances',
            '/center/instances'
          ),
          centerDoc(
            'platform/operations/sandboxes',
            'Sandbox 治理',
            'sandboxes',
            '/center/sandboxes'
          ),
          centerDoc('platform/operations/capacity', '容量与调度', 'capacity', '/center/capacity'),
          centerDoc(
            'platform/operations/observability',
            '可观测与告警',
            'observability',
            '/center/observability'
          ),
          centerDoc(
            'platform/operations/runtime-events',
            '运行事件追踪',
            'runtime-events',
            '/center/runtime-events'
          )
        ]
      },
      {
        key: 'cost-governance',
        label: '成本与治理',
        items: [centerDoc('platform/governance/usage', '平台用量分析', 'usage', '/center/usage')]
      },
      {
        key: 'security-audit',
        label: '安全与审计',
        items: [centerDoc('platform/security/audit', '平台审计', 'audit', '/center/audit')]
      },
      {
        key: 'platform-settings',
        label: '平台设置',
        items: [
          centerDoc('platform/settings/branding', '品牌管理', 'branding', '/center/branding'),
          centerDoc(
            'platform/settings/login-hosts',
            '登录 Host',
            'login-hosts',
            '/center/login-hosts'
          ),
          doc('platform/settings/feishu-app', '飞书应用参数', {
            productRoute: '/center/login-hosts'
          }),
          doc('platform/settings/feishu-login-runbook', '飞书登录接入', {
            productRoute: '/center/login-hosts'
          }),
          doc('platform/messaging-channel-ingress-v1', '消息渠道接入 v1'),
          doc('platform/messaging-channel-ingress-v2', '消息渠道接入 v2')
        ]
      },
      {
        key: 'changelog',
        label: '更新日志',
        collapsed: false,
        link: doc('platform/changelog/index', '中心管理台更新日志'),
        items: [
          doc('platform/changelog/2026-08-03', '2026-08-03 智能体数据化受控输入门禁'),
          doc('platform/changelog/2026-07-29', '2026-07-29 TL-Claw / ArtifactTrace 数据化'),
          doc('platform/changelog/2026-07-11', '2026-07-11 文档站分端')
        ]
      }
    ]
  },
  {
    key: 'admin',
    label: '工作区管理台',
    startDocId: 'admin/index',
    groups: [
      {
        key: 'start',
        label: '开始',
        collapsed: false,
        items: [doc('admin/index', '工作区管理台文档')]
      },
      {
        key: 'workbench',
        label: '运营工作台',
        collapsed: false,
        items: [
          tenantDoc('admin/workbench/overview', '总览驾驶舱', 'overview', '/tenant?tid=:tenantId'),
          tenantDoc('admin/workbench/risks', '风险与待办', 'risks', '/tenant/risks?tid=:tenantId')
        ]
      },
      {
        key: 'ai-resources',
        label: 'AI 资源供给',
        items: [
          tenantDoc(
            'admin/ai-resources/endpoints',
            'API 网关路由',
            'endpoints',
            '/tenant/endpoints?tid=:tenantId'
          ),
          tenantDoc(
            'admin/ai-resources/models',
            '模型目录',
            'models',
            '/tenant/models?tid=:tenantId'
          ),
          tenantDoc(
            'admin/ai-resources/gateway-security',
            '网关安全策略',
            'gateway-security',
            '/tenant/gateway-security?tid=:tenantId'
          ),
          tenantDoc(
            'admin/ai-resources/traces',
            '链路追踪',
            'traces',
            '/tenant/traces?tid=:tenantId'
          ),
          tenantDoc(
            'admin/ai-resources/speech-recognition',
            '语音识别',
            'speech-recognition',
            '/tenant/speech-recognition?tid=:tenantId'
          )
        ]
      },
      {
        key: 'public-infrastructure',
        label: '公共基础设施',
        items: [
          tenantDoc('admin/infrastructure/tags', '全局标签', 'tags', '/tenant/tags?tid=:tenantId')
        ]
      },
      {
        key: 'agent-apps',
        label: '智能体和应用',
        items: [
          tenantDoc(
            'admin/agent-apps/agent-center',
            '智能体管理',
            'agent-center',
            '/tenant/agent?tid=:tenantId'
          ),
          tenantDoc(
            'admin/agent-apps/workflows',
            '工作流管理',
            'workflows',
            '/tenant/workflows?tid=:tenantId'
          ),
          tenantDoc(
            'admin/agent-apps/agent-runtime-observability',
            '运行监控',
            'agent-runtime-observability',
            '/tenant/agent/observability?tid=:tenantId'
          ),
          tenantDoc(
            'admin/agent-apps/plugins',
            '插件管理',
            'plugins',
            '/tenant/plugins?tid=:tenantId'
          ),
          doc('plugins/README', '插件生态开发指南'),
          doc('plugins/runtime-modes', '插件运行模式'),
          doc('plugins/runtime-build', '插件运行时构建'),
          doc('plugins/host-callbacks', 'Host 回调 API'),
          tenantDoc(
            'admin/agent-apps/skills',
            '技能管理',
            'skills',
            '/tenant/skills?tid=:tenantId'
          ),
          tenantDoc(
            'admin/agent-apps/websearch',
            'WebSearch 策略',
            'websearch',
            '/tenant/websearch?tid=:tenantId'
          ),
          doc('admin/agent-apps/runtime-policy', '智能体运行策略', {
            routes: ['/tenant/runtime-policy?tid=:tenantId'],
            source: 'admin-routes',
            sourceRoutes: ['runtime-policy']
          })
        ]
      },
      {
        key: 'organization',
        label: '组织与访问',
        items: [
          tenantDoc('admin/organization/users', '用户管理', 'users', '/tenant/users?tid=:tenantId'),
          tenantDoc(
            'admin/organization/login-events',
            '登录记录',
            'login-events',
            '/tenant/login-events?tid=:tenantId'
          ),
          tenantDoc(
            'admin/organization/teams',
            '团队与成员',
            'teams',
            '/tenant/teams?tid=:tenantId'
          ),
          tenantDoc(
            'admin/organization/enterprise-integration',
            '企业集成',
            'enterprise-integration',
            '/tenant/enterprise-integration?tid=:tenantId'
          ),
          tenantDoc(
            'admin/organization/default-password',
            '默认初始密码',
            'default-password',
            '/tenant/default-password?tid=:tenantId'
          )
        ]
      },
      {
        key: 'operations',
        label: '运行与运维',
        items: [
          tenantDoc(
            'admin/operations/instances',
            '实例与运行时',
            'instances',
            '/tenant/instances?tid=:tenantId'
          ),
          tenantDoc(
            'admin/operations/sandboxes',
            'Sandbox 治理',
            'sandboxes',
            '/tenant/sandboxes?tid=:tenantId'
          ),
          tenantDoc(
            'admin/operations/capacity',
            '容量与调度',
            'capacity',
            '/tenant/capacity?tid=:tenantId'
          ),
          tenantDoc(
            'admin/operations/observability',
            '可观测与告警',
            'observability',
            '/tenant/observability?tid=:tenantId'
          ),
          tenantDoc(
            'admin/operations/runtime-events',
            '运行事件追踪',
            'runtime-events',
            '/tenant/runtime-events?tid=:tenantId'
          )
        ]
      },
      {
        key: 'cost-governance',
        label: '成本与治理',
        items: [
          tenantDoc('admin/governance/usage', '用量分析', 'usage', '/tenant/usage?tid=:tenantId'),
          tenantDoc(
            'admin/governance/exchange-rates',
            '汇率管理',
            'exchange-rates',
            '/tenant/exchange-rates?tid=:tenantId'
          ),
          tenantDoc(
            'admin/governance/quotas',
            '预算与配额',
            'quotas',
            '/tenant/quotas?tid=:tenantId'
          )
        ]
      },
      {
        key: 'security-audit',
        label: '安全与审计',
        items: [
          tenantDoc('admin/security/audit', '操作审计', 'audit', '/tenant/audit?tid=:tenantId')
        ]
      },
      {
        key: 'changelog',
        label: '更新日志',
        collapsed: false,
        link: doc('admin/changelog/index', '工作区管理台更新日志'),
        items: [
          doc('admin/changelog/2026-07-21', '2026-07-21 请求追踪联动'),
          doc('admin/changelog/2026-07-11', '2026-07-11 文档站分端')
        ]
      }
    ]
  },
  {
    key: 'app',
    label: '产品文档',
    startDocId: 'app/index',
    groups: [
      {
        key: 'changelog',
        label: '更新日志',
        direct: true,
        link: doc('app/changelog/index', '更新日志'),
        items: []
      },
      {
        key: 'agents',
        label: '智能体',
        collapsed: false,
        items: [
          appDoc('app/agent-catalog', '使用', ['/', '/market', '/market/agents', '/agent']),
          doc('app/agent-creation', '创作', { productRoute: '/market/agents' })
        ]
      },
      {
        key: 'models',
        label: '模型',
        collapsed: false,
        modelDirectory: true,
        link: appDoc('app/models', '模型', ['/maas'], {
          hideProductAction: true
        }),
        items: []
      },
      {
        key: 'api-keys',
        label: 'API Keys',
        direct: true,
        link: appDoc('app/api-keys', 'API Keys', ['/profile/api-keys'], {
          productRoute: '/profile/api-keys'
        }),
        items: []
      },
      {
        key: 'ai-tools',
        label: 'AI 工具',
        link: appDoc('app/coding-agent/index', '接入 Coding 工具', ['/maas/coding-agent']),
        items: [
          codingAgentToolDoc('app/coding-agent/codex', 'Codex', 'codex'),
          codingAgentToolDoc('app/coding-agent/claude-code', 'Claude Code', 'claude-code'),
          codingAgentToolDoc('app/coding-agent/codebuddy', 'CodeBuddy', 'codebuddy'),
          codingAgentToolDoc('app/coding-agent/cursor', 'Cursor', 'cursor'),
          codingAgentToolDoc('app/coding-agent/opencode', 'OpenCode', 'opencode'),
          codingAgentToolDoc('app/coding-agent/openclaw', 'OpenClaw', 'openclaw'),
          codingAgentToolDoc('app/coding-agent/qoder', 'Qoder / Roo Code', 'qoder'),
          codingAgentToolDoc('app/coding-agent/trae', 'TRAE', 'trae'),
          codingAgentToolDoc('app/coding-agent/cline', 'Cline', 'cline'),
          codingAgentToolDoc('app/coding-agent/other', '其他工具', 'other')
        ]
      },
      {
        key: 'extensions',
        label: '扩展',
        items: [
          appDoc('app/plugins', '插件', ['/market/plugins']),
          appDoc('app/skills', '技能', ['/market/skills']),
          appDoc('app/memory', '记忆', ['/memory'])
        ]
      },
      {
        key: 'faq',
        label: '常见问题',
        direct: true,
        link: doc('app/faq', '常见问题'),
        items: []
      },
      {
        key: 'about',
        label: '关于我们',
        direct: true,
        link: doc('app/index', '关于我们', {
          hideProductAction: true
        }),
        items: []
      },
      {
        key: 'feedback',
        label: '意见和反馈',
        direct: true,
        link: doc('app/feedback', '意见和反馈', { productRoute: '/profile' }),
        items: []
      }
    ],
    supplementalDocs: [
      doc('app/guide', '功能使用手册'),
      doc('app/maas', '使用 MaaS', { productRoute: '/maas' }),
      doc('app/extensions', '扩展'),
      doc('app/usage', '用量与额度', { productRoute: '/profile/token' }),
      doc('app/profile/overview', '个人中心', { productRoute: '/profile' }),
      doc('app/changelog/2026-07-24', '2026-07-24 文档导航升级'),
      doc('app/changelog/2026-07-11', '2026-07-11 文档迁移')
    ]
  }
];

function collectSectionDocs(section) {
  return [
    ...section.groups.flatMap((group) => [...(group.link ? [group.link] : []), ...group.items]),
    ...(section.supplementalDocs ?? [])
  ];
}

function createSectionSidebar(section) {
  return section.groups.map((group) => {
    if (group.direct) {
      const item = group.link ?? group.items[0];
      return {
        type: 'doc',
        id: item.id,
        label: group.label
      };
    }
    if (group.modelDirectory && group.link) {
      return {
        type: 'category',
        label: group.label,
        collapsible: true,
        collapsed: false,
        link: {
          type: 'doc',
          id: group.link.id
        },
        items: [
          {
            type: 'html',
            defaultStyle: true,
            value: 'model-docs-sidebar-mount'
          }
        ]
      };
    }
    return {
      type: 'category',
      label: group.label,
      collapsible: true,
      collapsed: group.collapsed ?? true,
      ...(group.link
        ? {
            link: {
              type: 'doc',
              id: group.link.id
            }
          }
        : {}),
      items: group.items.map((item) => ({
        type: 'doc',
        id: item.id,
        label: item.label
      }))
    };
  });
}

function createGlobalSidebar() {
  return [
    {
      type: 'doc',
      id: 'index',
      label: '文档首页'
    },
    ...sections.map((section) => ({
      type: 'category',
      label: section.label,
      collapsible: true,
      collapsed: section.key !== 'app',
      items: createSectionSidebar(section)
    }))
  ];
}

module.exports = {
  homeDocId: 'index',
  sections,
  collectSectionDocs,
  createGlobalSidebar,
  createSectionSidebar
};
