import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import type { ProjectMaterialView } from '@keeco/contracts';
import {
  getProject,
  listProjectMaterials
} from '@keeco/plugins/builtin/projects/client/projectApi';

const changedEvent = 'keeco-project-references-changed';
export function announceProjectReferencesChanged(projectId: string) {
  window.dispatchEvent(new CustomEvent(changedEvent, { detail: projectId }));
}
// UI location only, deliberately outside the valid relative file-path namespace.
export const projectReferenceKey = (id: string) => `/reference/${id}`;
export function useProjectReferences(projectId: string) {
  useInterfaceLanguage();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    projectId: string;
    references: ProjectMaterialView[];
    active: boolean;
    error?: string;
  }>();
  useEffect(() => {
    const changed = (event: Event) => {
      if (
        event.type === 'keeco-projects-changed' ||
        (event as CustomEvent<string>).detail === projectId
      )
        setRevision((value) => value + 1);
    };
    window.addEventListener(changedEvent, changed);
    window.addEventListener('keeco-projects-changed', changed);
    return () => {
      window.removeEventListener(changedEvent, changed);
      window.removeEventListener('keeco-projects-changed', changed);
    };
  }, [projectId]);
  useEffect(() => {
    let live = true;
    setState(undefined);
    void Promise.all([getProject(projectId), listProjectMaterials(projectId)])
      .then(([{ project }, { materials }]) => {
        if (live)
          setState({
            projectId,
            active: project.lifecycle === 'active',
            references: materials.filter((item) => item.lifecycle === 'active')
          });
      })
      .catch((error: unknown) => {
        if (live)
          setState({
            projectId,
            references: [],
            active: false,
            error: error instanceof Error ? error.message : interfaceCopy('项目参考加载失败')
          });
      });
    return () => {
      live = false;
    };
  }, [projectId, revision]);
  const current = state?.projectId === projectId ? state : undefined;
  return {
    references: current?.references,
    active: current?.active ?? false,
    error: current?.error,
    retry: () => setRevision((value) => value + 1)
  };
}
