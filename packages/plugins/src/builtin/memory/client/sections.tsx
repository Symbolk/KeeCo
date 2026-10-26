import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { Brain, Globe, Bot, Users, Folder } from 'lucide-react';
export const scopedMemorySections = [
  {
    value: 'global' as const,
    get label() {
      return interfaceCopy('全局记忆');
    },
    icon: Globe
  },
  {
    value: 'team' as const,
    get label() {
      return interfaceCopy('团队记忆');
    },
    icon: Users
  },
  {
    value: 'personal' as const,
    get label() {
      return interfaceCopy('个人记忆');
    },
    icon: Brain
  },
  {
    value: 'agent' as const,
    get label() {
      return interfaceCopy('智能体记忆');
    },
    icon: Bot
  },
  {
    value: 'project' as const,
    get label() {
      return interfaceCopy('项目记忆');
    },
    icon: Folder
  }
];
