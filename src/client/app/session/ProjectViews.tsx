import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Modal } from 'antd';
import { FilePlus, Folder, FileText, GitBranch, History, Plus, Archive, Pencil } from 'lucide-react';
import type {
  ProjectFileEntry,
  ProjectFileRead,
  ProjectMaterialView,
  ProjectView,
  ProjectWorkspaceStateView
} from '@keeco/contracts';
import { ApiError, createClientIdempotencyKey } from '@tlaic/shared/api';
import type { FileEntry } from '../workspace/FileEntries';
import {
  listProjects,
  createProject,
  getProject,
  updateProject,
  listProjectSessions,
  listProjectMaterials,
  addProjectMaterial,
  removeProjectMaterial,
  listDocumentFiles,
  listProjectFiles,
  readProjectFile,
  getProjectWorkspace,
  getProjectWorkspaceDiff,
  getProjectWorkspaceLog,
  assignSessionProject,
  projectHref,
  announceProjectsChanged
} from './projectApi';
import './projects.css';

const message = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请重试。');

export function ProjectNavigation({ onOpen }: { onOpen: () => void }) {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [available, setAvailable] = useState(false);
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const commandKey = useRef('');
  const working = useRef(false);
  useEffect(() => {
    const changed = () => setReload((v) => v + 1);
    window.addEventListener('keeco-projects-changed', changed);
    return () => window.removeEventListener('keeco-projects-changed', changed);
  }, []);
  useEffect(() => {
    let active = true;
    void listProjects()
      .then((result) => {
        if (active) {
          setProjects(result.projects);
          setAvailable(result.available);
        }
      })
      .catch(() => {
        if (active) setError('项目读取失败');
      });
    return () => {
      active = false;
    };
  }, [reload]);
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
      setCreating(false);
      announceProjectsChanged();
      navigate(projectHref(project.id));
      onOpen();
    } catch (error) {
      setError(message(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  if (!available && !error) return null;
  return (
    <section className="sess-project-nav" aria-label="项目">
      <div className="sess-project-heading">
        <h2>项目</h2>
        {available ? (
          <button
            className="sess-icon-button"
            type="button"
            aria-label="新建项目"
            onClick={() => {
              commandKey.current = createClientIdempotencyKey('create-project');
              setName('');
              setDescription('');
              setError('');
              setCreating(true);
            }}
          >
            <Plus size={15} />
          </button>
        ) : null}
      </div>
      {projects
        .filter((p) => showArchived || p.lifecycle === 'active')
        .map((project) => (
          <Link
            key={project.id}
            to={projectHref(project.id)}
            className="sess-history-entry"
            onClick={onOpen}
          >
            <Folder size={14} />
            <span>{project.name}</span>
            {project.lifecycle === 'archived' ? <small>已归档</small> : null}
          </Link>
        ))}
      {projects.some((p) => p.lifecycle === 'archived') ? (
        <button className="sess-text-button" onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? '收起归档项目' : '显示归档项目'}
        </button>
      ) : null}
      {error && !creating ? (
        <p className="sess-muted" role="alert">
          {error}
          <button
            className="sess-text-button"
            onClick={() => {
              setError('');
              setReload((v) => v + 1);
            }}
          >
            重试
          </button>
        </p>
      ) : null}
      <Modal
        title="新建个人项目"
        open={creating}
        onCancel={() => {
          if (!busy) setCreating(false);
        }}
        onOk={() => void save()}
        okText="创建项目"
        cancelText="取消"
        confirmLoading={busy}
        okButtonProps={{ disabled: !name.trim() }}
      >
        <div className="sess-project-form">
          <label>
            项目名称
            <input
              autoFocus
              maxLength={120}
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            项目说明
            <textarea
              rows={5}
              maxLength={12000}
              value={description}
              disabled={busy}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="记录项目目标、背景和需要遵循的要求"
            />
          </label>
          <p className="sess-muted">项目可以包含调研、文档和代码等工作，不需要先关联代码仓库。</p>
          {error ? <p role="alert">{error}</p> : null}
        </div>
      </Modal>
    </section>
  );
}

const materialStatus = (material: ProjectMaterialView) => {
  if (material.lifecycle === 'removed') return { label: '已移除', tone: 'muted' };
  if (material.source === 'missing') return { label: '来源已删除', tone: 'warn' };
  if (material.source === 'revised') return { label: '已有新版本', tone: 'warn' };
  return { label: '当前版本', tone: 'ok' };
};

/**
 * Explicit, version-pinned project materials. The pinned version — not the
 * latest — is what sessions read; a revised or deleted source is surfaced as
 * such instead of silently substituted.
 */
export function ProjectMaterials({
  projectId,
  active
}: {
  projectId: string;
  active: boolean;
}) {
  const [materials, setMaterials] = useState<ProjectMaterialView[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [candidates, setCandidates] = useState<FileEntry[] | null>(null);
  const [search, setSearch] = useState('');
  const [pickerError, setPickerError] = useState('');
  const commandKey = useRef('');
  const working = useRef(false);
  useEffect(() => {
    let activeLoad = true;
    setMaterials(null);
    setError('');
    void listProjectMaterials(projectId)
      .then((result) => {
        if (activeLoad) setMaterials(result.materials);
      })
      .catch((cause) => {
        if (activeLoad) setError(message(cause));
      });
    return () => {
      activeLoad = false;
    };
  }, [projectId]);
  useEffect(() => {
    if (!picking) return;
    const controller = new AbortController();
    setCandidates(null);
    setPickerError('');
    const timer = window.setTimeout(() => {
      listDocumentFiles(search, controller.signal)
        .then((result) => setCandidates(result.data))
        .catch((cause) => {
          if (controller.signal.aborted) return;
          setPickerError(message(cause));
        });
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [picking, search]);
  async function add(documentId: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setPickerError('');
    try {
      await addProjectMaterial(projectId, documentId, commandKey.current);
      commandKey.current = '';
      const result = await listProjectMaterials(projectId);
      setMaterials(result.materials);
      setPicking(false);
      setSearch('');
    } catch (cause) {
      setPickerError(message(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function remove(materialId: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await removeProjectMaterial(projectId, materialId);
      const result = await listProjectMaterials(projectId);
      setMaterials(result.materials);
    } catch (cause) {
      setError(message(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const live = (materials ?? []).filter((material) => material.lifecycle !== 'removed');
  return (
    <div className="sess-project-materials">
      <h3>
        项目资料
        {active ? (
          <button
            className="sess-text-button"
            type="button"
            disabled={busy}
            onClick={() => {
              commandKey.current = createClientIdempotencyKey('add-project-material');
              setSearch('');
              setPicking(true);
            }}
          >
            <FilePlus size={14} />
            添加资料
          </button>
        ) : null}
      </h3>
      {error ? (
        <p role="alert">
          {error}
          <button
            className="sess-text-button"
            onClick={() =>
              void listProjectMaterials(projectId)
                .then((result) => setMaterials(result.materials))
                .catch((cause) => setError(message(cause)))
            }
          >
            重试
          </button>
        </p>
      ) : null}
      {!materials && !error ? (
        <p className="sess-muted" role="status">
          读取资料…
        </p>
      ) : null}
      {materials && !live.length ? (
        <p className="sess-muted">
          尚未添加资料。添加后，资料索引会提供给本项目会话，正文由助手按需读取。
        </p>
      ) : null}
      {live.map((material) => {
        const status = materialStatus(material);
        return (
          <div key={material.id} className="sess-project-material">
            <span className="sess-project-material-title">{material.title}</span>
            <small className={'sess-material-status-' + status.tone}>
              {material.format} · 固定 v{material.pinnedVersion} · {status.label}
            </small>
            <button
              className="sess-text-button"
              type="button"
              disabled={busy}
              onClick={() => void remove(material.id)}
            >
              移除
            </button>
          </div>
        );
      })}
      <Modal
        title="添加项目资料"
        open={picking}
        onCancel={() => {
          if (!busy) setPicking(false);
        }}
        footer={null}
      >
        <div className="sess-project-form">
          <input
            autoFocus
            placeholder="搜索文件工作区中的文档…"
            maxLength={200}
            value={search}
            disabled={busy}
            onChange={(e) => setSearch(e.target.value)}
          />
          {pickerError ? <p role="alert">{pickerError}</p> : null}
          {!candidates && !pickerError ? (
            <p className="sess-muted" role="status">
              读取文档…
            </p>
          ) : null}
          {candidates && !candidates.length ? (
            <p className="sess-muted">没有匹配的文档。资料来自文件工作区中你拥有的文档。</p>
          ) : null}
          {candidates?.map((entry) => (
            <button
              key={entry.id}
              className="sess-project-material-option"
              type="button"
              disabled={busy}
              onClick={() => void add(entry.id)}
            >
              <span>{entry.name}</span>
              <small>
                {entry.mediaType} · v{entry.version ?? '?'} ·{' '}
                {new Date(entry.updatedAt).toLocaleDateString()}
              </small>
            </button>
          ))}
          <p className="sess-muted">
            添加时固定当前版本；文档更新后可重新添加以固定新版本。
          </p>
        </div>
      </Modal>
    </div>
  );
}

export function ProjectOverview({
  projectId,
  onAvailability
}: {
  projectId: string;
  onAvailability: (ready: boolean) => void;
}) {
  const [project, setProject] = useState<ProjectView>();
  const [sessions, setSessions] = useState<
    Awaited<ReturnType<typeof listProjectSessions>>['sessions']
  >([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setProject(undefined);
    setError('');
    onAvailability(false);
    void Promise.all([getProject(projectId), listProjectSessions(projectId)])
      .then(([result, list]) => {
        if (!active) return;
        setProject(result.project);
        setSessions(list.sessions);
        onAvailability(result.project.lifecycle === 'active');
      })
      .catch((error) => {
        if (active) setError(message(error));
      });
    return () => {
      active = false;
    };
  }, [projectId, reload, onAvailability]);
  async function save(changes: Partial<Pick<ProjectView, 'name' | 'description' | 'lifecycle'>>) {
    if (!project || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await updateProject(project, changes);
      setProject(result.project);
      setEditing(false);
      onAvailability(result.project.lifecycle === 'active');
      announceProjectsChanged();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="sess-project-overview" aria-label="项目概览">
      {error ? (
        <p role="alert">
          {error}
          <button className="sess-text-button" onClick={() => setReload((v) => v + 1)}>
            刷新
          </button>
        </p>
      ) : null}
      {!project && !error ? (
        <p className="sess-muted" role="status">
          读取项目…
        </p>
      ) : null}
      {project ? (
        <>
          <header>
            <div>
              <span className="sess-muted">个人项目</span>
              <h2>{project.name}</h2>
            </div>
            <div className="sess-project-actions">
              <button
                className="sess-text-button"
                disabled={busy}
                onClick={() => {
                  setName(project.name);
                  setDescription(project.description);
                  setEditing(true);
                }}
              >
                <Pencil size={14} />
                编辑
              </button>
              <button
                className="sess-text-button"
                disabled={busy}
                onClick={() =>
                  void save({ lifecycle: project.lifecycle === 'active' ? 'archived' : 'active' })
                }
              >
                <Archive size={14} />
                {project.lifecycle === 'active' ? '归档' : '恢复'}
              </button>
            </div>
          </header>
          {project.description ? (
            <p className="sess-project-description">{project.description}</p>
          ) : (
            <p className="sess-muted">围绕同一目标，将相关会话组织在这里。</p>
          )}
          <p className="sess-muted">
            项目说明和资料索引会提供给本项目会话中的助手；资料正文与其他会话历史按需读取，不会自动拼接。
          </p>
          <ProjectMaterials projectId={project.id} active={project.lifecycle === 'active'} />
          <ProjectFiles projectId={project.id} />
          <ProjectWorkspacePanel projectId={project.id} />
          {project.lifecycle === 'archived' ? (
            <p className="sess-muted">项目已归档，历史会话仍然保留。恢复后可以继续工作。</p>
          ) : null}
          {sessions.length ? (
            <div className="sess-project-sessions">
              <h3>项目会话</h3>
              {sessions.map((item) => (
                <Link key={item.id} to={'/session/' + encodeURIComponent(item.id)}>
                  {item.title}
                  <small>{new Date(item.updatedAt).toLocaleDateString()}</small>
                </Link>
              ))}
            </div>
          ) : null}
          <Modal
            title="编辑项目"
            open={editing}
            onCancel={() => {
              if (!busy) setEditing(false);
            }}
            onOk={() => void save({ name: name.trim(), description })}
            okText="保存"
            cancelText="取消"
            confirmLoading={busy}
            okButtonProps={{ disabled: !name.trim() }}
          >
            <div className="sess-project-form">
              <label>
                项目名称
                <input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                项目说明
                <textarea
                  rows={7}
                  maxLength={12000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              {error ? <p role="alert">{error}</p> : null}
            </div>
          </Modal>
        </>
      ) : null}
    </section>
  );
}

/** Phase 3 file browser: one-level listings of the database file workspace, with paginated text reads. */
export function ProjectFiles({ projectId }: { projectId: string }) {
  const [prefix, setPrefix] = useState('');
  const [entries, setEntries] = useState<ProjectFileEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<{ path: string; version: number } | null>(null);
  const [text, setText] = useState('');
  const [page, setPage] = useState<ProjectFileRead | null>(null);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void listProjectFiles(projectId, prefix)
      .then((result) => {
        if (!active) return;
        setEntries(result.entries);
        setTruncated(result.truncated);
      })
      .catch((cause) => {
        if (active) setError(message(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, prefix, reload]);
  async function open(entry: ProjectFileEntry) {
    if (entry.kind !== 'file') return;
    setSelected({ path: prefix ? `${prefix}/${entry.name}` : entry.name, version: entry.version ?? 0 });
    setText('');
    setPage(null);
    setReading(true);
    try {
      const result = await readProjectFile(projectId, prefix ? `${prefix}/${entry.name}` : entry.name);
      setPage(result);
      if (result.formatClass === 'text') setText(result.text);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setReading(false);
    }
  }
  async function more() {
    if (!page || page.formatClass !== 'text' || page.nextOffset === null) return;
    setReading(true);
    try {
      const result = await readProjectFile(projectId, page.file.path, page.nextOffset);
      if (result.formatClass === 'text') {
        setText((current) => current + result.text);
        setPage(result);
      }
    } catch (cause) {
      setError(message(cause));
    } finally {
      setReading(false);
    }
  }
  return (
    <section className="sess-project-files" aria-label="项目文件">
      <h3>
        <FileText size={14} /> 项目文件
      </h3>
      {error ? (
        <p role="alert">
          {error}
          <button className="sess-text-button" onClick={() => setReload((v) => v + 1)}>
            重试
          </button>
        </p>
      ) : null}
      {loading ? (
        <p className="sess-muted" role="status">
          读取文件列表…
        </p>
      ) : entries.length === 0 ? (
        <p className="sess-muted">还没有文件。会话中的助手可以通过文件工具创建项目文件。</p>
      ) : (
        <>
          {prefix ? (
            <p className="sess-project-path">
              <button className="sess-text-button" onClick={() => setPrefix('')}>
                根目录
              </button>
              {prefix.split('/').map((segment, index, parts) => (
                <span key={parts.slice(0, index + 1).join('/')}>
                  {' / '}
                  <button
                    className="sess-text-button"
                    onClick={() => setPrefix(parts.slice(0, index + 1).join('/'))}
                  >
                    {segment}
                  </button>
                </span>
              ))}
            </p>
          ) : null}
          <ul className="sess-project-file-list">
            {[...entries]
              .sort((a, b) =>
                a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1
              )
              .map((entry) => (
                <li key={`${entry.kind}:${entry.name}`}>
                  {entry.kind === 'directory' ? (
                    <button
                      className="sess-text-button sess-project-entry"
                      onClick={() => setPrefix(prefix ? `${prefix}/${entry.name}` : entry.name)}
                    >
                      <Folder size={14} /> {entry.name}/
                    </button>
                  ) : (
                    <button
                      className="sess-text-button sess-project-entry"
                      onClick={() => void open(entry)}
                    >
                      <FileText size={14} /> {entry.name}
                      <small>
                        v{entry.version ?? '?'}
                        {entry.sizeBytes !== null ? ` · ${(entry.sizeBytes / 1024).toFixed(1)} KB` : ''}
                      </small>
                    </button>
                  )}
                </li>
              ))}
          </ul>
          {truncated ? <p className="sess-muted">文件较多，仅显示前 2000 项。</p> : null}
          {selected ? (
            <div className="sess-project-file-view" aria-label={`文件 ${selected.path}`}>
              <header>
                <code>{selected.path}</code>
                <button className="sess-text-button" onClick={() => setSelected(null)}>
                  关闭
                </button>
              </header>
              {reading && !page ? (
                <p className="sess-muted" role="status">
                  读取文件…
                </p>
              ) : null}
              {page ? (
                page.formatClass === 'binary' ? (
                  <p className="sess-muted">{page.note}</p>
                ) : (
                  <>
                    <pre>{text}</pre>
                    <p className="sess-muted">
                      共 {page.totalCharacters} 字符 · 版本 {page.file.version}
                      {page.nextOffset !== null ? (
                        <button className="sess-text-button" disabled={reading} onClick={() => void more()}>
                          继续读取
                        </button>
                      ) : null}
                    </p>
                  </>
                )
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Phase 3 workspace panel: recorded branch/dirty/last-command facts plus live diff and history readback. */
export function ProjectWorkspacePanel({ projectId }: { projectId: string }) {
  const [state, setState] = useState<ProjectWorkspaceStateView | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [dirtyFiles, setDirtyFiles] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [diff, setDiff] = useState<{ patch: string; truncated: boolean } | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);
  const [logBusy, setLogBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setUnavailable(false);
    setError('');
    void getProjectWorkspace(projectId)
      .then((result) => {
        if (!active) return;
        setState(result.state);
        setBranch(result.status.branch);
        setDirtyFiles(result.status.dirtyFiles);
      })
      .catch((cause) => {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 503) setUnavailable(true);
        else setError(message(cause));
      });
    return () => {
      active = false;
    };
  }, [projectId]);
  async function showDiff() {
    setDiffBusy(true);
    setError('');
    try {
      const result = await getProjectWorkspaceDiff(projectId);
      setDiff({ patch: result.patch, truncated: result.truncated });
    } catch (cause) {
      setError(message(cause));
    } finally {
      setDiffBusy(false);
    }
  }
  async function showLog() {
    setLogBusy(true);
    setError('');
    try {
      const result = await getProjectWorkspaceLog(projectId);
      setLog(result.entries);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setLogBusy(false);
    }
  }
  if (unavailable)
    return (
      <section className="sess-project-workspace" aria-label="执行工作区">
        <h3>
          <GitBranch size={14} /> 执行工作区
        </h3>
        <p className="sess-muted">
          未配置项目执行工作区目录（projects.workspacesDirectory），进程与 Git 能力未开启。
        </p>
      </section>
    );
  return (
    <section className="sess-project-workspace" aria-label="执行工作区">
      <h3>
        <GitBranch size={14} /> 执行工作区
      </h3>
      {error ? <p role="alert">{error}</p> : null}
      <p className="sess-muted">
        分支 {branch ?? '—'} · 未提交变更 {dirtyFiles} 项
        {state?.lastCommand
          ? ` · 最近命令 ${state.lastCommand.command}（exit ${
              state.lastCommand.exitCode === null ? '未正常退出' : state.lastCommand.exitCode
            }）`
          : ''}
      </p>
      <div className="sess-project-workspace-actions">
        <button className="sess-text-button" disabled={diffBusy} onClick={() => void showDiff()}>
          查看差异
        </button>
        <button className="sess-text-button" disabled={logBusy} onClick={() => void showLog()}>
          <History size={14} /> 提交历史
        </button>
      </div>
      {diff ? (
        diff.patch ? (
          <>
            <pre className="sess-project-diff">{diff.patch.slice(0, 64_000)}</pre>
            {diff.patch.length > 64_000 || diff.truncated ? (
              <p className="sess-muted">差异内容较长，仅显示开头部分；完整差异请通过会话助手或 API 读取。</p>
            ) : null}
          </>
        ) : (
          <p className="sess-muted">工作区与最近提交没有差异。</p>
        )
      ) : null}
      {log ? (
        log.length ? (
          <ul className="sess-project-log">
            {log.map((entry) => (
              <li key={entry}>
                <code>{entry}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sess-muted">还没有提交记录。</p>
        )
      ) : null}
    </section>
  );
}

export function ProjectAssignment({
  sessionId,
  projectId,
  revision,
  disabled,
  onChanged
}: {
  sessionId: string;
  projectId?: string | null;
  revision: number;
  disabled: boolean;
  onChanged: () => void;
}) {
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void listProjects()
      .then((result) => {
        if (active) {
          setProjects(result.projects);
          setAvailable(result.available);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [sessionId, projectId]);
  if (!available) return null;
  return (
    <div className="sess-project-assignment">
      <label>
        项目{' '}
        <select
          aria-label="会话所属项目"
          value={projectId ?? ''}
          disabled={disabled || busy}
          onChange={async (e) => {
            setBusy(true);
            setError('');
            try {
              await assignSessionProject(sessionId, e.target.value || null, revision);
              announceProjectsChanged();
              onChanged();
            } catch (error) {
              setError(message(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          <option value="">未归入项目</option>
          {projects
            .filter((p) => p.lifecycle === 'active' || p.id === projectId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.lifecycle === 'archived' ? '（已归档）' : ''}
              </option>
            ))}
        </select>
      </label>
      {projectId ? (
        <Link className="sess-text-button" to={projectHref(projectId)}>
          打开项目
        </Link>
      ) : null}
      {error ? <span role="alert">{error}</span> : null}
    </div>
  );
}
