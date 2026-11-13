import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectView } from '@keeco/contracts';
import { ProjectMark } from './ProjectAppearance';
import { getProject, projectHref } from '@keeco/plugins/builtin/projects/client/projectApi';

export function SessionProjectTitle({ projectId }: { projectId: string }) {
  useInterfaceLanguage();
  const [project, setProject] = useState<ProjectView>();
  const [revision, setRevision] = useState(0);
  const name = project?.name ?? interfaceCopy('项目');
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener('keeco-projects-changed', refresh);
    return () => window.removeEventListener('keeco-projects-changed', refresh);
  }, []);
  useEffect(() => {
    let active = true;
    setProject(undefined);
    void getProject(projectId)
      .then(({ project }) => {
        if (active) setProject(project);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectId, revision]);
  return (
    <Link className="sess-project-title" to={projectHref(projectId)} title={name}>
      <ProjectMark appearance={project?.appearance} size={16} />
      <span>{name}</span>
    </Link>
  );
}
