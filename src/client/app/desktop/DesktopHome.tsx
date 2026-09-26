import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileText,
  Folder,
  House,
  LayoutGrid,
  ListTodo,
  Maximize2,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Store,
  Users,
  type LucideIcon
} from 'lucide-react';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import {
  useAaasAgents,
  useCollaborationRuns,
  useKnowledgeBases,
  useMatters,
  useMemoryItems
} from '@tlaic/shared/hooks';
import { AgentInputComposer, type AgentInputComposerParticipant } from '@tlaic/shared/ui';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { SystemCard } from '../../shared/ui/SystemCard';
import { WindowControls } from '../../shared/ui/WindowControls';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import './DesktopHome.css';
import { ApplicationIcon, desktopApplications } from '../workspace/applications';

const apps: {
  name: string;
  short: string;
  description: string;
  to: string;
  icon: LucideIcon;
  tone: string;
}[] = [
  {
    name: '文件与资料',
    short: '文件',
    description: '知识文档 · 协作成果',
    to: '/knowledge?scope=self',
    icon: Folder,
    tone: 'blue'
  },
  {
    name: '知识库',
    short: '知识库',
    description: '沉淀 · 检索 · 应用',
    to: '/knowledge',
    icon: BookOpen,
    tone: 'violet'
  },
  {
    name: '记忆',
    short: '记忆',
    description: '让 AI 记住你',
    to: '/memory',
    icon: Brain,
    tone: 'pink'
  },
  {
    name: '智能体中心',
    short: '智能体',
    description: '发现 · 创建 · 使用',
    to: '/market/agents',
    icon: Bot,
    tone: 'cyan'
  },
  {
    name: '任务',
    short: '任务',
    description: '计划 · 执行 · 跟进',
    to: '/matters',
    icon: Check,
    tone: 'green'
  },
  {
    name: '应用商店',
    short: '应用',
    description: '扩展 · 插件 · 生产力',
    to: '/market/plugins',
    icon: Store,
    tone: 'purple'
  }
];
const suggestions = [
  '帮我分析这个行业的最新趋势',
  '制定一个产品上线计划',
  '整理最近的会议纪要',
  '生成一份研究报告',
  '对比几个竞品的优缺点',
  '帮我安排下周的任务'
];
const catalogSections = [
  {
    title: '智能体',
    description: '找到与你并肩工作的伙伴',
    icon: Bot,
    tone: 'cyan',
    to: '/market/agents'
  },
  {
    title: '插件',
    description: '连接工具，扩展工作能力',
    icon: Store,
    tone: 'violet',
    to: '/market/plugins'
  },
  {
    title: '技能',
    description: '把专业经验带入每次协作',
    icon: Sparkles,
    tone: 'blue',
    to: '/market/skills'
  },
  {
    title: '工作流',
    description: '将重复工作变为有序流程',
    icon: LayoutGrid,
    tone: 'green',
    to: '/market/workflows'
  }
];
const capabilities = [
  {
    title: '深度研究',
    description: '从问题出发，探索新的可能',
    icon: Search,
    tone: 'blue',
    prompt: '我想开展一项深度研究，请先帮我明确研究目标与范围。'
  },
  {
    title: '创建文档',
    description: '把想法整理为清晰的表达',
    icon: FileText,
    tone: 'violet',
    prompt: '我想创建一份文档，请先和我确认内容与格式。'
  },
  {
    title: '分析数据',
    description: '理解信息，发现关键洞察',
    icon: LayoutGrid,
    tone: 'green',
    prompt: '我想分析一组数据，请先告诉我需要提供哪些材料。'
  },
  {
    title: '生成方案',
    description: '让每个想法，都更进一步',
    icon: Sparkles,
    tone: 'pink',
    prompt: '帮我制定一份可执行的方案，请先了解我的目标和约束。'
  }
];

