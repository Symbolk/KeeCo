import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button } from '@keeco/components/basic';
import {
  BookOpenText,
  Database,
  PlugZap,
  ShieldCheck,
  Sparkles,
  Workflow,
  type LucideIcon
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import memoryHeroVisual from '../assets/memory-hero-visual.png';
import pluginsHeroVisual from '../assets/plugins-hero-visual.png';
import skillsHeroVisual from '../assets/skills-hero-visual.png';
import ModuleFeedbackRail, { type ModuleFeedbackCard } from './ModuleFeedbackRail';

export type CoreModuleKind = 'plugins' | 'skills' | 'memory';

interface ModuleHeroFeature {
  title: string;
  description: string;
  icon: LucideIcon;
}

interface ModuleConfig {
  title: string;
  kicker: string;
  description: string;
  visual: string;
  heroFeatures: ModuleHeroFeature[];
  feedbackCard: ModuleFeedbackCard;
  primaryAction: { label: string; to: string };
  secondaryAction: { label: string; to: string };
  catalogTitle: string;
  catalogEmptyTitle: string;
  catalogEmptyDescription: string;
  accentIcon: LucideIcon;
}

export const moduleConfigs: Record<CoreModuleKind, ModuleConfig> = {
  plugins: {
    get title() {
      return interfaceCopy('插件中心');
    },
    kicker: '工具连接层',
    description: '把外部工具、内部系统和智能体工作流接到同一个调用入口，沉淀可复用的企业插件。',
    visual: pluginsHeroVisual,
    heroFeatures: [
      {
        get title() {
          return interfaceCopy('统一接入常用工具');
        },
        description: '将企业内外工具接入同一入口，减少在多个系统之间反复切换。',
        icon: PlugZap
      },
      {
        get title() {
          return interfaceCopy('按权限安全开放');
        },
        description: '接入后可结合账号与权限范围按需开放，避免插件误用或越权调用。',
        icon: ShieldCheck
      },
      {
        get title() {
          return interfaceCopy('支持工作流复用');
        },
        description: '插件可供智能体和工作流调用，复用到不同任务中。',
        icon: Workflow
      }
    ],
    feedbackCard: {
      get title() {
        return interfaceCopy('需要新的插件?');
      },
      description: '反馈工具接入、权限授权或插件场景。',
      action: '提交需求',
      modalTitle: '提交插件需求',
      source: 'app-plugins',
      initialCategory: 'new-plugin',
      categoryLabel: '插件诉求',
      titlePlaceholder: '例如：接入 Jira 工单查询插件',
      descriptionLabel: '插件场景',
      descriptionPlaceholder: '说明插件要连接的系统、触发方式、权限要求和期望输出',
      detailLabel: '系统 / 权限补充',
      detailPlaceholder: '可选，例如：需要 OAuth 授权、仅研发专区可用',
      categories: [
        {
          get label() {
            return interfaceCopy('新插件接入');
          },
          value: 'new-plugin'
        },
        {
          get label() {
            return interfaceCopy('权限与授权');
          },
          value: 'permission'
        },
        {
          get label() {
            return interfaceCopy('工具调用链路');
          },
          value: 'tool-flow'
        },
        {
          get label() {
            return interfaceCopy('稳定性反馈');
          },
          value: 'stability'
        },
        {
          get label() {
            return interfaceCopy('其他');
          },
          value: 'other'
        }
      ]
    },
    primaryAction: {
      get label() {
        return interfaceCopy('浏览智能体');
      },
      to: '/market/agents'
    },
    secondaryAction: {
      get label() {
        return interfaceCopy('Coding Agent 接入');
      },
      to: '/maas/coding-agent'
    },
    catalogTitle: '插件目录',
    catalogEmptyTitle: '插件目录正在建设中',
    catalogEmptyDescription: '上线后可在此浏览和安装插件。',
    accentIcon: PlugZap
  },
  skills: {
    get title() {
      return interfaceCopy('Skills 中心');
    },
    kicker: '流程编排层',
    description: '将高频任务沉淀为可复用技能，把提示词、工具、流程和交付动作编排成稳定工作流。',
    visual: skillsHeroVisual,
    heroFeatures: [
      {
        get title() {
          return interfaceCopy('沉淀高频任务模板');
        },
        description: '把重复执行的工作方法整理成可复用模板，降低上手门槛。',
        icon: Sparkles
      },
      {
        get title() {
          return interfaceCopy('串联执行步骤');
        },
        description: '围绕输入、工具调用与交付动作整理流程，减少重复沟通与手工操作。',
        icon: Workflow
      },
      {
        get title() {
          return interfaceCopy('方便团队共享复用');
        },
        description: '沉淀后的 Skills 可按场景共享，让成熟经验被更多同事直接使用。',
        icon: BookOpenText
      }
    ],
    feedbackCard: {
      get title() {
        return interfaceCopy('需要新的技能?');
      },
      description: '反馈技能编排、复用模板或自动化诉求。',
      action: '提交需求',
      modalTitle: '提交技能需求',
      source: 'app-skills',
      initialCategory: 'new-skill',
      categoryLabel: '技能诉求',
      titlePlaceholder: '例如：生成周报并同步到飞书的技能',
      descriptionLabel: '技能场景',
      descriptionPlaceholder: '说明技能要完成的任务、输入来源、执行步骤和交付结果',
      detailLabel: '触发方式 / 复用范围',
      detailPlaceholder: '可选，例如：每周五自动触发，部门内共享',
      categories: [
        {
          get label() {
            return interfaceCopy('新技能需求');
          },
          value: 'new-skill'
        },
        {
          get label() {
            return interfaceCopy('技能编排');
          },
          value: 'orchestration'
        },
        {
          get label() {
            return interfaceCopy('模板复用');
          },
          value: 'template'
        },
        {
          get label() {
            return interfaceCopy('执行稳定性');
          },
          value: 'reliability'
        },
        {
          get label() {
            return interfaceCopy('其他');
          },
          value: 'other'
        }
      ]
    },
    primaryAction: {
      get label() {
        return interfaceCopy('浏览智能体');
      },
      to: '/market/agents'
    },
    secondaryAction: {
      get label() {
        return interfaceCopy('Coding Agent 接入');
      },
      to: '/maas/coding-agent'
    },
    catalogTitle: 'Skills 目录',
    catalogEmptyTitle: 'Skills 目录正在建设中',
    catalogEmptyDescription: '上线后可在此浏览可复用技能。',
    accentIcon: Sparkles
  },
  memory: {
    get title() {
      return interfaceCopy('记忆（KeeCoMem）');
    },
    kicker: '长期上下文层',
    description: '保存个人与团队的知识、偏好和项目经验，供后续任务按需检索。',
    visual: memoryHeroVisual,
    heroFeatures: [
      {
        get title() {
          return interfaceCopy('沉淀个人与团队记忆');
        },
        description: '将项目资料、经验偏好和长期上下文有序整理，减少重复说明。',
        icon: Database
      },
      {
        get title() {
          return interfaceCopy('任务中按需检索');
        },
        description: '让需要反复引用的背景信息可持续回到工作流里，提升连续性。',
        icon: Workflow
      },
      {
        get title() {
          return interfaceCopy('兼顾权限与治理');
        },
        description: '围绕可见范围与数据来源管理记忆内容，让沉淀更安全、可控。',
        icon: ShieldCheck
      }
    ],
    feedbackCard: {
      get title() {
        return interfaceCopy('需要记忆支持?');
      },
      description: '反馈个人、团队或知识记忆场景诉求。',
      action: '提交需求',
      modalTitle: '提交记忆需求',
      source: 'app-memory',
      initialCategory: 'memory-space',
      categoryLabel: '记忆诉求',
      titlePlaceholder: '例如：为项目资料建立团队记忆空间',
      descriptionLabel: '记忆场景',
      descriptionPlaceholder: '说明需要沉淀的内容、召回方式、可见范围和治理要求',
      detailLabel: '数据来源 / 权限范围',
      detailPlaceholder: '可选，例如：来自飞书文档，仅项目成员可见',
      categories: [
        {
          get label() {
            return interfaceCopy('记忆空间');
          },
          value: 'memory-space'
        },
        {
          get label() {
            return interfaceCopy('知识召回');
          },
          value: 'retrieval'
        },
        {
          get label() {
            return interfaceCopy('权限治理');
          },
          value: 'governance'
        },
        {
          get label() {
            return interfaceCopy('数据接入');
          },
          value: 'data-ingestion'
        },
        {
          get label() {
            return interfaceCopy('其他');
          },
          value: 'other'
        }
      ]
    },
    primaryAction: {
      get label() {
        return interfaceCopy('浏览智能体');
      },
      to: '/market/agents'
    },
    secondaryAction: {
      get label() {
        return interfaceCopy('Coding Agent 接入');
      },
      to: '/maas/coding-agent'
    },
    catalogTitle: '记忆空间',
    catalogEmptyTitle: '记忆空间功能正在建设中',
    catalogEmptyDescription: '上线后可在此沉淀和调用长期记忆。',
    accentIcon: Database
  }
};

function resolveKind(pathname: string): CoreModuleKind {
  if (pathname.startsWith('/skills')) return 'skills';
  if (pathname.startsWith('/memory')) return 'memory';
  return 'plugins';
}

export default function CoreModulePage({
  kind,
  embedded = false
}: {
  kind?: CoreModuleKind;
  embedded?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const location = useLocation();
  const navigate = useNavigate();
  const resolvedKind = kind ?? resolveKind(location.pathname);
  const config = moduleConfigs[resolvedKind];
  const AccentIcon = config.accentIcon;

  function openDestination(to: string) {
    navigate(to);
  }

  return (
    <div
      className={`core-module-page core-module-page-${resolvedKind}${embedded ? ' is-embedded' : ''}`}
    >
      {embedded ? null : (
        <aside className="core-module-left-rail">
          <ModuleFeedbackRail card={config.feedbackCard} />
        </aside>
      )}

      <main className={`core-module-main core-module-main-${resolvedKind}`}>
        {embedded ? null : (
          <section className="core-module-hero panel">
            <div className="core-module-hero-copy">
              <span className="core-module-kicker">
                <AccentIcon size={16} />
                {config.kicker}
              </span>
              <h1>{config.title}</h1>
              <p>{config.description}</p>
              <div className="core-module-actions">
                <Button type="primary" onClick={() => openDestination(config.primaryAction.to)}>
                  {config.primaryAction.label}
                </Button>
                <Button onClick={() => openDestination(config.secondaryAction.to)}>
                  {config.secondaryAction.label}
                </Button>
              </div>
            </div>
            <div className="core-module-hero-board">
              <div className="core-module-hero-visual" aria-hidden="true">
                <img src={config.visual} alt="" />
              </div>
              <div
                className="core-module-hero-features"
                aria-label={interfaceCopy('{{v0}}功能说明', { v0: config.title })}
              >
                {config.heroFeatures.map((item) => {
                  const Icon = item.icon;
                  return (
                    <article key={item.title} className="core-module-hero-feature">
                      <span>
                        <Icon size={18} />
                      </span>
                      <div>
                        <strong>{item.title}</strong>
                        <small>{item.description}</small>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        <section className="core-module-catalog panel">
          <header>
            <div>
              <strong>{config.catalogTitle}</strong>
              <span>{interfaceCopy('功能上线后可在此浏览相关内容。')}</span>
            </div>
          </header>
          <EmptyState
            icon={config.accentIcon}
            title={config.catalogEmptyTitle}
            description={config.catalogEmptyDescription}
            actionLabel={config.primaryAction.label}
            onAction={() => openDestination(config.primaryAction.to)}
          />
        </section>
      </main>
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <div className="core-module-empty-state">
      <span className="core-module-empty-icon">
        <Icon size={26} />
      </span>
      <strong>{title}</strong>
      <span>{description}</span>
      {actionLabel && onAction && (
        <Button size="small" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
