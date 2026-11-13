import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import type { LucideIcon } from 'lucide-react';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import feishu from '@keeco/shared/assets/logos/communications/feishu.svg';

const applicationMarks: Record<string, LucideIcon> = {
  calendar: spectrumIcons.calendar,
  agenda: spectrumIcons.meetingNotes,
  files: spectrumIcons.folder,
  documents: spectrumIcons.office,
  data: spectrumIcons.database,
  directory: spectrumIcons.directory,
  computer: spectrumIcons.computer,
  'http-service': spectrumIcons.webpage,
  meeting: spectrumIcons.meeting,
  projects: spectrumIcons.project,
  sessions: spectrumIcons.chat,
  notifications: spectrumIcons.notification,
  whiteboard: spectrumIcons.whiteboard,
  todos: spectrumIcons.task,
  skills: spectrumIcons.skill,
  plugin: spectrumIcons.plugin,
  mcp: spectrumIcons.mcp,
  application: spectrumIcons.application,
  acp: spectrumIcons.acp,
  agent: spectrumIcons.agent,
  knowledge: spectrumIcons.knowledge,
  memory: spectrumIcons.memory,
  office: spectrumIcons.office,
  browser: spectrumIcons.browser,
  automation: spectrumIcons.calendar
};

/** Stable functional artwork; manifests and installations retain authoritative identities. */
export function ApplicationMark({ appKey, driver }: { appKey: string; driver?: string | null }) {
  const key = appKey.startsWith('keeco.') ? appKey.slice(6) : '';
  const fallback =
    driver === 'skill'
      ? 'skills'
      : driver === 'agent-adapter'
        ? 'agent'
        : (driver ?? 'application');
  const Icon =
    applicationMarks[key] ??
    (!capabilityMarks[key] && key !== 'feishu'
      ? (applicationMarks[fallback] ?? spectrumIcons.application)
      : undefined);
  if (Icon) return <Icon className="capability-mark" size={32} />;
  const src =
    key === 'feishu'
      ? feishu
      : (capabilityMarks[key] ?? capabilityMarks[fallback] ?? capabilityMarks.application);
  return <img className="capability-mark" src={src} width={32} height={32} alt="" />;
}
