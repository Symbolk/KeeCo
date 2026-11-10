import { lazy, Suspense, type ComponentProps } from 'react';
import { CollaborationResourceWorkspace } from './CollaborationResourceWorkspace';
import { CollaborationArtifactWorkspace } from './collaborationArtifactWorkspace';

// Explicit local-only fixtures exercise the production workspace, not a separate mock UI.
const DesignFixture = import.meta.env.DEV
  ? lazy(() => import('./dev/ArtifactDesignFixture'))
  : null;

export function CollaborationArtifactExplorer(
  props: ComponentProps<typeof CollaborationArtifactWorkspace> & {
    onFixtureCountChange?: (count: number) => void;
    persistent?: boolean;
  }
) {
  if (DesignFixture && new URLSearchParams(window.location.search).has('designData')) {
    return (
      <Suspense fallback={<p>正在加载演示成果…</p>}>
        <DesignFixture {...props} />
      </Suspense>
    );
  }
  return props.persistent && props.collaborationId ? (
    <CollaborationResourceWorkspace
      {...props}
      collaborationId={props.collaborationId}
      kind="artifact"
    />
  ) : (
    <CollaborationArtifactWorkspace {...props} />
  );
}
