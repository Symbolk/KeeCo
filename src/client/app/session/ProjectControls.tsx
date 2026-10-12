import type { ProjectCatalogView, ProjectView } from '@keeco/contracts';
import { createClientIdempotencyKey } from '@keeco/shared/api';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Modal, Popover } from '@keeco/components/basic';
import { Check, ChevronDown, Folder, Plus, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { announceProjectsChanged, createProject, getProject, listProjects } from './projectApi';
import './projects.css';

export const projectMessage = (error: unknown) =>
  error instanceof Error ? error.message : '操作失败，请重试。';

export function useProjectsCatalog() {
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [available, setAvailable] = useState(false);
  const [unavailableReason, setUnavailableReason] =
    useState<ProjectCatalogView['unavailableReason']>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const commandKey = useRef('');
  const working = useRef(false);
  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setDescription('');
    setError('');
    commandKey.current = createClientIdempotencyKey('create-project');
  }, [open, initialName]);
  async function save() {
    if (working.current || !name.trim()) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const { project } = await createProject({
        name: name.trim(),
        description,
        commandKey: commandKey.current
      });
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
      title="新建项目"
      open={open}
      onCancel={() => {
        if (!busy) onClose();
      }}
      onOk={() => void save()}
      okText={useImmediately ? '创建并使用' : '创建项目'}
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{ disabled: !name.trim(), type: 'text', className: 'sess-project-submit' }}
    >
      <div className="sess-project-form">
        <label>
          项目名称
          <input
            autoFocus
            maxLength={120}
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          项目说明（可选）
          <textarea
            rows={4}
            maxLength={12000}
            value={description}
            disabled={busy}
            placeholder="记录项目目标、背景和需要遵循的要求"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <p className="sess-muted">
          {useImmediately
            ? '创建后将选中此项目，保留当前草稿与附件。'
            : '整理相关会话与资料，不需要先关联代码仓库。'}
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
  label = '选择项目',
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
  if (!catalog.loading && !catalog.available && !catalog.error && !projectId) return null;
  function choose(project: ProjectView | null) {
    setOpen(false);
    setSearch('');
    onSelect(project);
  }
  return (
    <>
      <Popover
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
              <Search size={15} />
              <UnifiedSearchInput
                autoFocus
                aria-label="搜索项目"
                placeholder="搜索项目"
                value={search}
                onChange={(value) => setSearch(value)}
              />
            </label>
            <div className="sess-project-picker-list" role="group" aria-label="可用项目">
              {catalog.loading ? (
                <p role="status" className="sess-muted">
                  读取项目…
                </p>
              ) : null}
              {catalog.error ? (
                <p role="alert">
                  {catalog.error}
                  <button className="sess-text-button" onClick={catalog.retry}>
                    重试
                  </button>
                </p>
              ) : null}
              {candidates.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  className="sess-project-option"
                  aria-pressed={project.id === projectId}
                  onClick={() => choose(project)}
                >
                  <Folder size={16} />
                  <span>
                    <strong>{project.name}</strong>
                    <small>{project.description || '项目'}</small>
                  </span>
                  {project.id === projectId ? <Check size={16} /> : null}
                </button>
              ))}
              {!catalog.loading && !catalog.error && !candidates.length ? (
                <p className="sess-muted">没有找到项目</p>
              ) : null}
            </div>
            <div className="sess-project-picker-footer">
              {allowCreate && catalog.available ? (
                <button
                  type="button"
                  className="sess-project-option"
                  onClick={() => {
                    setOpen(false);
                    setCreating(true);
                  }}
                >
                  <Plus size={16} />
                  新建项目
                </button>
              ) : null}
              <button
                type="button"
                className="sess-project-option"
                aria-pressed={!projectId}
                onClick={() => choose(null)}
              >
                <X size={16} />
                不使用项目{!projectId ? <Check size={16} /> : null}
              </button>
            </div>
          </div>
        }
      >
        <button
          type="button"
          className="sess-project-trigger"
          aria-label={label}
          aria-expanded={open}
          disabled={disabled}
          title={disabledReason}
        >
          <Folder size={16} />
          <span>
            {triggerLabel ?? (projectId ? (selected?.name ?? '项目不可用') : '不使用项目')}
          </span>
          <ChevronDown size={13} />
        </button>
      </Popover>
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
