import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { ConversationContentButton } from '@keeco/components/advanced/ConversationContent';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { Button } from '@keeco/components/basic/Controls';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { readProjectFile } from '@keeco/plugins/projects/client/projectApi';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useProjectOpen } from '@keeco/shared/pluginUI/fileNavigation';
import type { SavedProjectFile } from './callFilePresentation';

export type ProjectFileAction = (path: string) => (() => void) | undefined;

export function useTurnProjectFiles(
  projectId: string | null | undefined,
  files?: readonly SavedProjectFile[]
) {
  const workspace = useProjectOpen();
  const lookup = useMemo(() => new Map(files?.map((file) => [file.path, file])), [files]);
  const requestRef = useRef<AbortController | null>(null);
  const [failedPath, setFailedPath] = useState<string>();
  useEffect(() => () => requestRef.current?.abort(), [projectId]);
  const fileAction = useCallback<ProjectFileAction>(
    (path) => {
      const saved = lookup.get(path);
      if (!workspace || !projectId || !saved) return;
      return () => {
        requestRef.current?.abort();
        const request = new AbortController();
        requestRef.current = request;
        setFailedPath(undefined);
        // Older receipts record the saved file but omit the project ID. A session can move.
        void readProjectFile(projectId, path, 0, saved.version, request.signal)
          .then(({ file }) => {
            if (request.signal.aborted) return;
            if (
              file.path !== saved.path ||
              file.lifecycle !== 'alive' ||
              file.version !== saved.version ||
              file.digest.replace(/^sha256:/, '') !== saved.digest.replace(/^sha256:/, '')
            ) {
              setFailedPath(path);
              return;
            }
            workspace.openProjectFile(projectId, path, { preview: true });
          })
          .catch(() => {
            if (!request.signal.aborted) setFailedPath(path);
          });
      };
    },
    [lookup, projectId, workspace]
  );
  return {
    fileAction: workspace && projectId && lookup.size ? fileAction : undefined,
    failedPath,
    browse:
      workspace?.openProjectFiles && projectId
        ? () => workspace.openProjectFiles?.(projectId)
        : undefined
  };
}

export function TurnProjectFiles({
  files,
  fileAction,
  failedPath,
  browse,
  list
}: {
  files: readonly SavedProjectFile[];
  fileAction: ProjectFileAction;
  failedPath: string | undefined;
  browse: (() => void) | undefined;
  list: boolean;
}) {
  return files.map(({ path }) => {
    const parts = path.split('/');
    const name = parts.pop()!;
    return (
      <li className="sess-project-file" key={path}>
        <ConversationContentButton
          kind="file"
          compact={list}
          className="sess-file-card"
          title={path}
          aria-label={interfaceCopy('打开文件 {{v0}}', { v0: path })}
          onClick={fileAction(path)}
        >
          <span className="sess-file-line">
            <FileTypeIcon name={name} size={24} />
            <span className="sess-file-text">
              <span className="sess-file-name">{name}</span>
              {parts.length ? <span className="sess-file-meta">{parts.join('/')}</span> : null}
            </span>
            <span className="sess-project-file-open" aria-hidden>
              {!list && interfaceCopy('打开')}
              <ArrowUpRight size={14} />
            </span>
          </span>
        </ConversationContentButton>
        {failedPath === path ? (
          <StatusNotice
            tone="error"
            actions={
              browse && (
                <Button size="small" type="link" onClick={browse}>
                  {interfaceCopy('浏览项目文件')}
                </Button>
              )
            }
          >
            {interfaceCopy('无法打开保存时的文件。请检查文件是否已移动、更新或失去访问权限。')}
          </StatusNotice>
        ) : null}
      </li>
    );
  });
}
