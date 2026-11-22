import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { memoryScopeHref } from '@keeco/plugins/memory/client/sections';
import { PluginSurface } from '@keeco/components/advanced/PluginSurface';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ContentState } from '@keeco/components/basic/ContentState';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { TextInput, MultilineInput } from '@keeco/components/basic/TextFields';
import type {
  ProjectFileEntry,
  ProjectFileRead,
  ProjectView,
  ProjectWorkspaceStateView
} from '@keeco/contracts';
import { ApiError } from '@keeco/shared/api';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Modal, Button as TextButton } from '@keeco/components/basic';
import { Archive, ArrowLeft, GitBranch, History, Pencil } from 'lucide-react';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useProjectOpen } from '../../shared/pluginUI/fileNavigation';
import { useSharedSessionLayout } from './SessionLayout';
import { ProjectFilesNavigation } from '@keeco/plugins/projects/client/workspace/ProjectFilesNavigation';
import { ProjectReferences } from '@keeco/plugins/projects/client/workspace/ProjectReferenceManager';
import { HighlightsList } from './HighlightsList';
import {
  announceProjectsChanged,
  getProject,
  getProjectWorkspace,
  getProjectWorkspaceDiff,
  getProjectWorkspaceLog,
  listProjectFiles,
  listProjectSessions,
  projectHref,
  readProjectFile,
  updateProject
} from '@keeco/plugins/projects/client/projectApi';
import { useProjectsCatalog } from './ProjectControls';
import { NativeAgentBadge } from '../permissions/NativeAgentBadge';
import { defaultProjectAppearance, type ProjectAppearance } from '@keeco/contracts';
import { ProjectAppearancePicker, ProjectMark } from './ProjectAppearance';
import { ProjectHomeCards } from './ProjectHomeCards';
import { ProjectPanels } from './ProjectPanels';
import './projects.css';
import './SessionHighlightsCard.css';
import { SessionProjectDialog, SessionProjectMenu } from './SessionProjectMenu';

const message = (error: unknown) =>
  error instanceof Error ? error.message : interfaceCopy('操作失败，请重试。');

export { ProjectNavigation } from './ProjectNavigation';

