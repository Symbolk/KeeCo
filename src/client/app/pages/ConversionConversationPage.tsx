import { BookOpen, Bot, Plug } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { OfficePreviewProvider } from '@tlaic/shared/agent';
import AgentPage, { type AgentPageExperience, type AgentPageQuickAction } from './AgentPage';

const conversionQuickActions: AgentPageQuickAction[] = [
  {
    id: 'website-skill',
    title: '网站转技能',
    description: '把在线内容收成可调用技能。',
    prompt: '把 https://… 这个网站的内容转化成一个可调用的技能',
    icon: BookOpen,
    tone: 'strategy'
  },
  {
    id: 'document-skill',
    title: '规范转技能',
    description: '按已有文档生成初审技能。',
    prompt: '根据我上传的报销规范文档，生成一个材料初审技能',
    icon: Bot,
    tone: 'quality'
  },
  {
    id: 'script-plugin',
    title: '脚本转插件',
    description: '把脚本封装成智能体可调用的插件。',
    prompt: '把这个 Python 脚本封装成插件，供智能体调用',
    icon: Plug,
    tone: 'production'
  }
];

export default function ConversionConversationPage() {
  const [routeQuery] = useSearchParams();
  const collaborationId = routeQuery.get('cid')?.trim() || undefined;
  const experience: AgentPageExperience = {
    purpose: 'conversion',
    label: '能力转化',
    greeting: '把来源能力转化成可复用能力',
    description: '描述来源、期望用途和约束。没有明确产物类型时，我们会自行判断，必要时向你确认。',
    quickActions: conversionQuickActions,
    composerPlaceholder: '描述来源、期望用途或约束…'
  };

  return (
    <OfficePreviewProvider>
      <AgentPage routeCollaborationId={collaborationId} experience={experience} />
    </OfficePreviewProvider>
  );
}
