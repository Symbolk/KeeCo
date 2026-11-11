import { memoryManagement } from '../public.js';
import type { Plugin } from '@keeco/cordis';
import type { MemoryUIHost } from './host';
import type { SurfaceProps, UIContribution } from '@keeco/shared/pluginUI/index';
export { scopedMemorySections } from './sections';
export type { MemoryUIHost } from './host';

/** Browser-only entry: no engine/storage imports. The host chooses this installed version. */
export function createMemoryUIPlugin(host: MemoryUIHost): Plugin.Object {
  const common = {
    pluginKey: memoryManagement.key,
    version: memoryManagement.version,
    contractVersion: 1 as const
  };
  const entries: UIContribution[] = [
    {
      ...common,
      id: 'memory.calls',
      slot: 'session.event',
      matches: (props) => props.event?.kind === 'memory',
      load: async () => {
        const { default: Records } = await import('./MemoryCallRecords');
        return ({ event }: SurfaceProps) =>
          event ? <Records sessionId={event.sessionId} itemId={event.callItemId} /> : null;
      }
    },
    {
      ...common,
      id: 'memory.directory',
      slot: 'resource.page',
      load: async () => {
        const { default: Page } = await import('./MemoryPage');
        return () => <Page {...host} />;
      }
    },
    {
      ...common,
      id: 'memory.project',
      slot: 'project.panel',
      load: async () => {
        const { ProjectMemory } = await import('./ProjectMemory');
        return ({ project }: SurfaceProps) =>
          project ? (
            <ProjectMemory
              projectId={project.id}
              active={project.active}
              onBrowse={project.onBrowse}
            />
          ) : null;
      }
    },
    {
      ...common,
      id: 'memory.preview',
      slot: 'resource.preview',
      load: async () => {
        const { CompactMemoryPanel } = await import('./CompactMemoryPanel');
        return ({ onLocationChange }: SurfaceProps) =>
          onLocationChange ? (
            <CompactMemoryPanel {...host} onLocationChange={onLocationChange} />
          ) : null;
      }
    }
  ];
  return {
    name: 'keeco-memory-ui',
    inject: ['uiSurfaces'],
    apply(ctx) {
      for (const entry of entries) ctx.uiSurfaces.register(ctx, entry);
    }
  };
}
