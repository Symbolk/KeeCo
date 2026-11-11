import { sessionTitle } from './sessionTitle';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Dropdown } from '@keeco/components/basic';
import { ChevronDown } from 'lucide-react';
import type { ProjectView } from '@keeco/contracts';
import { ProjectMark } from './ProjectAppearance';
import {
  getProject,
  listProjectSessions,
  projectHref
} from '@keeco/plugins/builtin/projects/client/projectApi';
import { projectMessage } from './ProjectControls';

export function SessionProjectBreadcrumb({
  projectId,
  sessionId,
  children
}: {
  projectId: string;
  sessionId: string;
  children: ReactNode;
}) {
  useInterfaceLanguage();
  const [project, setProject] = useState<ProjectView>();
  const [revision, setRevision] = useState(0);
  const name = project?.name ?? interfaceCopy('项目');
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<
    Awaited<ReturnType<typeof listProjectSessions>>['sessions']
  >([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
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
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError('');
    void listProjectSessions(projectId)
      .then((result) => {
        if (active) setSessions(result.sessions);
      })
      .catch((cause) => {
        if (active) setError(projectMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, projectId]);
  return (
    <nav className="sess-project-breadcrumb" aria-label={interfaceCopy('项目与会话')}>
      <Link className="sess-project-breadcrumb-link" to={projectHref(projectId)} title={name}>
        <ProjectMark appearance={project?.appearance} size={14} />
        <span>{name}</span>
      </Link>
      <span className="sess-project-breadcrumb-separator" aria-hidden="true">
        /
      </span>
      <Dropdown
        open={open}
        onOpenChange={setOpen}
        trigger={['click']}
        placement="bottomLeft"
        menu={{
          selectedKeys: [sessionId],
          className: 'sess-project-session-menu',
          items: loading
            ? [{ key: 'loading', label: interfaceCopy('读取会话…'), disabled: true }]
            : error
              ? [{ key: 'error', label: error, disabled: true }]
              : sessions.length
                ? sessions.map((entry) => ({
                    key: entry.id,
                    label: (
                      <Link to={`/session/${encodeURIComponent(entry.id)}`} title={entry.title}>
                        {sessionTitle(entry)}
                      </Link>
                    )
                  }))
                : [{ key: 'empty', label: interfaceCopy('暂无会话'), disabled: true }],
          onClick: () => setOpen(false)
        }}
      >
        <ControlButton
          htmlType="button"
          className="sess-project-session-trigger"
          aria-label={interfaceCopy('切换项目会话')}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <span>{children}</span>
          <ChevronDown size={13} />
        </ControlButton>
      </Dropdown>
    </nav>
  );
}
