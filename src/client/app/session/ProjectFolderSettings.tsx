import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import type { ProjectView } from '@keeco/contracts';
import { Button, Modal } from '@keeco/components/basic';
import { ContentState } from '@keeco/components/basic/ContentState';

import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { projectMessage, useProjectsCatalog } from './ProjectControls';
import {
  announceProjectsChanged,
  chooseProjectFolder,
  updateProjectFolder,
  type LocalFolderSelection
} from '@keeco/plugins/projects/client/projectApi';

export function ProjectFolderSettings({
  project,
  onChanged,
  onBrowse,
  compact = false
}: {
  project: ProjectView;
  onChanged: (project: ProjectView) => void;
  onBrowse: () => void;
  compact?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const catalog = useProjectsCatalog();
  const [selection, setSelection] = useState<LocalFolderSelection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canChange = catalog.localFoldersAvailable && project.lifecycle === 'active';
  async function choose() {
    setBusy(true);
    setError('');
    try {
      const result = await chooseProjectFolder();
      if (result.selection) setSelection(result.selection);
    } catch (cause) {
      setError(projectMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function save(token: string | null) {
    setBusy(true);
    setError('');
    try {
      const result = await updateProjectFolder(project, token);
      onChanged(result.project);
      setSelection(undefined);
      announceProjectsChanged();
      window.dispatchEvent(new CustomEvent('keeco-project-folder-changed', { detail: project.id }));
      window.dispatchEvent(new CustomEvent('keeco-project-files-changed', { detail: project.id }));
    } catch (cause) {
      setError(projectMessage(cause));
      throw cause;
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {compact ? (
        <div className="sess-project-folder-compact">
          <p className={project.localFolder ? 'sess-project-folder-path' : 'sess-muted'}>
            {project.localFolder?.path ?? interfaceCopy('未关联文件夹')}
          </p>
          <div className="sess-project-folder-actions">
            <Button type="text" onClick={onBrowse} data-project-entry="files">
              {interfaceCopy('浏览文件')}
            </Button>
            {canChange ? (
              <Button type="text" disabled={busy} onClick={() => void choose()}>
                {project.localFolder ? interfaceCopy('更换文件夹') : interfaceCopy('关联文件夹')}
              </Button>
            ) : null}
            {canChange && project.localFolder ? (
              <ConfirmActionButton
                disabled={busy}
                confirmTitle={interfaceCopy('取消关联文件夹？')}
                confirmContent={interfaceCopy(
                  '后续会话和文件操作将不再使用此目录，原文件夹及其中的文件会保留。'
                )}
                onConfirm={() => save(null)}
              >
                {interfaceCopy('取消关联')}
              </ConfirmActionButton>
            ) : null}
          </div>
          {error ? (
            <StatusNotice as="p" tone="error" role="alert">
              {error}
            </StatusNotice>
          ) : null}
        </div>
      ) : !project.localFolder ? (
        <ContentState
          layout="fill"
          title={interfaceCopy('未关联文件夹')}
          description={
            catalog.localFoldersAvailable
              ? '关联本机文件夹后，可在项目中浏览文件并继续相关工作。'
              : '在桌面客户端中关联本机文件夹，即可在项目中浏览和使用其中的文件。'
          }
          actions={
            canChange ? (
              <Button type="primary" disabled={busy} onClick={() => void choose()}>
                {interfaceCopy('关联文件夹')}
              </Button>
            ) : (
              <Button variant="outlined" onClick={onBrowse}>
                {interfaceCopy('浏览项目文件')}
              </Button>
            )
          }
        />
      ) : (
        <section className="sess-project-folder" aria-label={interfaceCopy('项目文件夹')}>
          <spectrumIcons.folder size={24} aria-hidden="true" />
          <div>
            <h3>
              {project.localFolder ? interfaceCopy('已关联文件夹') : interfaceCopy('未关联文件夹')}
            </h3>
            {project.localFolder ? (
              <p className="sess-project-folder-path">{project.localFolder.path}</p>
            ) : null}
            {error ? (
              <StatusNotice as="p" tone="error" role="alert">
                {error}
              </StatusNotice>
            ) : null}
          </div>
          <div className="sess-project-folder-actions">
            {project.localFolder ? (
              <Button variant="outlined" onClick={onBrowse}>
                {interfaceCopy('浏览文件')}
              </Button>
            ) : null}
            {canChange ? (
              <Button variant="outlined" disabled={busy} onClick={() => void choose()}>
                {project.localFolder ? interfaceCopy('更换文件夹') : interfaceCopy('关联文件夹')}
              </Button>
            ) : null}
            {canChange && project.localFolder ? (
              <ConfirmActionButton
                variant="outlined"
                disabled={busy}
                confirmTitle="取消关联文件夹？"
                confirmContent="后续会话和文件操作将不再使用此目录，原文件夹及其中的文件会保留。"
                onConfirm={() => save(null)}
              >
                {interfaceCopy('取消关联')}
              </ConfirmActionButton>
            ) : null}
          </div>
        </section>
      )}
      {!compact && !project.localFolder && error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      ) : null}
      <Modal
        title={project.localFolder ? interfaceCopy('更换关联文件夹') : interfaceCopy('关联文件夹')}
        overlaySize="compact"
        open={!!selection}
        onCancel={() => {
          if (!busy) setSelection(undefined);
        }}
        onOk={() => {
          if (selection && !busy) void save(selection.token).catch(() => {});
        }}
        okText={interfaceCopy('保存')}
        cancelText={interfaceCopy('取消')}
        confirmLoading={busy}
      >
        <p className="sess-project-folder-path">{selection?.path}</p>
        <p className="sess-muted">
          {interfaceCopy(
            '保存后，本项目的后续会话与文件操作将使用此文件夹。已有文件不会搬移或删除。'
          )}
        </p>
        {error ? (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        ) : null}
      </Modal>
    </>
  );
}
