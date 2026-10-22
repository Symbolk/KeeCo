import { Disclosure } from '@keeco/components/basic/Disclosure';
import { TextInput, MultilineInput } from '@keeco/components/basic/TextFields';
import type {
  ProjectFileEntry,
  ProjectFileRead,
  ProjectMaterialView,
  ProjectView,
  ProjectWorkspaceStateView
} from '@keeco/contracts';
import { ApiError, createClientIdempotencyKey } from '@keeco/shared/api';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Modal, Button as TextButton } from '@keeco/components/basic';
import { Archive, FilePlus, FileText, Folder, GitBranch, History, Pencil } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { FileEntry } from '../workspace/FileEntries';
import { useProjectOpen } from '../workspace/FileOpenContext';
import { useSharedSessionLayout } from './SessionLayout';
import { ProjectFileTree } from '../workspace/ProjectFileTree';
import { HighlightsList } from './HighlightsList';
import {
  addProjectMaterial,
  announceProjectsChanged,
  getProject,
  getProjectWorkspace,
  getProjectWorkspaceDiff,
  getProjectWorkspaceLog,
  listDocumentFiles,
  listProjectFiles,
  listProjectMaterials,
  listProjectSessions,
  projectHref,
  readProjectFile,
  removeProjectMaterial,
  updateProject
} from './projectApi';
import { useProjectsCatalog } from './ProjectControls';
import { NativeAgentBadge } from '../permissions/NativeAgentBadge';
import { ProjectHomeMaterials } from './ProjectHomeMaterials';
import { ProjectMemory } from './ProjectMemory';
import './projects.css';
import './SessionHighlightsCard.css';
import { SessionProjectDialog, SessionProjectMenu } from './SessionProjectMenu';

const message = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请重试。');

export { ProjectNavigation } from './ProjectNavigation';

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
export function ProjectMaterials({ projectId, active }: { projectId: string; active: boolean }) {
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
      throw cause;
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
          <TextButton
            autoInsertSpace={false}
            className="sess-text-button"
            htmlType="button"
            disabled={busy}
            onClick={() => {
              commandKey.current = createClientIdempotencyKey('add-project-material');
              setSearch('');
              setPicking(true);
            }}
            type="text"
          >
            <FilePlus size={14} />
            添加资料
          </TextButton>
        ) : null}
      </h3>
      {error ? (
        <p role="alert">
          {error}
          <TextButton
            autoInsertSpace={false}
            className="sess-text-button"
            onClick={() =>
              void listProjectMaterials(projectId)
                .then((result) => setMaterials(result.materials))
                .catch((cause) => setError(message(cause)))
            }
            type="text"
          >
            重试
          </TextButton>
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
            <ConfirmActionButton
              className="sess-text-button"
              htmlType="button"
              disabled={busy}
              onConfirm={() => remove(material.id)}
              type="text"
            >
              移除
            </ConfirmActionButton>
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
          <UnifiedSearchInput
            autoFocus
            placeholder="搜索文件工作区中的文档…"
            maxLength={200}
            value={search}
            disabled={busy}
            onChange={(value) => setSearch(value)}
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
            <TextButton
              autoInsertSpace={false}
              key={entry.id}
              className="sess-project-material-option"
              htmlType="button"
              disabled={busy}
              onClick={() => void add(entry.id)}
              type="text"
            >
              <span>{entry.name}</span>
              <small>
                {entry.mediaType} · v{entry.version ?? '?'} ·{' '}
                {new Date(entry.updatedAt).toLocaleDateString()}
              </small>
            </TextButton>
          ))}
          <p className="sess-muted">添加时固定当前版本；文档更新后可重新添加以固定新版本。</p>
        </div>
      </Modal>
    </div>
  );
}

