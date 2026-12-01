import { useEffect, useState } from 'react';
import { Button, ContentState } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { getProject } from '@keeco/plugins/projects/client/projectApi';
import { projectMessage } from './ProjectControls';

/** A project draft needs permission checks, without a second project home. */
export function ProjectConversationStart({
  projectId,
  onAvailability
}: {
  projectId: string;
  onAvailability: (ready: boolean) => void;
}) {
  useInterfaceLanguage();
  const [status, setStatus] = useState<'loading' | 'active' | 'archived' | 'error'>('loading');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener('keeco-projects-changed', refresh);
    return () => window.removeEventListener('keeco-projects-changed', refresh);
  }, []);
  useEffect(() => {
    let current = true;
    onAvailability(false);
    setStatus('loading');
    void getProject(projectId)
      .then(({ project }) => {
        if (!current) return;
        setStatus(project.lifecycle);
        onAvailability(project.lifecycle === 'active');
      })
      .catch((cause) => {
        if (!current) return;
        setError(projectMessage(cause));
        setStatus('error');
      });
    return () => {
      current = false;
    };
  }, [projectId, onAvailability, revision]);
  if (status === 'active') return null;
  return (
    <ContentState
      busy={status === 'loading'}
      tone={status === 'error' ? 'error' : 'neutral'}
      title={
        status === 'error'
          ? error
          : interfaceCopy(
              status === 'loading'
                ? '读取项目…'
                : '项目已归档，历史会话仍然保留。恢复后可以继续工作。'
            )
      }
      actions={
        status === 'error' ? (
          <Button type="primary" onClick={() => setRevision((value) => value + 1)}>
            {interfaceCopy('重试')}
          </Button>
        ) : undefined
      }
    />
  );
}