export function ProjectOverview({
  projectId,
  contribution,
  onAvailability
}: {
  projectId: string;
  onAvailability: (ready: boolean) => void;
  contribution?: { key: string; label: string; content: ReactNode };
}) {
  useInterfaceLanguage();
  const location = useLocation();
  const layout = useSharedSessionLayout();
  const navigate = useNavigate();
  const requestedView = new URLSearchParams(location.search).get('tab');
  const [view, setView] = useState('overview');
  const [search, setSearch] = useState('');
  const homeRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef('');
  const showHome = view === 'overview' || (view === 'files' && Boolean(layout?.openProjectFiles));
  useEffect(() => {
    if (!showHome || !returnFocus.current) return;
    const entry = [
      ...(homeRef.current?.querySelectorAll<HTMLButtonElement>('[data-project-entry]') ?? [])
    ].find((button) => button.dataset.projectEntry === returnFocus.current);
    entry?.focus();
    returnFocus.current = '';
  }, [showHome]);
  useEffect(() => {
    setView(
      [
        'overview',
        'sessions',
        'settings',
        'materials',
        'templates',
        'files',
        'memory',
        'highlights',
        contribution?.key
      ].includes(requestedView ?? '')
        ? requestedView === 'materials'
          ? 'files'
          : requestedView!
        : (contribution?.key ?? 'overview')
    );
  }, [requestedView, projectId, contribution?.key]);
  function selectView(next: string) {
    if (next === 'files' && layout?.openProjectFiles && project) {
      openedFiles.current = `${projectId}:files`;
      layout.openProjectFiles(project.id, project.name);
      setView('files');
      navigate(projectHref(projectId) + '&tab=files');
      return;
    }
    setView(next);
    navigate(projectHref(projectId) + '&tab=' + encodeURIComponent(next));
  }
  function returnHome() {
    returnFocus.current = view;
    selectView('overview');
  }
  function startConversation() {
    navigate(projectHref(projectId) + '&compose=1');
  }
  const [project, setProject] = useState<ProjectView>();
  const openedFiles = useRef('');
  useEffect(() => {
    if (requestedView !== 'files' && requestedView !== 'materials') {
      openedFiles.current = '';
      return;
    }
    if (!project || project.id !== projectId || !layout?.openProjectFiles) return;
    const key = `${projectId}:files`;
    if (openedFiles.current === key) return;
    openedFiles.current = key;
    layout.openProjectFiles(project.id, project.name);
    if (requestedView === 'materials')
      navigate(projectHref(projectId) + '&tab=files', { replace: true });
  }, [project, projectId, requestedView, layout?.openProjectFiles, navigate]);
  useEffect(() => {
    setProject(undefined);
    setSessions([]);
  }, [projectId]);
  const [sessions, setSessions] = useState<
    Awaited<ReturnType<typeof listProjectSessions>>['sessions']
  >([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [appearance, setAppearance] = useState<ProjectAppearance>(defaultProjectAppearance);
  const nameFieldId = useId();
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
    void getProject(projectId)
      .then((result) => {
        if (!active) return;
        setProject(result.project);
        onAvailability(result.project.lifecycle === 'active');
      })
      .catch((error) => {
        if (active) setError(message(error));
      });
    return () => {
      active = false;
    };
  }, [projectId, reload, onAvailability]);
  useEffect(() => {
    let active = true;
    setSessionsLoading(true);
    setSessionsError('');
    void listProjectSessions(projectId)
      .then((result) => {
        if (active) setSessions(result.sessions);
      })
      .catch((cause) => {
        if (active) setSessionsError(message(cause));
      })
      .finally(() => {
        if (active) setSessionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, reload]);
  async function save(
    changes: Partial<Pick<ProjectView, 'name' | 'description' | 'lifecycle' | 'appearance'>>
  ) {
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
  function editProject() {
    if (!project) return;
    setName(project.name);
    setDescription(project.description);
    setAppearance(project.appearance ?? defaultProjectAppearance);
    setEditing(true);
  }
  const shownSessions = sessions.filter((item) =>
    item.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  );
  function sessionEntries(items: typeof sessions) {
    return items.map((item) => (
      <SessionProjectMenu key={item.id} session={{ ...item, projectId }}>
        <Link
          className="sess-history-entry"
          draggable={false}
          to={'/session/' + encodeURIComponent(item.id)}
        >
          <span>
            {item.title || interfaceCopy('未命名会话')}
            {item.lifecycle === 'archived' ? <small>{interfaceCopy(' · 已归档')}</small> : null}
          </span>
          <NativeAgentBadge
            fallback={item.scheduledTask ? 'automation' : 'keeco'}
            source={item.externalAgent}
          />
          <small>{new Date(item.updatedAt).toLocaleDateString(interfaceLocale())}</small>
        </Link>
      </SessionProjectMenu>
    ));
  }
  return (
    <section className="sess-project-overview" aria-label={interfaceCopy('项目概览')}>
      {error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
          <TextButton
            autoInsertSpace={false}
            className="sess-text-button"
            onClick={() => setReload((v) => v + 1)}
            type="text"
          >
            {interfaceCopy('刷新')}
          </TextButton>
        </StatusNotice>
      ) : null}
      {!project && !error ? (
        <StatusNotice as="p" tone="info" className="sess-muted" role="status">
          {interfaceCopy('读取项目…')}
        </StatusNotice>
      ) : null}
      {project ? (
        <>
          <header>
            <div>
              <h1 className="sess-project-title">
                <ProjectMark appearance={project.appearance} size={24} />
                {project.name}
              </h1>
              <NativeAgentBadge source={project.externalAgent} />
            </div>
            <div className="sess-project-actions">
              <TextButton
                autoInsertSpace={false}
                className="sess-text-button"
                disabled={busy}
                onClick={editProject}
                type="text"
              >
                <Pencil size={14} />
                {interfaceCopy('编辑')}
              </TextButton>
              {project.lifecycle === 'active' ? (
                <ConfirmActionButton
                  disabled={busy}
                  icon={<Archive size={14} />}
                  confirmTitle={interfaceCopy('归档“{{v0}}”？', { v0: project.name })}
                  confirmContent={interfaceCopy(
                    '归档后暂停在项目中继续工作，历史会话与资料保留，可随时恢复。'
                  )}
                  onConfirm={() => save({ lifecycle: 'archived' })}
                >
                  {interfaceCopy('归档')}
                </ConfirmActionButton>
              ) : (
                <TextButton
                  disabled={busy}
                  icon={<Archive size={14} />}
                  onClick={() => void save({ lifecycle: 'active' })}
                >
                  {interfaceCopy('恢复')}
                </TextButton>
              )}
            </div>
          </header>

          {!showHome ? (
            <div className="sess-project-back">
              <TextButton type="text" onClick={returnHome}>
                <ArrowLeft size={16} aria-hidden />
                {interfaceCopy('项目概览')}
              </TextButton>
            </div>
          ) : null}
          <div className="sess-project-panel-content" ref={homeRef}>
            {contribution && view === contribution.key ? contribution.content : null}
            {showHome ? (
              <ProjectHomeCards
                project={project}
                sessions={
                  sessions.length ? (
                    sessionEntries(
                      [...sessions]
                        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                        .slice(0, 4)
                    )
                  ) : !sessionsLoading && !sessionsError ? (
                    <p className="sess-muted">{interfaceCopy('还没有项目会话')}</p>
                  ) : null
                }
                loading={sessionsLoading}
                error={sessionsError}
                onRetry={() => setReload((value) => value + 1)}
                onChanged={setProject}
                onOpen={selectView}
                onCompose={startConversation}
                contribution={contribution}
              />
            ) : null}
            {view === 'templates' && (
              <section>
                <h2>{interfaceCopy('项目模板库')}</h2>
                <PluginSurface
                  key={project.id}
                  slot="market.section"
                  id="templates"
                  project={{ id: project.id, active: project.lifecycle === 'active' }}
                />
              </section>
            )}
            {view === 'memory' ? (
              <ProjectPanels
                key={project.id}
                projectId={project.id}
                onBrowse={() => navigate(memoryScopeHref('project', project.id))}
                active={project.lifecycle === 'active'}
              />
            ) : null}
            {view === 'highlights' ? <ProjectHighlights projectId={project.id} /> : null}
            {view === 'files' && !layout?.openProjectFiles ? (
              <>
                <ProjectFiles projectId={project.id} />
                <ProjectReferences
                  key={project.id}
                  projectId={project.id}
                  active={project.lifecycle === 'active'}
                />
                <Disclosure className="sess-project-environment">
                  <Disclosure.Summary>{interfaceCopy('代码工作区')}</Disclosure.Summary>
                  <ProjectWorkspacePanel projectId={project.id} />
                </Disclosure>
              </>
            ) : null}
            {view === 'settings' ? (
              !project.description.trim() ? (
                <ContentState
                  layout="fill"
                  title={interfaceCopy('尚未填写项目说明')}
                  actions={
                    <TextButton disabled={busy} onClick={editProject}>
                      {interfaceCopy('添加项目说明')}
                    </TextButton>
                  }
                />
              ) : (
                <div className="sess-project-settings">
                  <h3>{interfaceCopy('项目说明')}</h3>
                  <p>{project.description}</p>
                  <p className="sess-muted">
                    {interfaceCopy('项目说明用于后续输入，不包含其他会话的完整历史。')}
                  </p>
                </div>
              )
            ) : null}
            {project.lifecycle === 'archived' ? (
              <p className="sess-muted">
                {interfaceCopy('项目已归档，历史会话仍然保留。恢复后可以继续工作。')}
              </p>
            ) : null}
            {view === 'sessions' ? (
              <div className="sess-project-sessions">
                {sessions.length > 0 ? (
                  <>
                    <div className="sess-project-section-heading">
                      <h3>{interfaceCopy('项目会话')}</h3>
                      <div className="sess-project-actions">
                        <TextButton
                          autoInsertSpace={false}
                          htmlType="button"
                          className="sess-text-button"
                          disabled={project.lifecycle !== 'active'}
                          onClick={startConversation}
                          type="text"
                        >
                          {interfaceCopy('新建会话')}
                        </TextButton>
                      </div>
                    </div>
                    <UnifiedSearchInput
                      className="sess-project-session-search"
                      aria-label={interfaceCopy('搜索项目会话')}
                      placeholder={interfaceCopy('搜索项目会话')}
                      value={search}
                      onChange={(value) => setSearch(value)}
                    />
                  </>
                ) : null}
                {sessionsLoading ? (
                  <StatusNotice as="p" tone="info" role="status">
                    {interfaceCopy('读取会话…')}
                  </StatusNotice>
                ) : null}
                {sessionsError ? (
                  <StatusNotice as="p" tone="error" role="alert">
                    {sessionsError}
                    <TextButton onClick={() => setReload((value) => value + 1)}>
                      {interfaceCopy('重试')}
                    </TextButton>
                  </StatusNotice>
                ) : null}
                {sessionEntries(shownSessions)}
              </div>
            ) : null}
            {view === 'sessions' && !sessionsLoading && !sessionsError && !shownSessions.length ? (
              <ContentState
                layout="fill"
                title={
                  search.trim() ? interfaceCopy('没有匹配的会话') : interfaceCopy('还没有项目会话')
                }
                actions={
                  search.trim() ? (
                    <TextButton onClick={() => setSearch('')}>
                      {interfaceCopy('清除搜索')}
                    </TextButton>
                  ) : (
                    <TextButton
                      disabled={project.lifecycle !== 'active'}
                      onClick={startConversation}
                    >
                      {interfaceCopy('新建会话')}
                    </TextButton>
                  )
                }
              />
            ) : null}
          </div>
          <Modal
            title={interfaceCopy('编辑项目')}
            open={editing}
            onCancel={() => {
              if (!busy) setEditing(false);
            }}
            onOk={() => void save({ name: name.trim(), description, appearance })}
            okText={interfaceCopy('保存')}
            cancelText={interfaceCopy('取消')}
            confirmLoading={busy}
            okButtonProps={{ disabled: !name.trim() }}
          >
            <div className="sess-project-form">
              <div className="sess-project-name-field">
                <label htmlFor={nameFieldId}>{interfaceCopy('项目名称')}</label>
                <TextInput
                  id={nameFieldId}
                  maxLength={120}
                  value={name}
                  disabled={busy}
                  prefix={
                    <ProjectAppearancePicker
                      value={appearance}
                      onChange={setAppearance}
                      disabled={busy}
                    />
                  }
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <label>
                {interfaceCopy('项目说明')}
                <MultilineInput
                  rows={7}
                  maxLength={12000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              {error ? (
                <StatusNotice as="p" tone="error" role="alert">
                  {error}
                </StatusNotice>
              ) : null}
            </div>
          </Modal>
        </>
      ) : null}
    </section>
  );
}

/** Phase 3 file browser: one-level listings of the database file workspace, with paginated text reads. */
export function ProjectFiles({ projectId }: { projectId: string }) {
  useInterfaceLanguage();
  const host = useProjectOpen();
  return host ? (
    <ProjectFilesNavigation projectId={projectId} />
  ) : (
    <StandaloneProjectFiles projectId={projectId} />
  );
}
function StandaloneProjectFiles({ projectId }: { projectId: string }) {
  useInterfaceLanguage();
  const navigate = useNavigate();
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
    <section className="sess-project-files" aria-label={interfaceCopy('项目文件')}>
      <h3>
        <spectrumIcons.folder size={24} /> {interfaceCopy(' 项目文件')}
      </h3>
      {error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
          <TextButton
            autoInsertSpace={false}
            className="sess-text-button"
            onClick={() => setReload((v) => v + 1)}
            type="text"
          >
            {interfaceCopy('重试')}
          </TextButton>
        </StatusNotice>
      ) : null}
      {loading ? (
        <StatusNotice as="p" tone="info" className="sess-muted" role="status">
          {interfaceCopy('读取文件列表…')}
        </StatusNotice>
      ) : !error && entries.length === 0 ? (
        <ContentState
          layout="fill"
          title={prefix ? interfaceCopy('此文件夹为空') : interfaceCopy('还没有项目文件')}
          actions={
            prefix ? (
              <TextButton onClick={() => setPrefix('')}>{interfaceCopy('返回根目录')}</TextButton>
            ) : (
              <TextButton onClick={() => navigate(projectHref(projectId) + '&tab=sessions')}>
                {interfaceCopy('前往项目会话')}
              </TextButton>
            )
          }
        />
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
                {interfaceCopy('根目录')}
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
                      <FileTypeIcon name={entry.name} folder /> {entry.name}/
                    </TextButton>
                  ) : (
                    <TextButton
                      autoInsertSpace={false}
                      className="sess-text-button sess-project-entry"
                      onClick={() => void open(entry)}
                      type="text"
                    >
                      <FileTypeIcon name={entry.name} /> {entry.name}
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
          {truncated ? (
            <p className="sess-muted">{interfaceCopy('文件较多，仅显示前 2000 项。')}</p>
          ) : null}
          {selected ? (
            <div
              className="sess-project-file-view"
              aria-label={interfaceCopy('文件 {{v0}}', { v0: selected.path })}
            >
              <header>
                <code>{selected.path}</code>
                <TextButton
                  autoInsertSpace={false}
                  className="sess-text-button"
                  onClick={() => setSelected(null)}
                  type="text"
                >
                  {interfaceCopy('关闭')}
                </TextButton>
              </header>
              {reading && !page ? (
                <StatusNotice as="p" tone="info" className="sess-muted" role="status">
                  {interfaceCopy('读取文件…')}
                </StatusNotice>
              ) : null}
              {page ? (
                page.formatClass === 'binary' ? (
                  <p className="sess-muted">{page.note}</p>
                ) : (
                  <>
                    <pre>{text}</pre>
                    <p className="sess-muted">
                      {interfaceCopy('共 ')}
                      {page.totalCharacters} {interfaceCopy(' 字符 · 版本 ')}
                      {page.file.version}
                      {page.nextOffset !== null ? (
                        <TextButton
                          autoInsertSpace={false}
                          className="sess-text-button"
                          disabled={reading}
                          onClick={() => void more()}
                          type="text"
                        >
                          {interfaceCopy('继续读取')}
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
  useInterfaceLanguage();
  return <HighlightsList scope={{ kind: 'project', id: projectId }} />;
}

/** Recorded branch/dirty/last-command facts plus live diff and history readback. */
export function ProjectWorkspacePanel({ projectId }: { projectId: string }) {
  useInterfaceLanguage();
  const host = useProjectOpen();
  return host ? (
    <TextButton type="text" onClick={() => host.openGit(projectId)}>
      <GitBranch size={14} />
      {interfaceCopy('源代码管理')}
    </TextButton>
  ) : (
    <StandaloneProjectWorkspacePanel projectId={projectId} />
  );
}
function StandaloneProjectWorkspacePanel({ projectId }: { projectId: string }) {
  useInterfaceLanguage();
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
      <section className="sess-project-workspace" aria-label={interfaceCopy('执行工作区')}>
        <h3>
          <GitBranch size={14} /> {interfaceCopy(' 执行工作区')}
        </h3>
        <p className="sess-muted">
          {interfaceCopy('项目执行目录未配置，暂不能运行程序或使用 Git。')}
        </p>
      </section>
    );
  return (
    <section className="sess-project-workspace" aria-label={interfaceCopy('执行工作区')}>
      <h3>
        <GitBranch size={14} /> {interfaceCopy(' 执行工作区')}
      </h3>
      {error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      ) : null}
      <p className="sess-muted">
        {interfaceCopy('分支 ')}
        {branch ?? '—'} {interfaceCopy(' · 未提交变更 ')}
        {dirtyFiles} {interfaceCopy(' 项')}
        {state?.lastCommand
          ? interfaceCopy(' · 最近命令 {{v0}}（exit {{v1}}）', {
              v0: state.lastCommand.command,
              v1:
                state.lastCommand.exitCode === null
                  ? interfaceCopy('未正常退出')
                  : state.lastCommand.exitCode
            })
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
          {interfaceCopy('查看差异')}
        </TextButton>
        <TextButton
          autoInsertSpace={false}
          className="sess-text-button"
          disabled={logBusy}
          onClick={() => void showLog()}
          type="text"
        >
          <History size={14} /> {interfaceCopy(' 提交历史')}
        </TextButton>
      </div>
      {diff ? (
        diff.patch ? (
          <>
            <pre className="sess-project-diff">{diff.patch.slice(0, 64_000)}</pre>
            {diff.patch.length > 64_000 || diff.truncated ? (
              <p className="sess-muted">
                {interfaceCopy('差异内容较长，仅显示开头部分；可在会话中请求读取完整差异。')}
              </p>
            ) : null}
          </>
        ) : (
          <p className="sess-muted">{interfaceCopy('工作区与最近提交没有差异。')}</p>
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
          <p className="sess-muted">{interfaceCopy('还没有提交记录。')}</p>
        )
      ) : null}
    </section>
  );
}

export function ProjectAssignment({
  sessionId,
  title = interfaceCopy('当前会话'),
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
  useInterfaceLanguage();
  const catalog = useProjectsCatalog();
  const [action, setAction] = useState<'choose' | 'remove'>();
  if (!catalog.available) return null;
  return (
    <div className="sess-project-assignment">
      {projectId ? (
        <Link className="sess-text-button" to={projectHref(projectId)}>
          {catalog.projects.find((project) => project.id === projectId)?.name ??
            interfaceCopy('打开项目')}
        </Link>
      ) : (
        <span>{interfaceCopy('未归入项目')}</span>
      )}
      <TextButton
        autoInsertSpace={false}
        htmlType="button"
        className="sess-text-button"
        aria-label={interfaceCopy('移动会话')}
        disabled={disabled}
        onClick={() => setAction('choose')}
        title={disabled ? interfaceCopy('请等待当前任务与排队输入结束后再移动会话。') : undefined}
        type="text"
      >
        {projectId ? interfaceCopy('移动到其他项目') : interfaceCopy('添加到项目')}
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
          {interfaceCopy('移出项目')}
        </TextButton>
      ) : null}
      {disabled ? <small>{interfaceCopy('当前有未结束的工作，暂不能移动')}</small> : null}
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
