import {
  Bell,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  Folder,
  ListTodo,
  Settings2,
  Sparkles,
  Store,
  Workflow,
  type LucideIcon
} from 'lucide-react';
import type { Location } from 'react-router-dom';

export interface DesktopApplication {
  id: string;
  name: string;
  description: string;
  href: string;
  icon: LucideIcon;
  artwork: number;
}
export const desktopApplications: DesktopApplication[] = [
  {
    id: 'files',
    name: '文件与资料',
    description: '存储 · 管理 · 协作',
    href: '/knowledge?scope=self',
    icon: Folder,
    artwork: 0
  },
  {
    id: 'knowledge',
    name: '知识库',
    description: '沉淀 · 检索 · 应用',
    href: '/knowledge',
    icon: BookOpen,
    artwork: 1
  },
  {
    id: 'memory',
    name: '记忆',
    description: '让 AI 记住你',
    href: '/memory/personal',
    icon: Brain,
    artwork: 2
  },
  {
    id: 'agents',
    name: '智能体中心',
    description: '发现 · 创建 · 使用',
    href: '/market/agents',
    icon: Bot,
    artwork: 3
  },
  {
    id: 'matters',
    name: '任务',
    description: '计划 · 执行 · 跟进',
    href: '/matters',
    icon: ListTodo,
    artwork: 4
  },
  {
    id: 'market',
    name: '应用商店',
    description: '扩展 · 插件 · 生产力',
    href: '/market/plugins',
    icon: Store,
    artwork: 5
  },
  {
    id: 'collaboration',
    name: 'KeeCo 协作',
    description: '让想法变成成果',
    href: '/agent',
    icon: Sparkles,
    artwork: 7
  },
  {
    id: 'automation',
    name: '自动任务',
    description: '按计划持续执行',
    href: '/automations',
    icon: CalendarClock,
    artwork: 4
  },
  {
    id: 'conversion',
    name: '能力转化',
    description: '把经验转化为能力',
    href: '/?purpose=conversion',
    icon: Workflow,
    artwork: 8
  },
  {
    id: 'notifications',
    name: '通知中心',
    description: '消息与提醒',
    href: '/notifications',
    icon: Bell,
    artwork: 8
  },
  {
    id: 'settings',
    name: '系统设置',
    description: '外观 · 协作 · 账号',
    href: '/settings?section=appearance',
    icon: Settings2,
    artwork: 6
  }
];
export function applicationForLocation(
  location: Pick<Location, 'pathname' | 'search'>
): DesktopApplication {
  const { pathname, search } = location;
  const params = new URLSearchParams(search);
  let id = 'collaboration';
  if (pathname === '/settings') id = 'settings';
  else if (pathname === '/notifications') id = 'notifications';
  else if (pathname.startsWith('/knowledge')) id = params.has('scope') ? 'files' : 'knowledge';
  else if (pathname.startsWith('/memory')) id = 'memory';
  else if (pathname.startsWith('/matter')) id = 'matters';
  else if (pathname.startsWith('/automations') || params.get('purpose') === 'automation')
    id = 'automation';
  else if (pathname.startsWith('/asset-conversion') || params.get('purpose') === 'conversion')
    id = 'conversion';
  else if (pathname.startsWith('/market/agent') || pathname.startsWith('/aaas')) id = 'agents';
  else if (
    pathname.startsWith('/market') ||
    pathname.startsWith('/plugins') ||
    pathname.startsWith('/skills') ||
    pathname === '/maas'
  )
    id = 'market';
  return desktopApplications.find((item) => item.id === id)!;
}
export function ApplicationIcon({ index, className = '' }: { index: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`desktop-application-artwork ${className}`}
      style={{ backgroundPosition: `${(index % 3) * 50}% ${Math.floor(index / 3) * 50}%` }}
    />
  );
}
