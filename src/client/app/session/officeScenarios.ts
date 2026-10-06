import { BookOpen, ChartColumn, FileText, ListChecks, Presentation, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { SessionOfficeScenario } from '@keeco/contracts';
import type { ExecutionPluginCatalogItemView } from '../../shared/api/types';
import type { SessionPluginSelection } from './types';

export interface OfficeScenario {
  id: SessionOfficeScenario['id'];
  title: string;
  icon: LucideIcon;
  description: string;
  thinkingEffort: 'standard' | 'high';
}

export const officeScenarios: readonly OfficeScenario[] = [
  {
    id: 'document',
    title: '文档撰写',
    icon: FileText,
    description: '方案、报告、通知、技术文档',
    thinkingEffort: 'standard'
  },
  {
    id: 'research',
    title: '资料调研',
    icon: BookOpen,
    description: '竞品调研、文献综述、技术选型',
    thinkingEffort: 'high'
  },
  {
    id: 'analysis',
    title: '数据分析',
    icon: ChartColumn,
    description: '经营报表、实验数据、趋势分析',
    thinkingEffort: 'high'
  },
  {
    id: 'meeting',
    title: '会议纪要',
    icon: Users,
    description: '讨论要点、会议决议、后续待办',
    thinkingEffort: 'standard'
  },
  {
    id: 'project',
    title: '项目推进',
    icon: ListChecks,
    description: '任务拆解、项目排期、进度跟进',
    thinkingEffort: 'standard'
  },
  {
    id: 'presentation',
    title: '汇报演示',
    icon: Presentation,
    description: '工作汇报、技术分享、经营复盘',
    thinkingEffort: 'standard'
  }
];

const officeRead = ['capabilities', 'open', 'inspect'];
const officeWrite = [...officeRead, 'create', 'compose', 'transact', 'render', 'export'];
const officeOperations: Record<OfficeScenario['id'], readonly string[]> = {
  document: officeWrite,
  research: officeWrite,
  analysis: officeWrite,
  meeting: officeWrite,
  project: officeWrite,
  presentation: [...officeWrite, 'startgeneration', 'updateoutline', 'generatepage']
};

/** Only choose operations advertised by a configured, installed Office plugin.
 * Keep other user-selected integrations and their exact control versions. */
export function scenarioPluginSelections(
  id: OfficeScenario['id'],
  catalog: readonly ExecutionPluginCatalogItemView[],
  current: readonly SessionPluginSelection[]
): SessionPluginSelection[] {
  const available = catalog.filter(
    (plugin) =>
      plugin.selectable &&
      plugin.availability === 'ready' &&
      plugin.installationHandle &&
      plugin.installationControlVersion &&
      ['office', 'keeco-office', 'keeco.office'].includes(
        plugin.packageKey ?? plugin.pluginKey ?? ''
      )
  );
  const plugin =
    available.find((candidate) =>
      current.some((entry) => entry.installationId === candidate.installationHandle)
    ) ?? available[0];
  if (!plugin) return [...current];
  const operations = plugin.abilities
    .filter((ability) => ability.kind === 'tool' && officeOperations[id].includes(ability.id))
    .map((ability) => ability.id);
  if (!operations.length) return [...current];
  return [
    ...current.filter((entry) => entry.installationId !== plugin.installationHandle),
    {
      installationId: plugin.installationHandle!,
      controlVersion: plugin.installationControlVersion!,
      operations
    }
  ];
}
