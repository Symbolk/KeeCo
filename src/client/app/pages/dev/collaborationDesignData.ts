import type {
  AaasAgentView,
  CollaboratorView,
  CollaborationMemoryDocumentView,
  ExecutionPluginCatalogItemView,
  MatterFactView,
  MatterView,
  UserDTO
} from '@tlaic/shared/api';
import type { CollaborationReferenceItem } from '../collaborationSideItems';
import productDesign from './fixtures/product-design.png';
import memberDesign from './fixtures/member-design.png';

export const designDate = '2026-09-12T09:24:00.000Z';
export const designPeople = ['周鹏', '李思宇', '张晨', '王雨', '陈静'];
export const designUsers: UserDTO[] = designPeople.map((displayName, index) => ({
  id: `design-human-${index}`,
  tenantId: 'design-tenant',
  email: `member${index + 1}@example.test`,
  displayName,
  status: 'active',
  createdAt: '2026-06-01T10:24:00.000Z',
  updatedAt: designDate
}));
const agentNames = ['产品助手', '研发助手', '数据分析助手'];
export const designAgents: AaasAgentView[] = agentNames.map((name, index) => ({
  id: `design-agent-${index}`,
  ownerUserId: designUsers[0]!.id,
  name,
  subtitle: ['需求分析、方案设计', '代码开发、技术方案', '数据分析、报表生成'][index]!,
  description: [
    '专注于产品思考、需求分析和方案设计，把模糊的想法转化为清晰的产品方案，并持续跟踪推进。',
    '辅助团队完成代码开发、调试与技术评审，推动研发工作。',
    '根据业务数据完成分析、解读和可视化，帮助团队做出决策。'
  ][index]!,
  plugin: 'design-demo',
  department: '产品研发',
  tags: [
    ['需求分析', '方案设计', '产品文档', '用户研究'],
    ['代码开发', '代码评审', '单元测试'],
    ['数据分析', '报表生成']
  ][index]!,
  listTags: [],
  icon: 'bot',
  accent: 'purple',
  rating: 4.8,
  usageCount: 128,
  launchRoute: '/',
  launchQuery: {},
  status: 'active',
  sortOrder: index,
  createdAt: designDate,
  updatedAt: designDate
}));
export function designMembers(collaborationId: string): CollaboratorView[] {
  return [...designPeople, ...agentNames].map((displayName, index) => ({
    collaborationId,
    principal: {
      type: index < 5 ? 'human' : 'agent',
      id: index < 5 ? designUsers[index]!.id : designAgents[index - 5]!.id
    },
    displayName,
    role: index === 0 ? 'owner' : 'contributor',
    scope: index === 7 ? 'task' : 'collaboration',
    scopeId: index === 7 ? 'design-task' : collaborationId,
    status: 'active',
    addedBy: { type: 'human', id: designUsers[0]!.id },
    reason:
      index < 5
        ? [
            '产品规划、团队协作',
            '产品设计、用户体验',
            '前端开发、工程实现',
            '测试质量、发布保障',
            '市场分析、增长策略'
          ][index]!
        : designAgents[index - 5]!.subtitle,
    joinedAt: `2026-0${6 + (index % 3)}-01T10:24:00.000Z`
  }));
}
const capabilityNames = [
  '深度研究助手',
  '代码开发助手',
  '数据分析助手',
  '设计生成',
  '网页搜索',
  '浏览器操作',
  '文档解析',
  '数据库查询',
  'Figma 助手',
  '图像生成',
  'PPT 生成',
  '任务规划',
  '需求分析',
  '代码评审',
  '用户访谈',
  '会议总结',
  '表格处理',
  '自动周报',
  '接口调试',
  '知识检索',
  '数据清洗',
  '内容写作',
  '流程编排',
  '翻译助手'
];
export const designCapabilities: ExecutionPluginCatalogItemView[] = capabilityNames.map(
  (name, index) => ({
    id: `design-capability-${index}`,
    contract: 'harness.tool.v1',
    category:
      index < 3 || index === 11
        ? 'agent'
        : index === 10 || index === 12
          ? 'skill'
          : index === 17 || index === 22
            ? 'workflow'
            : 'tool',
    name,
    summary: [
      '自动调研、分析和生成深度研究报告',
      '代码生成、调试、评审和重构',
      '数据处理、分析建模和可视化',
      'UI 设计、图像生成和创意设计',
      '实时获取最新的网络信息',
      '自动化网页操作与数据提取',
      '解析 PDF、Word、PPT 等文档',
      '连接企业数据源并执行查询',
      '读取设计稿、组件与交互标注',
      '生成和编辑产品所需的视觉素材',
      '从大纲制作可编辑的演示文稿',
      '拆分目标、安排步骤并跟踪进展',
      '整理用户场景、功能范围和验收标准',
      '检查代码质量、潜在缺陷和边界条件',
      '设计访谈提纲并归纳用户需求',
      '整理讨论结论、决定与行动项',
      '清洗表格、计算指标和生成图表',
      '汇总本周事项进展与风险',
      '验证接口请求、响应与异常处理',
      '从团队资料中检索可靠答案',
      '处理缺失值、重复数据和格式问题',
      '撰写产品说明、文章和发布内容',
      '编排团队的重复工作与交接流程',
      '翻译多语言内容并保持专业术语一致'
    ][index]!,
    providerName: index < 18 ? '官方' : index < 21 ? '团队自建' : '社区',
    icon: ['search', 'code', 'chart', 'image', 'globe', 'browser', 'file', 'database'][index % 8],
    availability: 'ready',
    configurationRequired: false,
    configurationStatus: 'not_required',
    selectable: true,
    removable: true,
    abilities: [{ id: `design-action-${index}`, kind: 'tool' }],
    surfaces: ['artifact']
  })
);
const matterNames = [
  '版本发布',
  '首页方案选择',
  '客户调研问题确认',
  '首页改版',
  'API V2 联调',
  '移动端适配',
  '数据看板优化',
  '新用户引导',
  '法务合同审核',
  '云资源申请',
  '需求评审',
  '交互原型',
  '登录体验优化',
  '接口文档整理',
  '数据导入',
  '权限方案',
  '搜索联调',
  '质量验收',
  '监控告警',
  '版本复盘',
  '用户培训',
  '交付归档'
];
export const designMatters: MatterView[] = matterNames.map((title, index) => ({
  matterId: `design-matter-${index}`,
  kind: 'task',
  title,
  description: [
    '完成 V2.0 版本的测试、发布和对外交付。',
    '两个方案已完成，需要最终选择一个方案',
    '需要补充 3 个关键问题，请确认',
    '已完成基础设计，开发进行中，预计下周提测',
    '后端接口已完成，前端联调中',
    '已完成主要页面，剩余 3 个页面正在调整',
    '方案已确认，开发中',
    'A/B 测试进行中，预计下周出结果',
    '已提交法务，等待审核结果',
    '已提交申请，等待审批'
  ][index % 10]!,
  factRevision: 1,
  accountableOwner: { type: 'human', id: designUsers[index < 3 ? 0 : index % 5]!.id },
  ownerDisplayName: designPeople[index < 3 ? 0 : index % 5],
  businessObjectRefs: [],
  policyRefs: [],
  closurePolicyRef: '',
  state: index < 8 ? 'active' : index < 10 ? 'blocked' : 'completed',
  rowVersion: 1,
  createdAt: '2026-09-01T09:00:00.000Z',
  updatedAt: designDate,
  workspace: {
    priority: index === 0 ? 'high' : index === 3 ? 'normal' : 'low',
    external: index === 0,
    tags: [
      [],
      ['决策'],
      ['客户'],
      ['产品'],
      ['技术'],
      ['技术'],
      ['数据'],
      ['体验'],
      ['行政'],
      ['运维']
    ][index % 10]!,
    dueAt: new Date(Date.UTC(2026, 8, 12 + index, 10)).toISOString(),
    stageKey: 'test',
    stages: [
      { key: 'requirements', label: '需求确认', state: 'completed' },
      { key: 'develop', label: '开发完成', state: 'completed' },
      { key: 'test', label: '测试中', state: 'active' },
      { key: 'release', label: '发布', state: 'pending' }
    ]
  },
  aggregates: {
    discussionCount: [4, 7, 3, 12, 6, 3, 5, 4, 2, 1][index % 10]!,
    openTodoCount: index < 3 ? 3 : 0,
    pendingDecisionCount: index < 3 ? 1 : 0,
    memberCount: 2,
    members: [
      { id: designUsers[index % 5]!.id, displayName: designPeople[index % 5]!, role: '负责人' },
      { id: designAgents[0]!.id, displayName: '产品助手', role: '协作成员' }
    ],
    latestProgress: {
      type: 'progress',
      actorName: '产品助手',
      summary:
        index === 0
          ? '测试发现 2 个中风险问题：异常场景下的超时处理、移动端部分机型兼容性。建议调整发布时间，预计需要 2 天修复。'
          : '已完成本轮工作，正在推进下一步。',
      at: designDate
    }
  }
}));
export function designMatterFacts(matterId: string): MatterFactView[] {
  return ['确认是否调整发布时间', '确认对外公告内容', '安排灰度发布计划'].map((summary, index) => ({
    factId: `${matterId}-todo-${index}`,
    matterId,
    kind: 'todo',
    key: `todo.${index}`,
    summary,
    sourceRef: 'design-demo',
    occurredAt: designDate,
    recordedAt: designDate,
    revision: 1,
    validity: 'candidate',
    recordedById: designUsers[0]!.id
  }));
}
const memoryNames = [
  '产品目标与定位',
  '用户画像',
  '技术选型原则',
  '版本发布流程',
  '与 A 公司合作经验',
  '首页改版的关键决策',
  'API 接口设计规范',
  '数据埋点方案',
  '用户反馈汇总',
  '需求优先级规则',
  '移动端适配约定',
  '代码评审清单',
  '项目协作节奏'
];
export const designMemory: CollaborationMemoryDocumentView[] = memoryNames.map((label, index) => ({
  entityType: index < 5 ? 'collaboration' : 'team',
  entityId: `design-memory-${index}`,
  label,
  layer: index < 5 ? 'collaboration' : 'team',
  text: `# ${label}\n\n${index === 0 ? '我们的目标是打造一个面向企业的智能体协作工作台（KeeCo），帮助团队更高效地完成从需求到成果的全过程协作。\n\n- 打通人与智能体的协作边界\n- 提供事项驱动的工作方式\n- 支持多智能体协同与能力组合\n- 沉淀团队知识与成果\n- 简单、易用、可持续演进' : ['', '核心用户为企业研发、产品和运营团队，关注效率与长期协作。', '优先采用开源方案，保证可控性；关键模块使用清晰的接口边界。', '每个版本需完成需求评审、开发、测试、灰度和正式发布。', '对数据安全要求高的合作项目，需要提前确定安全评估流程。', '首页采用方案 B，优先展示待处理工作，再展示最新成果。', '接口采用明确的版本号，错误响应统一包含错误码和说明。', '关键转化事件包括发起协作、确认方案、打开成果和完成事项。', '用户希望减少重复输入，并在多个页面中保持上下文连续。', '优先处理影响核心流程的需求，再评估覆盖人数和研发成本。', '窄屏下列表保持可操作，详情以抽屉展示，避免压缩主要内容。', '检查异常处理、边界输入、权限校验和回归覆盖。', '每周一确认目标，周三同步风险，周五复盘成果。'][index]}\n\n## 协作约定\n\n关键决定需要记录依据，评审后更新当前有效版本。`,
  revision: (index % 3) + 1,
  updatedAt: new Date(Date.UTC(2026, 8, 12 - index, 9, 24)).toISOString(),
  canEditText: true,
  canViewPrivate: false,
  canEditPrivate: false,
  privateAvailableToAgents: false
}));
const materialNames = [
  '产品需求文档 v3.0.pdf',
  '首页设计稿.fig',
  '用户调研数据.xlsx',
  'API 接口文档.md',
  '版本发布方案.pptx',
  '竞品分析报告.pdf',
  '用户访谈记录.docx',
  '组件规范.png',
  '部署说明.md',
  '数据库字段表.xlsx',
  '项目计划.docx',
  '设计资源链接'
];
export const designMaterials: CollaborationReferenceItem[] = materialNames.map((title, index) => ({
  id: `design-material-${index}`,
  kind: index === 11 ? 'citation' : 'upload',
  title,
  summary: [
    '产品首页的整体需求文档，包含功能需求、用户场景、优先级和验收标准。',
    '首页交互、信息架构与视觉设计稿。',
    '季度用户调研原始数据与分析依据。',
    '接口规范、字段定义与使用示例。'
  ][index % 4],
  detail: `${designPeople[index % 5]}上传的参考资料`,
  mediaType: title.endsWith('pdf')
    ? 'application/pdf'
    : title.endsWith('xlsx')
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : title.endsWith('pptx')
        ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        : title.endsWith('png') || title.endsWith('fig')
          ? 'image/png'
          : 'text/markdown',
  sizeBytes: [2400000, 12800000, 1100000, 45000, 8600000][index % 5],
  content:
    index === 11
      ? 'https://example.test/design'
      : `# ${title}\n\n## 项目背景\n\n统一协作入口，支持事项推进与成果沉淀。\n\n## 内容要点\n\n- 明确目标与责任分工\n- 完成设计和研发验收\n- 记录反馈并持续完善`,
  updatedAt: new Date(Date.UTC(2026, 8, 12 - index, 9, 24)).toISOString(),
  runId: `design-reference-${index % 3}`
}));

for (const [index, item] of designMaterials.entries()) {
  item.folderPath = ['需求文档', '设计资源', '项目知识库', '技术资料'][index % 4];
  item.tags = [
    ['需求', '产品'],
    ['设计', '首页'],
    ['数据', '调研'],
    ['技术', '接口']
  ][index % 4];
  item.updatedByName = designPeople[index % 5];
  if (index === 1 || index === 7) item.thumbnailUrl = index === 1 ? productDesign : memberDesign;
}
