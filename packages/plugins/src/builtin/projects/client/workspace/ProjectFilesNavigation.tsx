import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ProjectFileTree } from './ProjectFileTree';
import { useProjectReferences } from './useProjectReferences';
import { Button } from '@keeco/components/basic';
import { IconButton } from '@keeco/components/basic/Controls';
import { Link2 } from 'lucide-react';
import { useProjectOpen } from '@keeco/shared/pluginUI/fileNavigation';
import { ProjectReferences } from './ProjectReferenceManager';
import './ProjectReferences.css';

export function ProjectFilesNavigation({
  projectId,
  selectedPath
}: {
  projectId: string;
  selectedPath?: string;
}) {
  useInterfaceLanguage();
  const references = useProjectReferences(projectId);
  const host = useProjectOpen();
  return (
    <ProjectFileTree
      projectId={projectId}
      selectedPath={selectedPath}
      references={references.references}
      toolbar={
        <IconButton
          label={interfaceCopy('管理项目参考')}
          icon={<Link2 size={15} />}
          onClick={() => host?.openProjectFiles?.(projectId)}
        />
      }
      notice={
        references.error ? (
          <p role="alert">
            {interfaceCopy('项目参考加载失败：')}
            {references.error} <Button onClick={references.retry}>{interfaceCopy('重试')}</Button>
          </p>
        ) : !references.references ? (
          <p role="status">{interfaceCopy('读取项目参考…')}</p>
        ) : undefined
      }
    />
  );
}

export function ProjectFilesHome({ projectId }: { projectId: string }) {
  useInterfaceLanguage();
  const state = useProjectReferences(projectId);
  return (
    <div className="project-files-home">
      {state.error ? (
        <p role="alert">
          {state.error} <Button onClick={state.retry}>{interfaceCopy('重试')}</Button>
        </p>
      ) : !state.references ? (
        <p role="status">{interfaceCopy('读取项目文件…')}</p>
      ) : (
        <ProjectReferences key={projectId} projectId={projectId} active={state.active} />
      )}
    </div>
  );
}
