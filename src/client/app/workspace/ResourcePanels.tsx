import { ApplicationSurface } from '../plugins/runtime';
import { scopedMemorySections } from '@keeco/plugins/builtin/memory/client';
import { CompactKnowledgePanel as KnowledgePanel } from '@keeco/plugins/builtin/knowledge/client/KnowledgeBrowser';
import { knowledgeHost } from './knowledgeHost';
export {
  KnowledgeEntries,
  knowledgeSections
} from '@keeco/plugins/builtin/knowledge/client/KnowledgeBrowser';
export function CompactKnowledgePanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  return <KnowledgePanel {...knowledgeHost} onLocationChange={onLocationChange} />;
}
export type MemorySection = 'global' | 'team' | 'personal' | 'agent' | 'project';
export const memorySections = scopedMemorySections;
export {
  automationSections,
  automationSectionHref,
  type AutomationSection
} from '@keeco/plugins/builtin/automation/client';
export const memorySectionHref = (section: MemorySection) => `/memory/personal?section=${section}`;

export function CompactMemoryPanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  return (
    <ApplicationSurface
      slot="resource.preview"
      id="memory.preview"
      onLocationChange={onLocationChange}
    />
  );
}

export function CompactAutomationPanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  return (
    <ApplicationSurface
      slot="resource.preview"
      id="automation.preview"
      onLocationChange={onLocationChange}
    />
  );
}
