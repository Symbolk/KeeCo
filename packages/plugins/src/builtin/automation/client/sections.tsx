import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ListTodo, CalendarClock, CirclePause, History } from 'lucide-react';
export type AutomationSection = 'all' | 'enabled' | 'paused' | 'runs';
export const automationSections: {
  value: AutomationSection;
  label: string;
  icon: typeof ListTodo;
}[] = [
  {
    value: 'all',
    get label() {
      return interfaceCopy('全部任务');
    },
    icon: ListTodo
  },
  {
    value: 'enabled',
    get label() {
      return interfaceCopy('已开启');
    },
    icon: CalendarClock
  },
  {
    value: 'paused',
    get label() {
      return interfaceCopy('已暂停');
    },
    icon: CirclePause
  },
  {
    value: 'runs',
    get label() {
      return interfaceCopy('运行记录');
    },
    icon: History
  }
];
export const automationSectionHref = (section: AutomationSection) =>
  section === 'runs' ? '/automations?tab=runs' : `/automations?filter=${section}`;
