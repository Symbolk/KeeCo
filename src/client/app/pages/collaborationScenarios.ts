import { BookOpen, Workflow, AudioLines, ChartColumn, Factory, CalendarRange } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AgentInputComposerThinkingMode } from '@keeco/components/advanced/AgentInputComposer';

export interface CollaborationScenario {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  tone: 'strategy' | 'supply' | 'production' | 'safety' | 'workforce' | 'quality';
  mechanismPackage: string;
  thinking: AgentInputComposerThinkingMode;
  prompt: string;
  recording?: boolean;
}

// 快捷操作只填入草稿并组合输入框已有配置，不拥有独立执行路径。
export const collaborationScenarios: CollaborationScenario[] = [
  {
    id: 'research',
    title: '科研场景',
    icon: BookOpen,
    tone: 'strategy',
    description: '梳理文献、比较研究方法，整理证据与引用。',
    mechanismPackage: 'orchestrator.adaptive',
    thinking: 'high',
    prompt:
      '请围绕我提供的研究问题和资料，梳理相关文献与证据，比较主要方法、结论和局限，形成带有可核验引用的研究总结。缺少材料时先说明需要补充的内容，不编造文献或实验数据。'
  },
  {
    id: 'office-workflow',
    title: '办公流程',
    icon: Workflow,
    tone: 'supply',
    description: '整理工作材料，拆解流程、分工和交付要求。',
    mechanismPackage: 'orchestrator.planned',
    thinking: 'standard',
    prompt:
      '请根据我的目标和材料，梳理流程步骤、负责人和前后依赖，整理出可执行的任务清单及交付要求。缺失材料和需要确认的事项明确标出，未执行的操作保留为建议。'
  },
  {
    id: 'meeting-notes',
    title: '会议纪要',
    icon: AudioLines,
    tone: 'workforce',
    description: '展开录音入口，整理会议结论和行动项。',
    mechanismPackage: 'orchestrator.focused',
    thinking: 'standard',
    recording: true,
    prompt:
      '请基于会议录音转写或我提供的记录，整理讨论要点、已确认决定和待确认问题，并列出行动项、负责人及截止时间。未明确的信息标记待确认，区分讨论建议与正式决定。'
  },
  {
    id: 'data-analysis',
    title: '数据分析',
    icon: ChartColumn,
    tone: 'safety',
    description: '检查数据、计算指标，生成图表和分析结论。',
    mechanismPackage: 'orchestrator.adaptive',
    thinking: 'high',
    prompt:
      '请根据我提供的数据和分析目标，先检查数据质量与统计口径，再计算指标、生成合适的图表并总结结论。保留计算依据，说明异常和局限；缺少数据或字段含义不清时先向我确认。'
  },
  {
    id: 'industrial',
    title: '复杂工业',
    icon: Factory,
    tone: 'production',
    description: '分析工艺、设备和质量问题，比较改进方案。',
    mechanismPackage: 'orchestrator.planned',
    thinking: 'high',
    prompt:
      '请结合我提供的工艺、设备和现场材料，分析问题根因，梳理产能、质量、能耗与安全约束，比较可行方案并给出验证计划。区分已确认的现场事实、推断和待验证假设。'
  },
  {
    id: 'scheduling',
    title: '调度场景',
    icon: CalendarRange,
    tone: 'quality',
    description: '整理任务和资源，生成排产、排班或调度方案。',
    mechanismPackage: 'orchestrator.parallel',
    thinking: 'high',
    prompt:
      '请根据我提供的任务、资源、可用时段和约束，生成排产、排班或任务调度方案。检查前后依赖、资源冲突和截止时间，给出排程表、冲突说明及备选调整建议，明确无法满足的约束。'
  }
];

export function fillScenarioPrompt(
  current: string,
  prompt: string,
  previousPrompt?: string
): string {
  if (previousPrompt && current.includes(previousPrompt)) {
    return current.replace(previousPrompt, () => prompt);
  }
  if (current.includes(prompt)) return current;
  return [current.trimEnd(), prompt].filter(Boolean).join('\n\n');
}