function AppIcon({ icon: Icon, tone = 'violet' }: { icon: LucideIcon; tone?: string }) {
  const index =
    Icon === Folder
      ? 0
      : Icon === BookOpen
        ? 1
        : Icon === Brain
          ? 2
          : Icon === Bot
            ? 3
            : Icon === Check || Icon === CheckCircle2 || Icon === ListTodo
              ? 4
              : Icon === Store
                ? 5
                : Icon === Settings2
                  ? 6
                  : Icon === Sparkles
                    ? 7
                    : 8;
  return <ApplicationIcon index={index} className={`os-app-icon os-tone-${tone}`} />;
}

const DesktopWidgets = createContext<{ dismissed: string[]; dismiss: (title: string) => void }>({
  dismissed: [],
  dismiss: () => undefined
});

function WindowCard({
  title,
  icon: Icon,
  children,
  className = '',
  to,
  window = false
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
  to: string;
  window?: boolean;
}) {
  const { style } = useDesktopStyle();
  const widgets = useContext(DesktopWidgets);
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  if (widgets.dismissed.includes(title)) return null;
  const desktop = style === 'macos' || style === 'windows';
  const controls = (
    <WindowControls
      style={style}
      closeLabel={`关闭${title}卡片`}
      minimizeLabel={`${collapsed ? '展开' : '收起'}${title}卡片`}
      maximizeLabel={`打开${title}窗口`}
      collapsed={collapsed}
      onClose={() => widgets.dismiss(title)}
      onMinimize={() => setCollapsed(!collapsed)}
      onMaximize={() => navigate(to)}
    />
  );
  return (
    <SystemCard
      title={title}
      icon={<Icon size={17} aria-hidden="true" />}
      className={`os-card ${className}${window ? ' os-window' : ''}${collapsed ? ' is-collapsed' : ''}`}
      headerStart={style === 'macos' ? controls : undefined}
      headingClassName="os-card-heading"
      bodyClassName="os-card-content"
      action={
        style === 'windows' ? (
          controls
        ) : !desktop ? (
          <Link to={to} aria-label={`打开${title}`} className="os-card-open">
            {window ? <Maximize2 size={13} /> : <ChevronRight size={16} />}
          </Link>
        ) : undefined
      }
    >
      {children}
    </SystemCard>
  );
}

function QueryMessage({
  signedIn,
  loading,
  error,
  empty,
  children,
  count,
  retry
}: {
  signedIn: boolean;
  loading: boolean;
  error: unknown;
  empty: string;
  children: ReactNode;
  count: number;
  retry: () => unknown;
}) {
  const { requestLogin } = useAuthChallenge();
  if (!signedIn)
    return (
      <div className="os-empty">
        <span>登录后，工作在这里接续</span>
        <button onClick={() => requestLogin('manual')}>
          登录 KeeCo <ArrowRight size={14} />
        </button>
      </div>
    );
  if (loading)
    return (
      <div className="os-loading" role="status">
        正在加载…
        <i />
        <i />
        <i />
      </div>
    );
  if (error)
    return (
      <div className="os-empty" role="status">
        <span>暂时无法加载</span>
        <button onClick={() => void retry()}>重新加载</button>
      </div>
    );
  if (!count)
    return (
      <div className="os-empty">
        <span>{empty}</span>
        <small>从一次协作开始，积累你的工作空间。</small>
      </div>
    );
  return children;
}

