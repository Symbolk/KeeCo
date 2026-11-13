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
