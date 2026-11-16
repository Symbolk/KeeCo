import type { MemoryScope } from '@keeco/contracts';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export const scopedMemorySections = [
  {
    value: 'personal' as const,
    get label() {
      return interfaceCopy('个人记忆');
    },
    icon: spectrumIcons.memory
  },
  {
    value: 'project' as const,
    get label() {
      return interfaceCopy('项目记忆');
    },
    icon: spectrumIcons.project
  },
  {
    value: 'team' as const,
    get label() {
      return interfaceCopy('团队记忆');
    },
    icon: spectrumIcons.team
  },
  {
    value: 'agent' as const,
    get label() {
      return interfaceCopy('智能体记忆');
    },
    icon: spectrumIcons.agent
  },
  {
    value: 'global' as const,
    get label() {
      return interfaceCopy('全局记忆');
    },
    icon: spectrumIcons.cloud
  }
];

export function memoryKindLabel(kind: MemoryScope) {
  return interfaceCopy(
    { personal: '个人', project: '项目', team: '团队', agent: '智能体', global: '全局' }[kind]
  );
}

export function memoryWritingHint(kind: (typeof scopedMemorySections)[number]['value']) {
  return interfaceCopy(
    {
      personal: '写下希望 KeeCo 记住的回复偏好或工作习惯。',
      project: '写下这个项目的交付要求、关键决定或协作约定。',
      team: '写下团队共同遵循的流程或约定。',
      agent: '写下这个智能体执行任务时应遵循的约定。',
      global: '写下适用于全局的通用约定。'
    }[kind]
  );
}

export function memoryScopeHref(kind: MemoryScope, id?: string) {
  return '/memory/personal?' + new URLSearchParams({ section: kind, ...(id ? { scope: id } : {}) });
}
