import type { ComponentProps } from 'react';
import { CollaborationResourceWorkspace } from './CollaborationResourceWorkspace';
import { CollaborationArtifactWorkspace } from './collaborationArtifactWorkspace';

export function CollaborationArtifactExplorer(
  props: ComponentProps<typeof CollaborationArtifactWorkspace> & {
    persistent?: boolean;
  }
) {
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