export function ProjectOverview({
  projectId,
  contribution,
  onAvailability
}: {
  projectId: string;
  onAvailability: (ready: boolean) => void;
  contribution?: { key: string; label: string; content: ReactNode };
}) {
  const location = useLocation();
  const layout = useSharedSessionLayout();
  const navigate = useNavigate();
  const requestedTab = new URLSearchParams(location.search).get('tab');
  const [tab, setTab] = useState('overview');
  const [search, setSearch] = useState('');
  useEffect(() => {
    setTab(
      [
        'overview',
        'sessions',
        'settings',
        'materials',
        'files',
        'memory',
        'highlights',
        contribution?.key
      ].includes(requestedTab ?? '')
        ? requestedTab!
        : (contribution?.key ?? 'overview')
    );
  }, [requestedTab, projectId, contribution?.key]);
  function selectTab(next: string) {
    if (next === 'files' && layout?.openProjectFiles && project) {
      layout.openProjectFiles(project.id, project.name);
      return;
    }
    setTab(next);
    navigate(projectHref(projectId) + '&tab=' + encodeURIComponent(next));
  }
  function startConversation() {
    navigate(projectHref(projectId) + '&compose=1');
  }
  const [project, setProject] = useState<ProjectView>();
  useEffect(() => {
    setProject(undefined);
  }, [projectId]);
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
    const changed = () => setReload((value) => value + 1);
    window.addEventListener('keeco-projects-changed', changed);
    return () => window.removeEventListener('keeco-projects-changed', changed);
  }, []);
  useEffect(() => {
    let active = true;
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
      if (changes.lifecycle === 'archived') throw error;
    } finally {
      setBusy(false);
    }
  }
  const openSessions = [...sessions]
    .filter((item) => item.lifecycle !== 'archived')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const shownSessions =
    tab === 'overview'
      ? openSessions.slice(0, 3)
      : sessions.filter((item) =>
          item.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
        );
  return (
    <section className="sess-project-overview" aria-label="项目概览">
      {error ? (
        <p role="alert">
          {error}
          <TextButton
            autoInsertSpace={false}
            className="sess-text-button"
            onClick={() => setReload((v) => v + 1)}
            type="text"
          >
            刷新
          </TextButton>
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
              <span className="sess-muted">项目</span>
              <h2>{project.name}</h2>
              <NativeAgentBadge source={project.externalAgent} />
              {project.externalAgent?.projectPath && (
                <p className="sess-muted">{project.externalAgent.projectPath}</p>
              )}
            </div>
            <div className="sess-project-actions">
              <TextButton
                autoInsertSpace={false}
                className="sess-text-button"
                disabled={busy}
                onClick={() => {
                  setName(project.name);
                  setDescription(project.description);
                  setEditing(true);
                }}
                type="text"
              >
                <Pencil size={14} />
                编辑
              </TextButton>
              {project.lifecycle === 'active' ? (
                <ConfirmActionButton
                  disabled={busy}
                  icon={<Archive size={14} />}
                  confirmTitle={`归档“${project.name}”？`}
                  confirmContent="归档后暂停在项目中继续工作，历史会话与资料保留，可随时恢复。"
                  onConfirm={() => save({ lifecycle: 'archived' })}
                >
                  归档
                </ConfirmActionButton>
              ) : (
                <TextButton
                  disabled={busy}
                  icon={<Archive size={14} />}
                  onClick={() => void save({ lifecycle: 'active' })}
                >
                  恢复
                </TextButton>
              )}
            </div>
          </header>

          <div className="sess-project-tabs" role="tablist" aria-label="项目内容">
            {(
              [
                ...(contribution ? [[contribution.key, contribution.label]] : []),
                ['overview', '概览'],
                ['sessions', '会话'],
                ['memory', '记忆'],
                ['highlights', '收藏夹'],
                ['materials', '资料'],
                ['files', '文件'],
                ['settings', '设置']
              ] as const
            ).map(([value, label]) => (
              <TextButton
                autoInsertSpace={false}
                key={value}
                role="tab"
                htmlType="button"
                aria-selected={tab === value}
                onClick={() => selectTab(value)}
                type="text"
              >
                {label}
              </TextButton>
            ))}
          </div>
          {contribution && tab === contribution.key ? contribution.content : null}
          {tab === 'overview' ? (
            <section className="sess-project-home-section" aria-label="项目目标">
              <h3>项目目标</h3>
              <p className="sess-project-description">
                {project.description || '写下这个项目想完成的事，让每次会话都有共同的方向。'}
              </p>
              {!project.description ? (
                <TextButton
                  autoInsertSpace={false}
                  htmlType="button"
                  className="sess-text-button"
                  onClick={() => {
                    setName(project.name);
                    setDescription('');
                    setEditing(true);
                  }}
                  type="text"
                >
                  添加项目说明
                </TextButton>
              ) : null}
            </section>
          ) : null}
          {tab === 'memory' ? (
            <ProjectMemory
              key={project.id}
              projectId={project.id}
              active={project.lifecycle === 'active'}
            />
          ) : null}
          {tab === 'highlights' ? <ProjectHighlights projectId={project.id} /> : null}
          {tab === 'materials' ? (
            <ProjectMaterials projectId={project.id} active={project.lifecycle === 'active'} />
          ) : null}
          {tab === 'files' ? (
            layout?.openProjectFiles ? (
              <TextButton onClick={() => layout.openProjectFiles?.(project.id, project.name)}>
                <Folder size={16} />
                浏览项目文件
              </TextButton>
            ) : (
              <>
                <ProjectFiles projectId={project.id} />
                <Disclosure className="sess-project-environment">
                  <Disclosure.Summary>代码工作区</Disclosure.Summary>
                  <ProjectWorkspacePanel projectId={project.id} />
                </Disclosure>
              </>
            )
          ) : null}
          {tab === 'settings' ? (
            <div className="sess-project-settings">
              <h3>项目说明</h3>
              <p>{project.description || '尚未填写项目说明'}</p>
              <p className="sess-muted">
                说明用于本项目的新输入；不会自动读取其他会话的全部历史。可通过上方「编辑」修改。
              </p>
            </div>
          ) : null}
          {project.lifecycle === 'archived' ? (
            <p className="sess-muted">项目已归档，历史会话仍然保留。恢复后可以继续工作。</p>
          ) : null}
          {tab === 'overview' || tab === 'sessions' ? (
            <div className="sess-project-sessions">
              <div className="sess-project-section-heading">
                <h3>{tab === 'overview' ? '继续工作' : '项目会话'}</h3>
                <div className="sess-project-actions">
                  {tab === 'overview' ? (
                    <TextButton
                      autoInsertSpace={false}
                      htmlType="button"
                      className="sess-text-button"
                      onClick={() => selectTab('sessions')}
                      type="text"
                    >
                      全部会话
                    </TextButton>
                  ) : null}
                  <TextButton
                    autoInsertSpace={false}
                    htmlType="button"
                    className="sess-text-button"
                    disabled={project.lifecycle !== 'active'}
                    onClick={startConversation}
                    type="text"
                  >
                    新建会话
                  </TextButton>
                </div>
              </div>
              {tab === 'sessions' ? (
                <UnifiedSearchInput
                  className="sess-project-session-search"
                  aria-label="搜索项目会话"
                  placeholder="搜索项目会话"
                  value={search}
                  onChange={(value) => setSearch(value)}
                />
              ) : null}
              {shownSessions.map((item) => (
                <SessionProjectMenu key={item.id} session={{ ...item, projectId: project.id }}>
                  <Link
                    className="sess-history-entry"
                    draggable={false}
                    to={'/session/' + encodeURIComponent(item.id)}
                  >
                    <span>
                      {item.title || '未命名会话'}
                      {item.lifecycle === 'archived' ? <small> · 已归档</small> : null}
                    </span>
                    <NativeAgentBadge source={item.externalAgent} />
                    <small>{new Date(item.updatedAt).toLocaleDateString()}</small>
                  </Link>
                </SessionProjectMenu>
              ))}
            </div>
          ) : null}
          {(tab === 'overview' || tab === 'sessions') && !shownSessions.length ? (
            <p className="sess-project-empty sess-muted">
              {search && tab === 'sessions'
                ? '没有匹配的会话。'
                : '从下方输入框开始第一个会话，相关工作会保留在这个项目里。'}
            </p>
          ) : null}
          {tab === 'overview' ? (
            <>
              <ProjectMemory
                key={project.id}
                projectId={project.id}
                active={project.lifecycle === 'active'}
                onBrowse={() => selectTab('memory')}
              />
              <ProjectHomeMaterials
                projectId={project.id}
                reload={reload}
                onBrowse={() => selectTab('materials')}
              />
              <p className="sess-muted sess-project-context-note">
                项目说明、已启用的记忆与资料索引用于后续会话，资料正文按需读取。
              </p>
            </>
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
                <TextInput maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                项目说明
                <MultilineInput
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
  const host = useProjectOpen();
  return host ? (
    <ProjectFileTree projectId={projectId} />
  ) : (
    <StandaloneProjectFiles projectId={projectId} />
  );
}
function StandaloneProjectFiles({ projectId }: { projectId: string }) {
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
    setSelected({
      path: prefix ? `${prefix}/${entry.name}` : entry.name,
      version: entry.version ?? 0
    });
    setText('');
    setPage(null);
    setReading(true);
    try {
      const result = await readProjectFile(
        projectId,
        prefix ? `${prefix}/${entry.name}` : entry.name
      );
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
          <TextButton
            autoInsertSpace={false}
            className="sess-text-button"
            onClick={() => setReload((v) => v + 1)}
            type="text"
          >
            重试
          </TextButton>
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
              <TextButton
                autoInsertSpace={false}
                className="sess-text-button"
                onClick={() => setPrefix('')}
                type="text"
              >
                根目录
              </TextButton>
              {prefix.split('/').map((segment, index, parts) => (
                <span key={parts.slice(0, index + 1).join('/')}>
                  {' / '}
                  <TextButton
                    autoInsertSpace={false}
                    className="sess-text-button"
                    onClick={() => setPrefix(parts.slice(0, index + 1).join('/'))}
                    type="text"
                  >
                    {segment}
                  </TextButton>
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
                    <TextButton
                      autoInsertSpace={false}
                      className="sess-text-button sess-project-entry"
                      onClick={() => setPrefix(prefix ? `${prefix}/${entry.name}` : entry.name)}
                      type="text"
                    >
                      <Folder size={14} /> {entry.name}/
                    </TextButton>
                  ) : (
                    <TextButton
                      autoInsertSpace={false}
                      className="sess-text-button sess-project-entry"
                      onClick={() => void open(entry)}
                      type="text"
                    >
                      <FileText size={14} /> {entry.name}
                      <small>
                        v{entry.version ?? '?'}
                        {entry.sizeBytes !== null
                          ? ` · ${(entry.sizeBytes / 1024).toFixed(1)} KB`
                          : ''}
                      </small>
                    </TextButton>
                  )}
                </li>
              ))}
          </ul>
          {truncated ? <p className="sess-muted">文件较多，仅显示前 2000 项。</p> : null}
          {selected ? (
            <div className="sess-project-file-view" aria-label={`文件 ${selected.path}`}>
              <header>
                <code>{selected.path}</code>
                <TextButton
                  autoInsertSpace={false}
                  className="sess-text-button"
                  onClick={() => setSelected(null)}
                  type="text"
                >
                  关闭
                </TextButton>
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
                        <TextButton
                          autoInsertSpace={false}
                          className="sess-text-button"
                          disabled={reading}
                          onClick={() => void more()}
                          type="text"
                        >
                          继续读取
                        </TextButton>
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

/**
 * Project Highlights (design §3): the project-level projection of the same
 * rows — session highlights of the project's sessions plus project-scope
 * marks. Featured (精选) entries pin to the top; organizers curate here.
 */
export function ProjectHighlights({ projectId }: { projectId: string }) {
  return <HighlightsList scope={{ kind: 'project', id: projectId }} />;
}

/** Recorded branch/dirty/last-command facts plus live diff and history readback. */
export function ProjectWorkspacePanel({ projectId }: { projectId: string }) {
  const host = useProjectOpen();
  return host ? (
    <TextButton type="text" onClick={() => host.openGit(projectId)}>
      <GitBranch size={14} />
      源代码管理
    </TextButton>
  ) : (
    <StandaloneProjectWorkspacePanel projectId={projectId} />
  );
}
function StandaloneProjectWorkspacePanel({ projectId }: { projectId: string }) {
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
        <TextButton
          autoInsertSpace={false}
          className="sess-text-button"
          disabled={diffBusy}
          onClick={() => void showDiff()}
          type="text"
        >
          查看差异
        </TextButton>
        <TextButton
          autoInsertSpace={false}
          className="sess-text-button"
          disabled={logBusy}
          onClick={() => void showLog()}
          type="text"
        >
          <History size={14} /> 提交历史
        </TextButton>
      </div>
      {diff ? (
        diff.patch ? (
          <>
            <pre className="sess-project-diff">{diff.patch.slice(0, 64_000)}</pre>
            {diff.patch.length > 64_000 || diff.truncated ? (
              <p className="sess-muted">
                差异内容较长，仅显示开头部分；完整差异请通过会话助手或 API 读取。
              </p>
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
  title = '当前会话',
  projectId,
  disabled,
  onChanged
}: {
  sessionId: string;
  title?: string;
  projectId?: string | null;
  revision: number;
  disabled: boolean;
  onChanged: () => void;
}) {
  const catalog = useProjectsCatalog();
  const [action, setAction] = useState<'choose' | 'remove'>();
  if (!catalog.available) return null;
  return (
    <div className="sess-project-assignment">
      {projectId ? (
        <Link className="sess-text-button" to={projectHref(projectId)}>
          {catalog.projects.find((project) => project.id === projectId)?.name ?? '打开项目'}
        </Link>
      ) : (
        <span>未归入项目</span>
      )}
      <TextButton
        autoInsertSpace={false}
        htmlType="button"
        className="sess-text-button"
        aria-label="移动会话"
        disabled={disabled}
        onClick={() => setAction('choose')}
        title={disabled ? '请等待当前任务与排队输入结束后再移动会话。' : undefined}
        type="text"
      >
        {projectId ? '移动到其他项目' : '添加到项目'}
      </TextButton>
      {projectId ? (
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          className="sess-text-button"
          disabled={disabled}
          onClick={() => setAction('remove')}
          type="text"
        >
          移出项目
        </TextButton>
      ) : null}
      {disabled ? <small>当前有未结束的工作，暂不能移动</small> : null}
      {action ? (
        <SessionProjectDialog
          session={{ id: sessionId, title, projectId }}
          remove={action === 'remove'}
          onClose={() => setAction(undefined)}
          onChanged={onChanged}
        />
      ) : null}
    </div>
  );
}
