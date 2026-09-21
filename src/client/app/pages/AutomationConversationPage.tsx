import { BellRing, FileClock, Search } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import AgentPage, { type AgentPageExperience, type AgentPageQuickAction } from './AgentPage';
import { automationTemplates } from './automationTemplates';
import { purposeConversationInitialPrompt } from './collaborationPurpose';

const automationActionIcons = {
  'daily-brief': BellRing,
  'weekly-review': FileClock,
  'follow-up-monitor': Search
} as const;

const automationQuickActions: AgentPageQuickAction[] = automationTemplates.map((template) => ({
  id: template.id,
  title: template.name,
  description: template.description,
  prompt: template.prompt,
  icon: automationActionIcons[template.id as keyof typeof automationActionIcons] ?? BellRing,
  tone:
    template.tone === 'green'
      ? ('quality' as const)
      : template.tone === 'violet'
        ? ('strategy' as const)
        : ('supply' as const)
}));

export default function AutomationConversationPage() {
  const location = useLocation();
  const [routeQuery] = useSearchParams();
  const collaborationId = routeQuery.get('cid')?.trim() || undefined;
  const experience: AgentPageExperience = {
    purpose: 'automation',
    label: '自动化创建',
    greeting: '你想自动完成什么？',
    description: '描述目标即可开始。我们会通过对话确认任务内容、执行时间和运行设置。',
    quickActions: automationQuickActions,
    composerPlaceholder: '描述你想定时完成的工作…'
  };

  return (
    <AgentPage
      initialPrompt={collaborationId ? undefined : purposeConversationInitialPrompt(location.state)}
      routeCollaborationId={collaborationId}
      experience={experience}
    />
  );
}
