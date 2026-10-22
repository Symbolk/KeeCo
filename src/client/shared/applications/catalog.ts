import {
  Bell,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  Folder,
  House,
  LayoutGrid,
  ListTodo,
  MessageSquare,
  Puzzle,
  Search,
  Settings2,
  Shield,
  Sparkles,
  Star,
  Store,
  UserRound,
  Workflow,
  Boxes,
  type LucideIcon
} from 'lucide-react';

export interface ApplicationIdentity {
  name: string;
  description: string;
  icon: LucideIcon;
  href: string;
}

/** One identity for each application across desktop, web navigation and mobile. */
export const applicationCatalog = {
  desktop: { name: '桌面', description: '查看应用与最近工作', icon: House, href: '/' },
  files: {
    name: '文件与资料',
    description: '浏览、整理和使用工作资料',
    icon: Folder,
    href: '/files'
  },
  knowledge: {
    name: '知识库',
    description: '整理知识，支持检索与引用',
    icon: BookOpen,
    href: '/knowledge'
  },
  memory: {
    name: '记忆',
    description: '管理个人偏好与长期记忆',
    icon: Brain,
    href: '/memory/personal'
  },
  highlights: {
    name: '收藏夹',
    description: '汇总你标记的和系统发现的收藏内容',
    icon: Star,
    href: '/highlights'
  },
  agents: {
    name: '智能体中心',
    description: '发现、创建和使用智能体',
    icon: Bot,
    href: '/market/agents'
  },
  matters: {
    name: '事项',
    description: '跟进工作目标、进展与成果',
    icon: ListTodo,
    href: '/matters'
  },
  market: {
    name: '应用商店',
    description: '发现智能体、模型、插件、技能与工作流',
    icon: Store,
    href: '/market/plugins'
  },
  session: { name: '会话', description: '通过对话推进工作', icon: MessageSquare, href: '/session' },
  automation: {
    name: '自动化任务',
    description: '按计划执行任务并查看运行记录',
    icon: CalendarClock,
    href: '/automations'
  },
  conversion: {
    name: '能力转化',
    description: '将已有经验与材料转化为可复用能力',
    icon: Workflow,
    href: '/?purpose=conversion'
  },
  notifications: {
    name: '通知中心',
    description: '查看与你相关的消息与提醒',
    icon: Bell,
    href: '/notifications'
  },
  authorizations: {
    name: '能力与授权',
    description: '管理授予智能体的系统能力、文件与命令权限',
    icon: Shield,
    href: '/authorizations'
  },
  settings: {
    name: '系统设置',
    description: '管理外观、任务偏好、语音与应用设置',
    icon: Settings2,
    href: '/settings'
  },
  applications: {
    name: '全部应用',
    description: '浏览全部应用与管理功能',
    icon: LayoutGrid,
    href: '/applications'
  },
  search: { name: '搜索', description: '查找应用与工作资料', icon: Search, href: '/' },
  profile: {
    name: '个人中心',
    description: '管理个人资料与账号服务',
    icon: UserRound,
    href: '/profile'
  },
  plugins: {
    name: '插件',
    description: '连接工具与外部服务',
    icon: Puzzle,
    href: '/market/plugins'
  },
  skills: {
    name: '技能',
    description: '复用知识与工作方法',
    icon: Sparkles,
    href: '/market/skills'
  },
  models: {
    name: '模型',
    description: '选择适合工作的 AI 模型',
    icon: Boxes,
    href: '/market/models'
  },
  workflows: {
    name: '工作流',
    description: '编排和执行工作流程',
    icon: Workflow,
    href: '/market/workflows'
  }
} satisfies Record<string, ApplicationIdentity>;
export type ApplicationId = keyof typeof applicationCatalog;
