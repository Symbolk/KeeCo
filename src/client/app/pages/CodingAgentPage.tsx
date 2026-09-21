import { App, Alert, Button, Card, Skeleton, Typography } from 'antd';
import {
  BookOpen,
  Bot,
  Code2,
  Copy,
  Cpu,
  KeyRound,
  Layers,
  Settings2,
  Plus,
  Wand2,
  Zap,
  type LucideIcon
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { useEffect, useMemo, useState } from 'react';
import { type AuthorizedModel, type CostByCurrency, type UsageBreakdown } from '@tlaic/shared/api';
import { resolveCodingAgentLogo, useBranding, type BrandLogoRecord } from '@tlaic/shared/branding';
import { formatCostByCurrency, formatTokens, isNativeChannelReady } from '@tlaic/shared/domain';
import { useSelfModels, useSelfUsage } from '@tlaic/shared/hooks';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import remarkGfm from 'remark-gfm';
import claudeCodeTutorial from './coding-agent-docs/claude-code.md?raw';
import clineTutorial from './coding-agent-docs/cline.md?raw';
import codebuddyTutorial from './coding-agent-docs/codebuddy.md?raw';
import codexTutorial from './coding-agent-docs/codex.md?raw';
import cursorTutorial from './coding-agent-docs/cursor.md?raw';
import opencodeTutorial from './coding-agent-docs/opencode.md?raw';
import openclawTutorial from './coding-agent-docs/openclaw.md?raw';
import otherTutorial from './coding-agent-docs/other.md?raw';
import qoderTutorial from './coding-agent-docs/qoder.md?raw';
import traeTutorial from './coding-agent-docs/trae.md?raw';

const { Text } = Typography;

type CodingAgentDocKey =
  | 'config'
  | 'codex'
  | 'claude-code'
  | 'codebuddy'
  | 'cursor'
  | 'opencode'
  | 'openclaw'
  | 'qoder'
  | 'trae'
  | 'cline'
  | 'other';

interface CodingToolDoc {
  key: Exclude<CodingAgentDocKey, 'config'>;
  name: string;
  description: string;
  protocolNote?: string;
  icon: LucideIcon;
  logoKey?: string;
  tone: string;
}

interface UsageTotalsLite {
  requestCount: number;
  totalTokens: number;
  costCents: number;
  costByCurrency?: CostByCurrency[];
}

const DOC_PLATFORM_ORIGIN_TOKEN = '{{PLATFORM_ORIGIN}}';
const DOC_OPENAI_GATEWAY_PATH = '/api/gateway/v1';
const DOC_ANTHROPIC_GATEWAY_PATH = '/api/gateway/anthropic';
const DOC_FALLBACK_PLATFORM_ORIGIN = 'http://testplatform.tlaic.ac.cn:12000';
const DOC_API_KEY_ENV_NAME = 'TONGMING_MAAS_API_KEY';
const DOC_API_KEY_ENV_REF = '$TONGMING_MAAS_API_KEY';
const DOC_API_KEY_PLACEHOLDER = '<your-coding-agent-api-key>';
const DOC_MODEL_PLACEHOLDER = '<authorized-model-id>';
const DOC_CLAUDE_MODEL_PLACEHOLDER = '<authorized-model-id>';
export const CODING_AGENT_CONFIG_ANCHOR = 'coding-agent-config';
export const CODING_AGENT_API_KEYS_ANCHOR = 'coding-agent-api-keys';
export const PROFILE_API_KEYS_PATH = '/profile/api-keys';

const codingToolTutorials: Record<Exclude<CodingAgentDocKey, 'config'>, string> = {
  codex: codexTutorial,
  'claude-code': claudeCodeTutorial,
  codebuddy: codebuddyTutorial,
  cursor: cursorTutorial,
  opencode: opencodeTutorial,
  openclaw: openclawTutorial,
  qoder: qoderTutorial,
  trae: traeTutorial,
  cline: clineTutorial,
  other: otherTutorial
};

const codingToolDocs: CodingToolDoc[] = [
  {
    key: 'codex',
    name: 'Codex',
    description:
      'OpenAI Codex CLI / 桌面编程助手，适合本地仓库理解、代码修改、测试修复和长任务执行。',
    icon: Code2,
    logoKey: 'codex',
    tone: 'blue'
  },
  {
    key: 'claude-code',
    name: 'Claude Code',
    description: 'AI 终端编程助手，适合命令行内自然语言开发、代码解释、测试修复与重构。',
    protocolNote:
      'Claude Code 使用平台 Anthropic Messages 兼容入口，Base URL 不同于 Codex、Cursor、Cline 这类 OpenAI-compatible 工具。',
    icon: Wand2,
    logoKey: 'claudeCode',
    tone: 'orange'
  },
  {
    key: 'codebuddy',
    name: 'CodeBuddy',
    description:
      '腾讯云 AI 编程命令行工具，适合通过 models.json 接入平台 OpenAI 兼容模型并在终端中执行代码任务。',
    icon: Bot,
    logoKey: 'codingAgent',
    tone: 'violet'
  },
  {
    key: 'cursor',
    name: 'Cursor',
    description: 'AI 编程编辑器，适合在 IDE 内使用 Chat、补全和 Agent 模式接入平台授权模型。',
    icon: Code2,
    logoKey: 'codingAgent',
    tone: 'blue'
  },
  {
    key: 'opencode',
    name: 'OpenCode',
    description: '开源 AI 编程代理工具，适合在终端或编辑器中接入自定义 OpenAI 兼容模型。',
    icon: Cpu,
    logoKey: 'opencode',
    tone: 'dark'
  },
  {
    key: 'openclaw',
    name: 'OpenClaw',
    description: '开源、自托管个人 AI 助手，适合长期运行、消息渠道联动和企业内网部署。',
    icon: Bot,
    logoKey: 'openclaw',
    tone: 'red'
  },
  {
    key: 'qoder',
    name: 'Qoder / Roo Code',
    description:
      'IDE 与 Roo Code 扩展组合，适合在编辑器内通过 OpenAI Compatible Provider 接入平台模型。',
    icon: Wand2,
    logoKey: 'codingAgent',
    tone: 'purple'
  },
  {
    key: 'trae',
    name: 'TRAE',
    description: '智能 IDE，适合在编辑器内完成代码补全、项目问答、Agent 编辑和调试辅助。',
    icon: Zap,
    logoKey: 'trae',
    tone: 'green'
  },
  {
    key: 'cline',
    name: 'Cline',
    description: 'VS Code 内的智能编程代理，适合文件编辑、命令执行、浏览器任务和多步骤修复。',
    icon: Layers,
    logoKey: 'cline',
    tone: 'purple'
  },
  {
    key: 'other',
    name: '其他工具',
    description: '支持 OpenAI-compatible 的智能 IDE、终端代理、模型路由器或企业自研工具。',
    icon: Code2,
    logoKey: 'codingAgent',
    tone: 'violet'
  }
];

function normalizeCodingAgentSection(section?: string): CodingAgentDocKey {
  if (!section || section === 'config') return 'config';
  return codingToolDocs.some((doc) => doc.key === section)
    ? (section as CodingAgentDocKey)
    : 'config';
}

export default function CodingAgentPage() {
  const [routeQuery] = useSearchParams();
  const location = useLocation();
  const section =
    routeQuery.get('section') ??
    (location.pathname.startsWith('/maas/coding-agent/')
      ? decodeURIComponent(location.pathname.split('/').filter(Boolean)[2] ?? '')
      : undefined);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const modelsQuery = useSelfModels({ enabled: signedIn });
  // 按租户结算周期统计，与额度入账口径一致。
  const usageQuery = useSelfUsage({ period: 'billing' }, { enabled: signedIn });
  const models = modelsQuery.data ?? [];
  const codingReadyModels = useMemo(
    () => models.filter((model) => model.codingAgentReady === true),
    [models]
  );
  const activeKey = normalizeCodingAgentSection(section);
  const codingUsage = useMemo(
    () => aggregateCodingAgentUsage(usageQuery.data?.byApplication),
    [usageQuery.data?.byApplication]
  );

  useEffect(() => {
    if (activeKey !== 'config') return;
    const anchor = location.hash.replace(/^#/, '');
    if (!anchor || ![CODING_AGENT_CONFIG_ANCHOR, CODING_AGENT_API_KEYS_ANCHOR].includes(anchor)) {
      return;
    }
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      document.getElementById(anchor)?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    });
  }, [activeKey, location.hash]);

  if (!signedIn) {
    return (
      <div className="coding-agent-page-state">
        <GuestAccessEmpty description={t('auth.catalogAfterLogin')} />
      </div>
    );
  }

  if (modelsQuery.isLoading && !modelsQuery.data) {
    return (
      <div className="coding-agent-page-state">
        <Card className="panel coding-agent-state-card">
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      </div>
    );
  }

  if (modelsQuery.isError && !modelsQuery.data) {
    const errorMessage =
      modelsQuery.error instanceof Error
        ? modelsQuery.error.message
        : '授权模型暂时加载失败，请稍后重试。';
    return (
      <div className="coding-agent-page-state">
        <Card className="panel coding-agent-state-card">
          <Alert
            showIcon
            type="error"
            title="授权模型加载失败"
            description={
              <div className="coding-agent-page-error-action">
                <span>{errorMessage}</span>
                <Button size="small" onClick={() => void modelsQuery.refetch()}>
                  重试
                </Button>
              </div>
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="maas-page coding-agent-page">
      <CodingAgentMaaSRail
        activeKey={activeKey}
        onOpenDemand={() => navigate('/maas?demand=coding-agent')}
        onSelectMaaSSection={(key) => navigate(`/maas#maas-${key}`)}
        onSelectCodingSection={(key) =>
          navigate(`/maas/coding-agent?section=${encodeURIComponent(key)}`)
        }
      />

      <main className="maas-main coding-agent-main">
        {activeKey === 'config' ? (
          <CodingAgentConfig usage={codingUsage} usageLoading={usageQuery.isLoading} />
        ) : (
          <CodingToolDocument
            doc={codingToolDocs.find((doc) => doc.key === activeKey) ?? codingToolDocs[0]}
            models={codingReadyModels}
            modelsLoading={modelsQuery.isLoading}
          />
        )}
      </main>
    </div>
  );
}

function CodingAgentMaaSRail({
  activeKey,
  onOpenDemand,
  onSelectMaaSSection,
  onSelectCodingSection
}: {
  activeKey: CodingAgentDocKey;
  onOpenDemand: () => void;
  onSelectMaaSSection: (key: string) => void;
  onSelectCodingSection: (key: CodingAgentDocKey) => void;
}) {
  return (
    <aside className="maas-left-rail" aria-label="MaaS 页面菜单">
      <div className="maas-left-rail-menu">
        <div className="maas-rail-section">
          <strong>模型服务</strong>
          <div className="maas-rail-list">
            <CodingAgentRailButton
              icon={Layers}
              title="模型目录"
              onClick={() => onSelectMaaSSection('catalog')}
            />
          </div>
        </div>

        <div className="maas-rail-section">
          <strong>接入服务</strong>
          <div className="maas-rail-list">
            <CodingAgentRailButton
              icon={KeyRound}
              title="调用接入"
              onClick={() => onSelectMaaSSection('access')}
            />
          </div>
        </div>

        <div className="maas-rail-section">
          <strong>接入AI工具</strong>
          <div className="maas-rail-list">
            <CodingAgentRailButton
              active={activeKey === 'config'}
              icon={Settings2}
              title="API Key 与用量"
              onClick={() => onSelectCodingSection('config')}
            />
          </div>
        </div>
      </div>

      <div className="app-left-rail-actions maas-left-rail-actions">
        <section className="maas-feedback-card app-feedback-card">
          <strong>需要接入AI服务?</strong>
          <span>反馈 Coding Agent 工具接入、模型授权或 API Key 诉求。</span>
          <Button
            className="aaas-soft-button app-feedback-button"
            icon={<Plus size={15} />}
            onClick={onOpenDemand}
          >
            提交需求
          </Button>
        </section>
      </div>
    </aside>
  );
}

function CodingAgentRailButton({
  active = false,
  icon: Icon,
  logo,
  onClick,
  title,
  variant = 'default'
}: {
  active?: boolean;
  icon: LucideIcon;
  logo?: BrandLogoRecord | null;
  onClick: () => void;
  title: string;
  variant?: 'default' | 'child';
}) {
  return (
    <button
      aria-label={title}
      className={`maas-rail-item${variant === 'child' ? ' maas-rail-item-child' : ''}${
        active ? ' maas-rail-item-active' : ''
      }`}
      title={title}
      type="button"
      onClick={onClick}
    >
      <span className="maas-rail-icon">
        {logo ? (
          <CodingAgentRailLogo icon={Icon} logo={logo} size={variant === 'child' ? 14 : 16} />
        ) : (
          <Icon size={variant === 'child' ? 14 : 16} />
        )}
      </span>
      <span className="maas-rail-label">{title}</span>
    </button>
  );
}

function CodingAgentRailLogo({
  icon: Icon,
  logo,
  size
}: {
  icon: LucideIcon;
  logo: BrandLogoRecord;
  size: number;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Icon size={size} />;
  return (
    <img
      className="maas-rail-logo-img"
      src={logo.src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function CodingAgentConfig({
  usage,
  usageLoading
}: {
  usage: UsageTotalsLite;
  usageLoading: boolean;
}) {
  const navigate = useNavigate();

  return (
    <Card
      id={CODING_AGENT_CONFIG_ANCHOR}
      className="panel coding-agent-config-card"
      title={
        <span className="maas-card-title">
          <Code2 size={17} />
          API Key 与用量
        </span>
      }
    >
      <section id={CODING_AGENT_API_KEYS_ANCHOR} className="coding-agent-key-panel">
        <div className="coding-agent-key-table-head">
          <span className="maas-card-title">
            <KeyRound size={17} />
            API Keys
          </span>
          <div className="coding-agent-key-actions">
            <Button
              className="maas-action-button"
              icon={<BookOpen size={14} />}
              href="/docs/app/coding-agent"
            >
              配置文档
            </Button>
            <Button
              className="maas-action-button maas-action-primary"
              icon={<KeyRound size={14} />}
              onClick={() => navigate(PROFILE_API_KEYS_PATH)}
            >
              前往个人中心
            </Button>
          </div>
        </div>

        <Text className="maas-card-description" type="secondary">
          Coding 工具专用 Key 统一在个人中心的 API Keys 中创建；新建时选择用途为「接入 Coding
          工具」。
        </Text>
        <Alert
          showIcon
          type="info"
          className="coding-agent-key-secret"
          title="API Key 由个人中心管理"
          description={
            <span>
              请前往{' '}
              <Button type="link" onClick={() => navigate(PROFILE_API_KEYS_PATH)}>
                个人中心 · API Keys
              </Button>{' '}
              创建、复制与删除密钥。
            </span>
          }
        />
      </section>

      <section className="coding-agent-usage-panel">
        <div>
          <strong>本结算周期 Coding Agent 用量</strong>
          <p>按 Coding Agent 用途单独聚合，Token 与费用可独立核算。</p>
        </div>
        {usageLoading ? (
          <div className="coding-agent-usage-skeleton" aria-busy="true" role="status">
            {Array.from({ length: 3 }).map((_, index) => (
              <div className="coding-agent-usage-skeleton-card" key={index}>
                <Skeleton active paragraph={{ rows: 1 }} title={{ width: '52%' }} />
              </div>
            ))}
          </div>
        ) : (
          <div className="coding-agent-usage-grid">
            <Metric label="请求数" value={usage.requestCount} />
            <Metric label="Token" value={formatTokens(usage.totalTokens)} />
            <Metric
              label="费用"
              value={formatCostByCurrency(usage.costByCurrency, usage.costCents)}
            />
          </div>
        )}
      </section>
    </Card>
  );
}

function CodingAgentToolLogo({ doc }: { doc: CodingToolDoc }) {
  const [failed, setFailed] = useState(false);
  const Icon = doc.icon;
  const logo = resolveCodingAgentLogo(doc.logoKey, doc.name, doc.key);
  return (
    <span className={`coding-agent-tool-logo coding-agent-tool-logo-${doc.tone}`}>
      {logo && !failed ? (
        <img
          className="coding-agent-tool-logo-img"
          src={logo.src}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon size={34} />
      )}
    </span>
  );
}

function CodingToolDocument({
  doc,
  models,
  modelsLoading
}: {
  doc: CodingToolDoc;
  models: AuthorizedModel[];
  modelsLoading: boolean;
}) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { profile: branding } = useBranding();
  const platformOrigin = useMemo(getPlatformOrigin, []);
  const codexModels = useMemo(
    () => (doc.key === 'codex' ? models.filter(isCodexResponsesModel) : []),
    [doc.key, models]
  );
  const claudeModels = useMemo(
    () => (doc.key === 'claude-code' ? models.filter(isClaudeMessagesModel) : []),
    [doc.key, models]
  );
  const snippet = useMemo(
    () => codingToolSnippet(doc, platformOrigin, branding.productName),
    [branding.productName, doc, platformOrigin]
  );
  const tutorial = useMemo(
    () =>
      materializeCodingAgentTutorial(
        codingToolTutorials[doc.key],
        platformOrigin,
        branding.productName
      ),
    [branding.productName, doc.key, platformOrigin]
  );

  async function copySnippet() {
    const copied = await copyText(snippet);
    if (copied) {
      void message.success(`${doc.name} 配置已复制`);
      return;
    }
    void message.error('复制失败，请手动复制');
  }

  return (
    <Card
      className="panel coding-agent-docs-card"
      title={
        <span className="maas-card-title">
          <Layers size={17} />
          {doc.name} 文档
        </span>
      }
    >
      <article className="coding-agent-doc-body">
        <header className="coding-agent-doc-header">
          <CodingAgentToolLogo doc={doc} />
          <div>
            <span className="coding-agent-doc-kicker">Coding Agent 接入文档</span>
            <h2>{doc.name}</h2>
            <p>{doc.description}</p>
          </div>
        </header>

        {doc.protocolNote && (
          <Alert showIcon type="info" title="接入说明" description={doc.protocolNote} />
        )}

        {doc.key === 'codex' && (
          <CodexModelCompatibilityAlert models={codexModels} loading={modelsLoading} />
        )}
        {doc.key === 'claude-code' && (
          <ClaudeModelCompatibilityAlert models={claudeModels} loading={modelsLoading} />
        )}

        <div className="coding-agent-doc-toolbar">
          <span>完整教程</span>
          <Button
            className="maas-api-copy-button"
            icon={<Copy size={14} />}
            onClick={() => void copySnippet()}
          >
            复制配置示例
          </Button>
        </div>

        <div className="coding-agent-doc-markdown">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href, children }) => {
                if (href?.startsWith('/')) {
                  return (
                    <a
                      className="coding-agent-doc-product-jump"
                      href={href}
                      onClick={(event) => {
                        event.preventDefault();
                        navigate(href);
                      }}
                    >
                      {children}
                    </a>
                  );
                }
                return (
                  <a href={href} target="_blank" rel="noreferrer">
                    {children}
                  </a>
                );
              }
            }}
          >
            {tutorial}
          </ReactMarkdown>
        </div>
      </article>
    </Card>
  );
}

function CodexModelCompatibilityAlert({
  models,
  loading
}: {
  models: AuthorizedModel[];
  loading: boolean;
}) {
  if (loading) {
    return (
      <Alert
        className="coding-agent-doc-model-alert"
        showIcon
        type="info"
        title="正在读取 Codex 可用模型"
      />
    );
  }
  if (models.length === 0) {
    return (
      <Alert
        className="coding-agent-doc-model-alert"
        showIcon
        type="warning"
        title="当前没有可用于 Codex 的模型"
        description="Codex 要求目标协议 openai.responses 同时具备 native 边与对应协议通道。仅有 pass 翻译或缺少通道的模型不会上架。请联系管理员配置协议路由图与供应商通道。"
      />
    );
  }
  return (
    <Alert
      className="coding-agent-doc-model-alert"
      showIcon
      type="success"
      title="当前可用于 Codex 的模型"
      description={
        <div>
          <div>请把下面的真实模型 ID 填入 Codex 配置，不要填写模型展示名称：</div>
          <div className="coding-agent-doc-model-list">
            {models.map((model) => (
              <div key={model.modelId}>
                <strong>{model.displayName}</strong>：<code>{model.modelId}</code>
              </div>
            ))}
          </div>
        </div>
      }
    />
  );
}

function ClaudeModelCompatibilityAlert({
  models,
  loading
}: {
  models: AuthorizedModel[];
  loading: boolean;
}) {
  if (loading) {
    return (
      <Alert
        className="coding-agent-doc-model-alert"
        showIcon
        type="info"
        title="正在读取 Claude Code 可用模型"
      />
    );
  }
  if (models.length === 0) {
    return (
      <Alert
        className="coding-agent-doc-model-alert"
        showIcon
        type="warning"
        title="当前没有可用于 Claude Code 的模型"
        description="Claude Code 要求目标协议 anthropic.messages 同时具备 native 边与对应协议通道。请联系管理员配置协议路由图与供应商通道。"
      />
    );
  }
  return (
    <Alert
      className="coding-agent-doc-model-alert"
      showIcon
      type="success"
      title="当前可用于 Claude Code 的模型"
      description={
        <div>
          <div>请把下面的真实模型 ID 填入 Claude Code 配置：</div>
          <div className="coding-agent-doc-model-list">
            {models.map((model) => (
              <div key={model.modelId}>
                <strong>{model.displayName}</strong>：<code>{model.modelId}</code>
              </div>
            ))}
          </div>
        </div>
      }
    />
  );
}

function isCodexResponsesModel(model: AuthorizedModel) {
  return isNativeChannelReady(model, 'openai.responses');
}

function isClaudeMessagesModel(model: AuthorizedModel) {
  return isNativeChannelReady(model, 'anthropic.messages');
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <span>
      <small>{label}</small>
      <strong>{value}</strong>
    </span>
  );
}

