import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState, type ReactNode } from 'react';
import { PersonalFilesBrowser } from '../workspace/PersonalFilesBrowser';
import { ProjectFileTree } from '../workspace/ProjectFileTree';

export function SessionFilesPane({
  children,
  projectId
}: {
  children: ReactNode;
  projectId?: string;
}) {
  const [source, setSource] = useState<'session' | 'personal' | 'project'>('session');
  const [visited, setVisited] = useState(false);
  return (
    <div className="sess-files-pane">
      <nav aria-label="文件来源" className="sess-file-sources">
        {projectId && (
          <ControlButton
            htmlType="button"
            aria-pressed={source === 'project'}
            onClick={() => setSource('project')}
          >
            项目文件
          </ControlButton>
        )}
        <ControlButton
          htmlType="button"
          aria-pressed={source === 'session'}
          onClick={() => setSource('session')}
        >
          会话文件
        </ControlButton>
        <ControlButton
          htmlType="button"
          aria-pressed={source === 'personal'}
          onClick={() => {
            setSource('personal');
            setVisited(true);
          }}
        >
          我的文件
        </ControlButton>
      </nav>
      {projectId && (
        <div hidden={source !== 'project'}>
          <ProjectFileTree key={projectId} projectId={projectId} />
        </div>
      )}
      <div hidden={source !== 'session'}>{children}</div>
      {visited ? (
        <div hidden={source !== 'personal'}>
          <PersonalFilesBrowser compact />
        </div>
      ) : null}
    </div>
  );
}