function ClockWidget({ now }: { now: Date }) {
  return (
    <section className="os-card os-clock" aria-label="日期与时间">
      <div>
        <span>
          {now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}
        </span>
        <time dateTime={now.toISOString()}>
          {now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
        </time>
        <small>保持好奇，奔赴更大的世界</small>
      </div>
    </section>
  );
}

function Launcher({ className = '', onMore }: { className?: string; onMore?: () => void }) {
  return (
    <nav className={`os-launcher ${className}`} aria-label="桌面应用">
      {apps.map((app) => (
        <Link to={app.to} key={app.name}>
          <AppIcon icon={app.icon} tone={app.tone} />
          <span>
            <strong>{app.name}</strong>
            <small>{app.description}</small>
          </span>
          <ChevronRight className="os-launcher-chevron" size={15} />
        </Link>
      ))}
      {onMore && (
        <button className="os-launcher-more" onClick={onMore}>
          <ApplicationIcon index={8} className="os-app-icon" />
          <span>
            <strong>更多</strong>
            <small>全部应用与资源</small>
          </span>
        </button>
      )}
    </nav>
  );
}

export default function DesktopHome() {
  const { style } = useDesktopStyle();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const signedIn = status === 'authenticated';
  const queryOptions = { enabled: signedIn, retry: false };
  const tasks = useMatters({ limit: 5, relationship: 'all', state: 'active' }, queryOptions);
  const knowledge = useKnowledgeBases('self', queryOptions);
  const agents = useAaasAgents(undefined, queryOptions);
  const memory = useMemoryItems({}, queryOptions);
  const recent = useCollaborationRuns(4, undefined, queryOptions);
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const [prompt, setPrompt] = useState('');
  const [files, setFiles] = useState<{ id: string; file: File }[]>([]);
  const [participants, setParticipants] = useState<AgentInputComposerParticipant[]>([]);
  const [startOpen, setStartOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const startRef = useRef<HTMLDivElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const mobile = style === 'ios' || style === 'android';
  const taskItems = tasks.data?.data ?? [];
  const bases = knowledge.data ?? [];
  const agentItems = agents.data ?? [];
  const memoryItems = memory.data?.items ?? [];
  const recentItems = recent.data?.data ?? [];
  const hasContent = (count: number, query: { isLoading: boolean; error: unknown }) =>
    signedIn && (count > 0 || query.isLoading || Boolean(query.error));
  const showKnowledge = hasContent(bases.length, knowledge);
  const showMemory = hasContent(memoryItems.length, memory);
  const showTasks = hasContent(taskItems.length, tasks);
  const showAgents = hasContent(agentItems.length, agents);
  const showRecent = hasContent(recentItems.length, recent);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!startOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setStartOpen(false);
        startButton.current?.focus();
      }
    };
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !startRef.current?.contains(event.target) &&
        !startButton.current?.contains(event.target)
      )
        setStartOpen(false);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', outside);
    };
  }, [startOpen]);

  function startConversation(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!signedIn) {
      requestLogin('manual');
      return;
    }
    navigate(`/agent?prompt=${encodeURIComponent(trimmed)}`, {
      state: { files: files.map((item) => item.file), participants, sendOnArrival: true }
    });
  }
  function preparePrompt(text: string) {
    setPrompt(text);
    composer.current?.focus();
  }
  const account = (
    <button
      className="os-account"
      aria-label={signedIn ? '我的账户' : '登录 KeeCo'}
      onClick={() => (signedIn ? navigate('/settings?section=account') : requestLogin('manual'))}
    >
      {signedIn ? user?.name?.slice(0, 2) || '我' : '登录'}
    </button>
  );

  const taskCard = (
    <WindowCard title="进行中的任务" icon={ListTodo} to="/matters" className="os-tasks">
      <QueryMessage
        signedIn={signedIn}
        loading={tasks.isLoading}
        error={tasks.error}
        empty="还没有进行中的任务"
        count={taskItems.length}
        retry={tasks.refetch}
      >
        <ul className="os-row-list">
          {taskItems.map((task) => (
            <li key={task.matterId}>
              <Link to={`/matter?matterId=${encodeURIComponent(task.matterId)}`}>
                <span className="os-task-ring" />
                <span>{task.title}</span>
                <ChevronRight size={14} />
              </Link>
            </li>
          ))}
        </ul>
      </QueryMessage>
      <Link className="os-card-footer" to="/agent">
        <span>开启新的工作</span>
        <ArrowRight size={14} />
      </Link>
    </WindowCard>
  );
  const knowledgeCard = (
    <WindowCard
      title="知识库"
      icon={BookOpen}
      to="/knowledge?scope=self"
      className="os-knowledge"
      window
    >
      <div className="os-card-tabs">
        <span>我的知识库</span>
        <Link to="/knowledge?scope=tenant">团队知识库</Link>
      </div>
      <QueryMessage
        signedIn={signedIn}
        loading={knowledge.isLoading}
        error={knowledge.error}
        empty="让知识成为下一次灵感"
        count={bases.length}
        retry={knowledge.refetch}
      >
        <ul className="os-row-list">
          {bases.slice(0, 4).map((base) => (
            <li key={base.id}>
              <Link to={`/knowledge?scope=self&id=${encodeURIComponent(base.id)}`}>
                <AppIcon icon={BookOpen} tone="blue" />
                <span>
                  <strong>{base.name}</strong>
                  <small>{base.itemCount} 篇文档</small>
                </span>
                <ChevronRight size={14} />
              </Link>
            </li>
          ))}
        </ul>
      </QueryMessage>
    </WindowCard>
  );
  const memoryCard = (
    <WindowCard title="记忆" icon={Brain} to="/memory" className="os-memory">
      <div className="os-card-tabs">
        <span>近期记忆</span>
        <Link to="/memory">我的记忆库</Link>
      </div>
      <QueryMessage
        signedIn={signedIn}
        loading={memory.isLoading}
        error={memory.error}
        empty="值得记住的事，留在这里"
        count={memoryItems.length}
        retry={memory.refetch}
      >
        <ul className="os-row-list">
          {memoryItems.slice(0, 3).map((item) => (
            <li key={item.id}>
              <Link to="/memory">
                <FileText size={16} />
                <span>{item.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </QueryMessage>
    </WindowCard>
  );
  const recentCard = (
    <WindowCard title="最近进展" icon={Clock3} to="/matters" className="os-recent">
      <QueryMessage
        signedIn={signedIn}
        loading={recent.isLoading}
        error={recent.error}
        empty="每次协作，都从这里继续"
        count={recentItems.length}
        retry={recent.refetch}
      >
        <ul className="os-row-list">
          {recentItems.map((item) => (
            <li key={item.collaborationId}>
              <Link to={`/?cid=${encodeURIComponent(item.collaborationId)}`}>
                <AppIcon icon={FileText} tone="blue" />
                <span>
                  <strong>{item.title || '未命名协作'}</strong>
                  <small>继续协作</small>
                </span>
                <ChevronRight size={14} />
              </Link>
            </li>
          ))}
        </ul>
      </QueryMessage>
    </WindowCard>
  );
  const agentsCard = (
    <WindowCard title="智能体中心" icon={Bot} to="/market/agents" className="os-agents" window>
      <div className="os-card-tabs">
        <span>我的智能体</span>
        <Link to="/market/agents">发现更多</Link>
      </div>
      <QueryMessage
        signedIn={signedIn}
        loading={agents.isLoading}
        error={agents.error}
        empty="找到与你并肩工作的智能体"
        count={agentItems.length}
        retry={agents.refetch}
      >
        <div className="os-agent-grid">
          {agentItems.slice(0, 6).map((agent, index) => (
            <Link key={agent.id} to="/agent" state={agentMentionNavigationState(agent)}>
              <AppIcon icon={Bot} tone={index % 2 ? 'violet' : 'cyan'} />
              <span>
                <strong>{agent.name}</strong>
                <small>{agent.subtitle || agent.description || '与你一起，推进工作'}</small>
              </span>
            </Link>
          ))}
        </div>
      </QueryMessage>
      <Link to="/market/agents" className="os-card-footer">
        <span>浏览智能体</span>
        <ArrowRight size={14} />
      </Link>
    </WindowCard>
  );
  const marketCard = (
    <WindowCard title="应用商店" icon={Store} to="/market/plugins" className="os-market">
      <div className="os-card-tabs">
        <span>探索能力</span>
        <Link to="/market/plugins">插件</Link>
        <Link to="/market/skills">技能</Link>
      </div>
      <div className="os-market-list">
        {catalogSections.map((item) => (
          <Link key={item.title} to={item.to}>
            <AppIcon icon={item.icon} tone={item.tone} />
            <span>
              <strong>{item.title}</strong>
              <small>{item.description}</small>
            </span>
            <ChevronRight size={15} />
          </Link>
        ))}
      </div>
      <Link to="/market/plugins" className="os-card-footer">
        <span>发现适合你的工具</span>
        <ArrowRight size={14} />
      </Link>
    </WindowCard>
  );
  const filesCard = (
    <WindowCard
      title="文件与资料"
      icon={Folder}
      to="/knowledge?scope=self"
      className="os-files"
      window
    >
      <div className="os-files-toolbar">
        <Folder size={15} />
        <span>我的工作空间</span>
        <Link to="/knowledge?scope=self" aria-label="查找文档">
          <Search size={16} />
        </Link>
      </div>
      <div className="os-files-body">
        <nav aria-label="资料范围">
          <Link to="/knowledge?scope=self" className="is-active">
            <Folder size={15} />
            个人空间
          </Link>
          <Link to="/knowledge?scope=tenant">
            <Users size={15} />
            团队空间
          </Link>
          <Link to="/matters">
            <Clock3 size={15} />
            工作成果
          </Link>
        </nav>
        <div className="os-folder-grid">
          {[
            { title: '个人知识文档', to: '/knowledge?scope=self', hint: '整理你的资料' },
            { title: '团队知识文档', to: '/knowledge?scope=tenant', hint: '共享团队知识' },
            { title: '协作与成果', to: '/matters', hint: '接续正在做的事' },
            { title: '记忆档案', to: '/memory', hint: '找回重要的细节' }
          ].map((folder) => (
            <Link key={folder.title} to={folder.to}>
              <ApplicationIcon index={0} className="os-folder-artwork" />
              <strong>{folder.title}</strong>
              <small>{folder.hint}</small>
            </Link>
          ))}
        </div>
      </div>
    </WindowCard>
  );
  const overviewCard = (
    <WindowCard title="系统概览" icon={LayoutGrid} to="/settings" className="os-overview">
      <div className="os-overview-grid">
        {[
          {
            title: '知识库',
            value: knowledge.isSuccess && signedIn ? `${bases.length} 个` : '—',
            icon: BookOpen,
            tone: 'blue',
            to: '/knowledge?scope=self'
          },
          {
            title: '我的智能体',
            value: agents.isSuccess && signedIn ? `${agentItems.length} 个` : '—',
            icon: Bot,
            tone: 'violet',
            to: '/market/agents'
          },
          {
            title: '记忆',
            value: memory.isSuccess && signedIn ? `${memoryItems.length} 条` : '—',
            icon: Brain,
            tone: 'pink',
            to: '/memory'
          },
          {
            title: '进行中任务',
            value:
              tasks.isSuccess && signedIn
                ? `${taskItems.length}${taskItems.length === 5 ? '+' : ''} 项`
                : '—',
            icon: CheckCircle2,
            tone: 'green',
            to: '/matters'
          }
        ]
          .filter((item) => Number.parseInt(item.value, 10) > 0)
          .map((item) => (
            <Link key={item.title} to={item.to}>
              <AppIcon icon={item.icon} tone={item.tone} />
              <span>
                <small>{item.title}</small>
                <strong>{item.value}</strong>
              </span>
            </Link>
          ))}
      </div>
    </WindowCard>
  );

  const assistantCard = (
    <section className="os-card os-assistant" aria-label="与 KeeCo 协作">
      <header className="os-assistant-heading">
        <ApplicationIcon index={7} className="os-orb" />
        <div>
          <h1>
            和 KeeCo 一起，
            <br />
            让想法变成成果<span className="os-caret"> |</span>
          </h1>
          <p>搜索、分析、创作、规划，让工作向前一步。</p>
        </div>
      </header>
      <AgentInputComposer
        className="os-home-composer"
        actionLayout="single"
        inputRef={composer}
        inputAriaLabel="桌面消息输入"
        value={prompt}
        onValueChange={setPrompt}
        onSubmit={() => startConversation(prompt)}
        placeholder={
          style === 'android'
            ? '有什么想法？和 KeeCo 一起，让想法变成成果'
            : style === 'macos'
              ? '告诉 KeeCo 你想做什么…'
              : '有什么想法？尽管问我…'
        }
        features={{
          files: true,
          agents: true,
          quickCommands: false,
          permission: false,
          model: false,
          voice: signedIn
        }}
        agents={agentItems}
        selectedParticipants={participants}
        onSelectedParticipantsChange={setParticipants}
        attachments={files.map(({ id, file }) => ({
          localId: id,
          name: file.name,
          mediaType: file.type,
          sizeBytes: file.size,
          state: 'ready' as const
        }))}
        onFilesSelected={(selected) =>
          setFiles((current) => [
            ...current,
            ...selected.map((file) => ({ id: crypto.randomUUID(), file }))
          ])
        }
        onAttachmentRemove={(id) => setFiles((current) => current.filter((item) => item.id !== id))}
        submitLabel="开始协作"
        submitDisabled={!prompt.trim()}
        headerActions={
          <Link className="os-composer-settings" to="/settings?section=collaboration">
            <Settings2 size={14} />
            协作设置
          </Link>
        }
      />
      <div className="os-capabilities">
        {capabilities.map((item) => (
          <button key={item.title} onClick={() => preparePrompt(item.prompt)}>
            <item.icon size={15} />
            {item.title}
          </button>
        ))}
      </div>
      <div className="os-suggestions">
        <span>
          <Sparkles size={13} />
          你可以试试
        </span>
        <div>
          {suggestions.map((text) => (
            <button key={text} onClick={() => preparePrompt(text)}>
              {text}
            </button>
          ))}
        </div>
      </div>
    </section>
  );

  const workspacePreview = (
    <WindowCard
      title="最近工作"
      icon={Sparkles}
      to={recentItems[0] ? `/?cid=${encodeURIComponent(recentItems[0].collaborationId)}` : '/agent'}
      className="os-workspace-preview"
      window
    >
      <nav className="os-workspace-tools" aria-label="工作空间工具">
        <Link to="/agent">
          <Sparkles size={14} />
          AI 协作
        </Link>
        <Link to="/knowledge">
          <BookOpen size={14} />
          知识
        </Link>
        <Link to="/matters">
          <ListTodo size={14} />
          任务
        </Link>
      </nav>
      <div className="os-workspace-preview-body">
        <div>
          <h1>继续上次的工作</h1>
          <p>把资料、知识与智能体连接起来，让工作持续向前。</p>
          <h2>接续你的工作</h2>
          <QueryMessage
            signedIn={signedIn}
            loading={recent.isLoading}
            error={recent.error}
            count={recentItems.length}
            empty="从一个目标开始，成果会在这里积累"
            retry={recent.refetch}
          >
            <ul className="os-row-list">
              {recentItems.slice(0, 3).map((item) => (
                <li key={item.collaborationId}>
                  <Link to={`/?cid=${encodeURIComponent(item.collaborationId)}`}>
                    <FileText size={16} />
                    <span>{item.title || '未命名协作'}</span>
                    <ChevronRight size={14} />
                  </Link>
                </li>
              ))}
            </ul>
          </QueryMessage>
          <Link className="os-workspace-start" to="/agent">
            开启新的协作
            <ArrowRight size={16} />
          </Link>
        </div>
        <figure>
          <img src="/desktop/alpine-workspace.png" alt="雪山与湖泊" />
          <figcaption>
            A More Open World
            <br />
            With AI.
          </figcaption>
        </figure>
      </div>
    </WindowCard>
  );

  return (
    <DesktopWidgets.Provider
      value={{ dismissed, dismiss: (title) => setDismissed((items) => [...items, title]) }}
    >
      <main className={`os-desktop os-${style}`} data-os-style={style} aria-label={`${style} 桌面`}>
        <header className="os-topbar">
          <Link to="/" className="os-brand" aria-label="KeeCo 首页">
            <img src="/logo.svg" alt="KeeCo" />
          </Link>
          <div className="os-topbar-actions">
            {dismissed.length > 0 && (
              <button
                aria-label="恢复桌面卡片"
                title="恢复桌面卡片"
                onClick={() => setDismissed([])}
              >
                <RotateCcw size={18} />
              </button>
            )}
            <button
              ref={startButton}
              onClick={() => setStartOpen(!startOpen)}
              aria-label="全部应用"
              aria-expanded={startOpen}
            >
              <LayoutGrid size={19} />
            </button>
            <button aria-label="开始新的协作" onClick={() => composer.current?.focus()}>
              <Search size={19} />
            </button>
            <Link to="/notifications" aria-label="通知中心">
              <Bell size={19} />
            </Link>
            <Link to="/settings?section=appearance" aria-label="系统设置">
              <Settings2 size={19} />
            </Link>
            {account}
          </div>
        </header>
        <div className="os-desktop-content">
          <div className="os-greeting">
            <div>
              <p>一起，共赴山海</p>
              <span>
                A More Open World
                <br />
                With AI.
              </span>
            </div>
            {mobile && <ClockWidget now={now} />}
          </div>
          {style === 'windows' && (
            <nav className="os-desktop-shortcuts" aria-label="桌面快捷方式">
              {apps
                .filter((_, i) => [0, 1, 2, 5].includes(i))
                .map((app) => (
                  <Link key={app.name} to={app.to}>
                    <AppIcon icon={app.icon} tone={app.tone} />
                    <span>{app.name}</span>
                  </Link>
                ))}
              <Link to="/settings?section=appearance">
                <AppIcon icon={Settings2} tone="slate" />
                <span>系统设置</span>
              </Link>
            </nav>
          )}
          <div className="os-desktop-grid">
            {style === 'macos' ? (
              <>
                <div className="os-desktop-column os-column-left">
                  {signedIn &&
                    bases.length + agentItems.length + memoryItems.length + taskItems.length > 0 &&
                    overviewCard}
                  {filesCard}
                  {showKnowledge && knowledgeCard}
                </div>
                <div className="os-desktop-column os-column-center">
                  {showRecent && workspacePreview}
                  {assistantCard}
                </div>
                <div className="os-desktop-column os-column-right">
                  {marketCard}
                  {showMemory && memoryCard}
                  {showTasks && taskCard}
                </div>
              </>
            ) : style === 'windows' ? (
              <>
                <div className="os-windows-main">
                  <div className="os-windows-upper">
                    {filesCard}
                    {showAgents && agentsCard}
                  </div>
                  <div className="os-windows-lower">
                    <div className="os-pinned-apps os-card">
                      <h2>已固定</h2>
                      <Launcher />
                      {showRecent && recentCard}
                    </div>
                    {assistantCard}
                  </div>
                </div>
                <div className="os-desktop-column os-column-right">
                  <ClockWidget now={now} />
                  {showTasks && taskCard}
                  {marketCard}
                </div>
              </>
            ) : (
              <>
                <Launcher onMore={style === 'android' ? () => setStartOpen(true) : undefined} />
                {assistantCard}
                {showTasks && taskCard}
                {showRecent && recentCard}
                {style === 'android' && showAgents && agentsCard}
                {marketCard}
              </>
            )}
          </div>
          {style === 'android' && (
            <Link className="os-mobile-banner" to="/agent">
              <span>
                KeeCo 让每一个想法，都更进一步<small>一起，共赴山海</small>
              </span>
              <ArrowRight size={25} />
            </Link>
          )}
        </div>
        {startOpen && (
          <div className="os-start-menu os-card" ref={startRef} role="region" aria-label="全部应用">
            <strong>你的工作空间</strong>
            <div className="os-all-applications">
              {desktopApplications.map((application) => (
                <Link to={application.href} key={application.id}>
                  <ApplicationIcon index={application.artwork} />
                  <strong>{application.name}</strong>
                </Link>
              ))}
            </div>
            <Link to="/settings?section=appearance" className="os-start-settings">
              <Settings2 size={20} />
              系统设置
              <ChevronRight size={16} />
            </Link>
          </div>
        )}
        {mobile && <MobileNavigation ios={style === 'ios'} />}
      </main>
    </DesktopWidgets.Provider>
  );
}

function MobileNavigation({ ios }: { ios: boolean }) {
  return (
    <nav aria-label="应用底部导航" className="os-mobile-navigation">
      <Link to="/" aria-current="page">
        <House size={22} />
        <span>首页</span>
      </Link>
      {apps
        .filter((_, i) => [0, ios ? 1 : 3, 4, 5].includes(i))
        .map((app) => (
          <Link key={app.name} to={app.to}>
            <app.icon size={22} />
            <span>{app.short}</span>
          </Link>
        ))}
    </nav>
  );
}
