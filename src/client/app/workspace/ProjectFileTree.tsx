import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Folder, GitBranch } from 'lucide-react';
import type { ProjectFileEntry } from '@keeco/contracts';
import { listProjectFiles } from '../session/projectApi';
import { useProjectOpen } from './FileOpenContext';
import './WorkspaceFiles.css';

export function ProjectFileTree({ projectId }: { projectId: string }) {
  const open = useProjectOpen();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === projectId) setRevision((value) => value + 1);
    };
    window.addEventListener('keeco-project-files-changed', changed);
    return () => window.removeEventListener('keeco-project-files-changed', changed);
  }, [projectId]);
  return (
    <nav className="workspace-tree" aria-label="项目文件树">
      <ControlButton htmlType="button" onClick={() => open?.openGit(projectId)}>
        <GitBranch size={15} />
        源代码管理
      </ControlButton>
      <Directory
        projectId={projectId}
        prefix=""
        revision={revision}
        onOpen={(path) => open?.openProjectFile(projectId, path)}
      />
    </nav>
  );
}
function Directory({
  projectId,
  prefix,
  revision,
  onOpen
}: {
  projectId: string;
  prefix: string;
  revision: number;
  onOpen: (path: string) => void;
}) {
  const [entries, setEntries] = useState<ProjectFileEntry[]>();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void listProjectFiles(projectId, prefix)
      .then((result) => {
        if (active) {
          setEntries(result.entries);
          setTruncated(result.truncated);
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : '目录读取失败');
      });
    return () => {
      active = false;
    };
  }, [projectId, prefix, revision, retry]);
  if (error)
    return (
      <div role="alert">
        {error}
        <ControlButton htmlType="button" onClick={() => setRetry((v) => v + 1)}>
          重试
        </ControlButton>
      </div>
    );
  if (!entries) return <p role="status">读取目录…</p>;
  return (
    <ul>
      {[...entries]
        .sort((a, b) =>
          a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1
        )
        .map((entry) => {
          const path = prefix ? `${prefix}/${entry.name}` : entry.name;
          const folder = entry.kind === 'directory';
          const isOpen = expanded.includes(entry.name);
          return (
            <li key={path}>
              <ControlButton
                htmlType="button"
                title={path}
                aria-expanded={folder ? isOpen : undefined}
                onClick={() =>
                  folder
                    ? setExpanded((current) =>
                        isOpen
                          ? current.filter((item) => item !== entry.name)
                          : [...current, entry.name]
                      )
                    : onOpen(path)
                }
              >
                {folder ? (
                  <>
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Folder size={15} />
                  </>
                ) : (
                  <FileText size={15} />
                )}
                <span>{entry.name}</span>
              </ControlButton>
              {folder && isOpen && (
                <Directory
                  projectId={projectId}
                  prefix={path}
                  revision={revision}
                  onOpen={onOpen}
                />
              )}
            </li>
          );
        })}
      {!entries.length && <li>此目录为空</li>}
      {truncated && <li>仅显示前 2000 项</li>}
    </ul>
  );
}
