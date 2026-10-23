import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { TextInput, MultilineInput } from '@keeco/components/basic/TextFields';
import type { ProjectCatalogView, ProjectGitBranchesReview, ProjectView } from '@keeco/contracts';
import { createClientIdempotencyKey } from '@keeco/shared/api';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Modal, PickerPopover } from '@keeco/components/basic';
import { Check, ChevronDown, Folder, FolderOpen, GitBranch, Monitor, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  announceProjectsChanged,
  chooseProjectFolder,
  createFolderProject,
  createProject,
  getProject,
  getProjectBranches,
  listProjects,
  type LocalFolderSelection
} from './projectApi';
import { ProjectGitBranchDialog } from '../workspace/ProjectGitBranchDialog';
import { useSharedSessionLayout } from './SessionLayout';
import './projects.css';

export const projectMessage = (error: unknown) =>
  error instanceof Error ? error.message : interfaceCopy('操作失败，请重试。');

export function useProjectsCatalog() {
  useInterfaceLanguage();
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [available, setAvailable] = useState(false);
  const [unavailableReason, setUnavailableReason] =
    useState<ProjectCatalogView['unavailableReason']>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [localFoldersAvailable, setLocalFoldersAvailable] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = () => setRevision((value) => value + 1);
    window.addEventListener('keeco-projects-changed', changed);
    return () => window.removeEventListener('keeco-projects-changed', changed);
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void listProjects()
      .then((result) => {
        if (active) {
          setProjects(result.projects);
          setAvailable(result.available);
          setLocalFoldersAvailable(result.localFoldersAvailable === true);
          setUnavailableReason(result.unavailableReason);
        }
      })
      .catch((error) => {
        if (active) setError(projectMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return {
    projects,
    available,
    localFoldersAvailable,
    unavailableReason,
    loading,
    error,
    revision,
    retry: () => setRevision((value) => value + 1)
  };
}

/** Shared by sidebar and composer; the callback runs only with the server's project ID. */
export function CreateProjectDialog({
  open,
  onClose,
  onCreated,
  useImmediately = false,
  initialName = ''
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (project: ProjectView) => void;
  useImmediately?: boolean;
  initialName?: string;
}) {
  useInterfaceLanguage();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [folder, setFolder] = useState<LocalFolderSelection>();
  const [foldersAvailable, setFoldersAvailable] = useState(false);
  const commandKey = useRef('');
  const working = useRef(false);
  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setDescription('');
    setError('');
    setFolder(undefined);
    setFoldersAvailable(false);
    let active = true;
    void listProjects()
      .then((catalog) => {
        if (active) setFoldersAvailable(catalog.localFoldersAvailable === true);
      })
      .catch(() => {});
    commandKey.current = createClientIdempotencyKey('create-project');
    return () => {
      active = false;
    };
  }, [open, initialName]);
  async function chooseFolder() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const { selection } = await chooseProjectFolder();
      if (selection) {
        setFolder(selection);
        setName((current) => (current.trim() ? current : selection.name.slice(0, 120)));
        commandKey.current = createClientIdempotencyKey('create-project');
      }
    } catch (cause) {
      setError(projectMessage(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function save() {
    if (working.current || !name.trim()) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const body = {
        name: name.trim(),
        description,
        commandKey: commandKey.current
      };
      const { project } = folder
        ? await createFolderProject({ ...body, selectionToken: folder.token })
        : await createProject(body);
      announceProjectsChanged();
      onCreated(project);
    } catch (cause) {
      setError(projectMessage(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      title={interfaceCopy('新建项目')}
      overlaySize="compact"
      open={open}
      onCancel={() => {
        if (!busy) onClose();
      }}
      onOk={() => void save()}
      okText={useImmediately ? interfaceCopy('创建并使用') : interfaceCopy('创建项目')}
      cancelText={interfaceCopy('取消')}
      confirmLoading={busy}
      okButtonProps={{ disabled: !name.trim(), type: 'text', className: 'sess-project-submit' }}
    >
      <div className="sess-project-form">
        {foldersAvailable ? (
          <div className="sess-project-folder-selection">
            <ControlButton
              htmlType="button"
              className="sess-text-button"
              disabled={busy}
              onClick={() => void chooseFolder()}
            >
              <FolderOpen size={16} />
              {folder ? interfaceCopy('更换文件夹') : interfaceCopy('从本地文件夹创建')}
            </ControlButton>
            {folder ? (
              <>
                <p className="sess-project-folder-path" title={folder.path}>
                  {folder.path}
                </p>
                <ControlButton
                  className="sess-text-button"
                  disabled={busy}
                  onClick={() => {
                    setFolder(undefined);
                    commandKey.current = createClientIdempotencyKey('create-project');
                  }}
                >
                  {interfaceCopy('取消关联文件夹')}
                </ControlButton>
                <p className="sess-muted">
                  {interfaceCopy(
                    '关联原文件夹，可读取、修改代码并查看差异。测试在断网快照中执行，生成文件不会回写原目录。'
                  )}
                </p>
              </>
            ) : null}
          </div>
        ) : null}
        <label>
          {interfaceCopy('项目名称')}
          <TextInput
            autoFocus
            maxLength={120}
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          {interfaceCopy('项目说明（可选）')}
          <MultilineInput
            rows={4}
            maxLength={12000}
            value={description}
            disabled={busy}
            placeholder={interfaceCopy('记录项目目标、背景和需要遵循的要求')}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <p className="sess-muted">
          {useImmediately
            ? interfaceCopy('创建后将选中此项目，保留当前草稿与附件。')
            : interfaceCopy('整理相关会话与资料，不需要先关联代码仓库。')}
        </p>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

export function ProjectPicker({
  projectId,
  disabled,
  disabledReason,
  onSelect,
  label = interfaceCopy('选择项目'),
  triggerLabel,
  allowCreate = true
}: {
  projectId: string | null;
  disabled?: boolean;
  disabledReason?: string;
  onSelect: (project: ProjectView | null) => void;
  label?: string;
  triggerLabel?: string;
  allowCreate?: boolean;
}) {
  useInterfaceLanguage();
  const catalog = useProjectsCatalog();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [current, setCurrent] = useState<ProjectView>();
  useEffect(() => {
    let active = true;
    setCurrent(undefined);
    if (projectId)
      void getProject(projectId)
        .then((result) => {
          if (active) setCurrent(result.project);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectId, catalog.revision]);
  const selected = catalog.projects.find((project) => project.id === projectId) ?? current;
  const candidates = catalog.projects.filter(
    (project) =>
      project.lifecycle === 'active' &&
      project.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  );
  function choose(project: ProjectView | null) {
    setOpen(false);
    setSearch('');
    onSelect(project);
  }
  return (
    <>
      <PickerPopover
        overlaySize="compact"
        open={open && !disabled}
        onOpenChange={setOpen}
        trigger="click"
        placement="topLeft"
        content={
          <div
            className="sess-project-picker"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpen(false);
            }}
          >
            <label className="sess-project-search">
              <UnifiedSearchInput
                variant="borderless"
                autoFocus
                aria-label={interfaceCopy('搜索项目')}
                placeholder={interfaceCopy('搜索项目')}
                value={search}
                onChange={(value) => setSearch(value)}
              />
            </label>
            <div
              className="sess-project-picker-list"
              role="group"
              aria-label={interfaceCopy('可用项目')}
            >
              {catalog.loading ? (
                <p role="status" className="sess-muted">
                  {interfaceCopy('读取项目…')}
                </p>
              ) : null}
              {catalog.error ? (
                <p role="alert">
                  {catalog.error}
                  <ControlButton className="sess-text-button" onClick={catalog.retry}>
                    {interfaceCopy('重试')}
                  </ControlButton>
                </p>
              ) : null}
              {candidates.map((project) => (
                <ControlButton
                  key={project.id}
                  htmlType="button"
                  className="sess-project-option"
                  aria-pressed={project.id === projectId}
                  onClick={() => choose(project)}
                >
                  <Folder size={16} />
                  <span>{project.name}</span>
                  {project.id === projectId ? <Check size={16} /> : null}
                </ControlButton>
              ))}
              {!catalog.loading && !catalog.error && !catalog.available ? (
                <p role="status" className="sess-muted">
                  {interfaceCopy('项目暂不可用，请稍后重试。')}
                </p>
              ) : !catalog.loading && !catalog.error && !candidates.length ? (
                <p className="sess-muted">{interfaceCopy('没有找到项目')}</p>
              ) : null}
            </div>
            <div className="sess-project-picker-footer">
              {selected ? (
                <ProjectFileEntry project={selected} onOpen={() => setOpen(false)} />
              ) : null}
              {allowCreate && catalog.available ? (
                <ControlButton
                  htmlType="button"
                  className="sess-project-option"
                  onClick={() => {
                    setOpen(false);
                    setCreating(true);
                  }}
                >
                  <Plus size={16} />
                  {interfaceCopy('新建项目')}
                </ControlButton>
              ) : null}
              {projectId ? (
                <ControlButton
                  htmlType="button"
                  className="sess-project-option"
                  onClick={() => choose(null)}
                >
                  <X size={16} />
                  <span>{interfaceCopy('清除项目选择')}</span>
                </ControlButton>
              ) : null}
            </div>
          </div>
        }
      >
        <ControlButton
          htmlType="button"
          className="sess-project-trigger"
          aria-label={label}
          aria-expanded={open}
          disabled={disabled}
          title={disabledReason}
        >
          <Folder size={16} />
          <span>
            {triggerLabel ??
              (projectId
                ? (selected?.name ?? interfaceCopy('项目不可用'))
                : interfaceCopy('选择项目'))}
          </span>
          <ChevronDown size={13} />
        </ControlButton>
      </PickerPopover>
      {selected ? (
        selected.localFolder ? (
          <LocalProjectContext
            key={`${selected.id}:${selected.localFolder.path}`}
            project={selected}
          />
        ) : (
          <span
            className="sess-project-local-context"
            title={catalog.localFoldersAvailable ? undefined : window.location.host}
          >
            <Monitor size={14} />
            {catalog.loading
              ? interfaceCopy('读取环境…')
              : catalog.error
                ? interfaceCopy('环境未知')
                : catalog.localFoldersAvailable
                  ? interfaceCopy('当前设备')
                  : interfaceCopy('远程环境')}
          </span>
        )
      ) : null}
      <CreateProjectDialog
        open={creating}
        useImmediately
        initialName={search}
        onClose={() => setCreating(false)}
        onCreated={(project) => {
          setCreating(false);
          choose(project);
        }}
      />
    </>
  );
}

function ProjectFileEntry({ project, onOpen }: { project: ProjectView; onOpen: () => void }) {
  useInterfaceLanguage();
  const layout = useSharedSessionLayout();
  return layout?.openProjectFiles ? (
    <ControlButton
      className="sess-project-option"
      onClick={() => {
        onOpen();
        layout.openProjectFiles?.(project.id, project.name);
      }}
    >
      <FolderOpen size={15} />
      {interfaceCopy('浏览项目文件')}
    </ControlButton>
  ) : null;
}

function LocalProjectContext({ project }: { project: ProjectView }) {
  useInterfaceLanguage();
  const [branches, setBranches] = useState<ProjectGitBranchesReview>();
  const [branchOpen, setBranchOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === project.id) setRevision((value) => value + 1);
    };
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener('keeco-project-files-changed', changed);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('keeco-project-files-changed', changed);
      window.removeEventListener('focus', refresh);
    };
  }, [project.id]);
  useEffect(() => {
    let active = true;
    void getProjectBranches(project.id)
      .then((review) => {
        if (active) setBranches(review);
      })
      .catch(() => {
        if (active) setBranches(undefined);
      });
    return () => {
      active = false;
    };
  }, [project.id, project.localFolder?.path, revision]);
  return (
    <div className="sess-project-local-context">
      <span>
        <Monitor size={14} />
        {interfaceCopy('当前设备')}
      </span>
      {branches?.branches.length ? (
        <ControlButton
          htmlType="button"
          className="sess-text-button"
          aria-label={interfaceCopy('当前分支：{{v0}}，切换分支', {
            v0: branches.current ?? interfaceCopy('游离 HEAD')
          })}
          aria-haspopup="dialog"
          aria-expanded={branchOpen}
          onClick={() => setBranchOpen(true)}
          title={branches.current ?? interfaceCopy('游离 HEAD')}
        >
          <GitBranch size={14} />
          <span className="sess-project-git-summary">
            {branches.current ?? interfaceCopy('游离 HEAD')}
          </span>
          <ChevronDown size={13} />
        </ControlButton>
      ) : null}
      <ProjectGitBranchDialog
        projectId={project.id}
        open={branchOpen}
        allowCreate={false}
        onClose={() => setBranchOpen(false)}
        onComplete={(result) => {
          setBranches(
            (review) => review && { ...review, current: result.branch, head: result.head }
          );
          setBranchOpen(false);
        }}
      />
    </div>
  );
}