function aggregateCodingAgentUsage(items?: UsageBreakdown[]): UsageTotalsLite {
  const out: UsageTotalsLite = {
    requestCount: 0,
    totalTokens: 0,
    costCents: 0,
    costByCurrency: []
  };
  const costs = new Map<string, number>();
  for (const item of items ?? []) {
    if (item.label !== 'coding_agent' && item.id !== 'coding_agent') continue;
    out.requestCount += item.requestCount;
    out.totalTokens += item.totalTokens;
    out.costCents += item.costCents;
    for (const cost of item.costByCurrency ?? []) {
      costs.set(cost.currency, (costs.get(cost.currency) ?? 0) + cost.costCents);
    }
  }
  out.costByCurrency = [...costs.entries()].map(([currency, costCents]) => ({
    currency: currency as CostByCurrency['currency'],
    costCents
  }));
  return out;
}

function getPlatformOrigin() {
  if (typeof window === 'undefined') return DOC_FALLBACK_PLATFORM_ORIGIN;

  const { origin, protocol, host } = window.location;
  if (origin && origin !== 'null') return origin;
  if (protocol && host) return `${protocol}//${host}`;
  return DOC_FALLBACK_PLATFORM_ORIGIN;
}

function buildGatewayUrl(platformOrigin: string, gatewayPath: string) {
  return `${platformOrigin.replace(/\/+$/, '')}${gatewayPath}`;
}

function materializeCodingAgentTutorial(
  tutorial: string,
  platformOrigin: string,
  brandName: string
) {
  return tutorial
    .split(DOC_PLATFORM_ORIGIN_TOKEN)
    .join(platformOrigin.replace(/\/+$/, ''))
    .split('{{PRODUCT_NAME}}')
    .join(sanitizeSnippetBrandName(brandName));
}

function codingToolSnippet(doc: CodingToolDoc, platformOrigin: string, brandName: string) {
  const baseUrl = buildGatewayUrl(platformOrigin, DOC_OPENAI_GATEWAY_PATH);
  const anthropicBaseUrl = buildGatewayUrl(platformOrigin, DOC_ANTHROPIC_GATEWAY_PATH);
  const displayBrandName = sanitizeSnippetBrandName(brandName);
  const quotedBrandName = JSON.stringify(displayBrandName);
  const common = `# ${displayBrandName} / ${doc.name}
provider: openai-compatible
baseUrl: ${baseUrl}
apiKeyEnv: ${DOC_API_KEY_ENV_NAME}
model: ${DOC_MODEL_PLACEHOLDER}
modelsUrl: ${baseUrl}/models
chatCompletionsUrl: ${baseUrl}/chat/completions`;

  switch (doc.key) {
    case 'codex':
      return `${common}

# Codex Desktop
settings.provider: Custom OpenAI-compatible
settings.baseUrl: ${baseUrl}
settings.apiKey: ${DOC_API_KEY_PLACEHOLDER}
settings.model: ${DOC_MODEL_PLACEHOLDER}

# Codex CLI 0.142.5 config
model_provider = "tongming-maas"
model = "${DOC_MODEL_PLACEHOLDER}"

[model_providers.tongming-maas]
name = ${quotedBrandName}
base_url = "${baseUrl}"
env_key = "${DOC_API_KEY_ENV_NAME}"
wire_api = "responses"

	# Codex CLI 0.142.5 posts to:
	responses_url = "${baseUrl}/responses"
	# Usage and request traces are attributed to app_kind=coding_agent.`;
    case 'claude-code':
      return `# ${displayBrandName} / ${doc.name}
provider: anthropic-messages-compatible
anthropicBaseUrl: ${anthropicBaseUrl}
apiKeyEnv: ${DOC_API_KEY_ENV_NAME}
model: ${DOC_CLAUDE_MODEL_PLACEHOLDER}
healthProbeUrl: ${anthropicBaseUrl}/
	messagesUrl: ${anthropicBaseUrl}/v1/messages
	countTokensUrl: ${anthropicBaseUrl}/v1/messages/count_tokens
	countTokensBilling: "estimate only; billable usage is recorded by /v1/messages"

# Claude Code 2.1.196
export ${DOC_API_KEY_ENV_NAME}="${DOC_API_KEY_PLACEHOLDER}"
export ANTHROPIC_API_KEY="${DOC_API_KEY_ENV_REF}"
export ANTHROPIC_AUTH_TOKEN="${DOC_API_KEY_ENV_REF}"
export ANTHROPIC_BASE_URL="${anthropicBaseUrl}"
export ANTHROPIC_MODEL="${DOC_CLAUDE_MODEL_PLACEHOLDER}"
export ANTHROPIC_DEFAULT_HAIKU_MODEL="${DOC_CLAUDE_MODEL_PLACEHOLDER}"
export ANTHROPIC_DEFAULT_SONNET_MODEL="${DOC_CLAUDE_MODEL_PLACEHOLDER}"
export ANTHROPIC_DEFAULT_OPUS_MODEL="${DOC_CLAUDE_MODEL_PLACEHOLDER}"

# ~/.claude/settings.json 中的 env 会覆盖终端里的同名变量。
# 临时切换网关时，用 --settings 显式覆盖 Base URL 和默认模型。
claude --settings '{"env":{"ANTHROPIC_BASE_URL":"${anthropicBaseUrl}","ANTHROPIC_MODEL":"${DOC_CLAUDE_MODEL_PLACEHOLDER}","ANTHROPIC_DEFAULT_HAIKU_MODEL":"${DOC_CLAUDE_MODEL_PLACEHOLDER}","ANTHROPIC_DEFAULT_SONNET_MODEL":"${DOC_CLAUDE_MODEL_PLACEHOLDER}","ANTHROPIC_DEFAULT_OPUS_MODEL":"${DOC_CLAUDE_MODEL_PLACEHOLDER}"}}' --model "${DOC_CLAUDE_MODEL_PLACEHOLDER}"`;
    case 'codebuddy':
      return `${common}

# ~/.codebuddy/models.json
{
  "models": [
    {
      "id": "${DOC_MODEL_PLACEHOLDER}",
      "name": ${JSON.stringify(`${displayBrandName} ${DOC_MODEL_PLACEHOLDER}`)},
      "vendor": ${quotedBrandName},
      "apiKey": "\${${DOC_API_KEY_ENV_NAME}}",
      "url": "${baseUrl}/chat/completions",
      "maxInputTokens": 128000,
      "maxOutputTokens": 8192,
      "supportsToolCall": true
    }
  ],
  "availableModels": ["${DOC_MODEL_PLACEHOLDER}"]
}

export ${DOC_API_KEY_ENV_NAME}="${DOC_API_KEY_PLACEHOLDER}"
codebuddy
/model`;
    case 'cursor':
      return `${common}

# Cursor Settings -> Models
Add Model: ${DOC_MODEL_PLACEHOLDER}
OpenAI API Key: ${DOC_API_KEY_PLACEHOLDER}
Override OpenAI Base URL: ${baseUrl}
Verify: enabled

# Use the added model in Chat / Composer / Agent before running a coding task.`;
    case 'opencode':
      return `${common}

# OpenCode provider profile
providers.tlaic.type: openai-compatible
providers.tlaic.baseURL: ${baseUrl}
providers.tlaic.apiKeyEnv: ${DOC_API_KEY_ENV_NAME}
providers.tlaic.models.default: ${DOC_MODEL_PLACEHOLDER}
stream: true`;
    case 'qoder':
      return `${common}

# Qoder + Roo Code
Extension: Roo Code
API Provider: OpenAI Compatible
Base URL: ${baseUrl}
API Key: ${DOC_API_KEY_PLACEHOLDER}
Model id: ${DOC_MODEL_PLACEHOLDER}
Auto-approve commands: off

# Start with a read-only task, then enable edits only after reviewing the plan.`;
    case 'openclaw':
      return `${common}

# OpenClaw model provider
models.provider: tlaic
models.providers.tlaic.type: openai-compatible
models.providers.tlaic.baseUrl: ${baseUrl}
models.providers.tlaic.apiKeyEnv: ${DOC_API_KEY_ENV_NAME}
models.defaultModel: ${DOC_MODEL_PLACEHOLDER}`;
    case 'trae':
      return `${common}

# TRAE custom provider
providerName: ${quotedBrandName}
providerType: OpenAI Compatible
baseUrl: ${baseUrl}
apiKey: ${DOC_API_KEY_PLACEHOLDER}
chatModel: ${DOC_MODEL_PLACEHOLDER}
agentModel: ${DOC_MODEL_PLACEHOLDER}`;
    case 'cline':
      return `${common}

# Cline VS Code extension
API Provider: OpenAI Compatible
Base URL: ${baseUrl}
API Key: ${DOC_API_KEY_PLACEHOLDER}
Model id: ${DOC_MODEL_PLACEHOLDER}
Supports streaming: true`;
    case 'other':
      return `${common}

# Generic OpenAI-compatible client
Authorization: Bearer <your-coding-agent-api-key>
GET ${baseUrl}/models
POST ${baseUrl}/chat/completions
body.model: ${DOC_MODEL_PLACEHOLDER}
body.messages[0].role: user`;
    default:
      return common;
  }
}

function sanitizeSnippetBrandName(brandName: string) {
  return brandName.trim().replace(/[\r\n\t]+/g, ' ');
}

async function copyText(text: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to textarea copy.
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  return ok;
}
