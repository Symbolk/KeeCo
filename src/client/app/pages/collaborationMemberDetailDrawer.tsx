import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { IconButton } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { CollaborationDetailPanel as Drawer } from './CollaborationDetailPanel';
import { Dropdown, Empty, NameAvatar, Tabs } from '@keeco/components/basic';
import type { MatterView, UserDTO } from '@keeco/shared/api';
import { CatalogItem } from '@keeco/components/advanced';
import {
  Bot,
  Brain,
  CalendarDays,
  Clock3,
  FileText,
  ListTodo,
  MoreHorizontal,
  ScanSearch,
  Sparkles,
  Trash2
} from 'lucide-react';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import {
  describeCollaborationMemberLastActive,
  mattersLedByCollaborationMember,
  type CollaborationMemberDisplay
} from './collaborationMemberModel';
import './collaborationCatalogList.css';

const MATTER_STATE_LABELS: Record<MatterView['state'], string> = {
  draft: '草稿',
  active: '进行中',
  blocked: '受阻',
  completed: '已完成',
  cancelled: '已取消'
};

const REFERENCE_KIND_LABELS: Record<CollaborationReferenceItem['kind'], string> = {
  upload: '上传资料',
  citation: '引用',
  generated: '生成成果',
  agent: '智能体产物',
  skill: '技能产物',
  workflow: '工作流产物'
};

const CAPABILITY_ICONS = [Sparkles, Brain, FileText, ScanSearch, ListTodo, CalendarDays] as const;

/**
 * 抽屉标题使用固定 id 关联可访问名：测试环境下 antd 的 useId 全部退化为
 * "test-id"，自动生成的 aria-labelledby 会解析到页面上先出现的同名 id。
 */
const DRAWER_TITLE_ID = 'collaboration-member-drawer-title';
const DRAWER_TITLE = <span id={DRAWER_TITLE_ID}>{interfaceCopy('成员详情')}</span>;

export function CollaborationMemberDetailDrawer({
  member,
  open,
  usersById,
  matters,
  references,
  onPreviewReference,
  canRemove,
  removing,
  onRemove,
  onClose
}: {
  collaborationId?: string;
  member?: CollaborationMemberDisplay;
  open: boolean;
  usersById: ReadonlyMap<string, UserDTO>;
  matters: MatterView[];
  references: CollaborationReferenceItem[];
  onPreviewReference?: (item: CollaborationReferenceItem) => void;
  canRemove: boolean;
  removing: boolean;
  onRemove: () => void;
  onClose: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!member) {
    return (
      <Drawer
        className="collaboration-member-drawer"
        title={DRAWER_TITLE}
        aria-label={interfaceCopy('成员详情')}
        aria-labelledby={DRAWER_TITLE_ID}
        overlaySize="standard"
        open={open}
        onClose={onClose}
        destroyOnHidden
      />
    );
  }

  const ledMatters = mattersLedByCollaborationMember(matters, member);
  const creator =
    member.agent?.ownerUserId !== undefined ? usersById.get(member.agent.ownerUserId) : undefined;
  const capabilities = [
    ...new Set([...(member.agent?.tags ?? []), ...(member.agent?.plugins ?? [])])
  ]
    .filter(Boolean)
    .slice(0, 9);
  const lastActive = describeCollaborationMemberLastActive(member);

  return (
    <Drawer
      className="collaboration-member-drawer"
      overlaySize="standard"
      open={open}
      onClose={onClose}
      destroyOnHidden
      title={DRAWER_TITLE}
      aria-label={interfaceCopy('成员详情')}
      aria-labelledby={DRAWER_TITLE_ID}
      extra={
        <Dropdown
          trigger={['click']}
          menu={{
            items: canRemove
              ? [
                  {
                    key: 'remove',
                    icon: <Trash2 size={14} aria-hidden />,
                    label: removing ? interfaceCopy('移除中…') : interfaceCopy('移除成员'),
                    danger: true,
                    disabled: removing
                  }
                ]
              : [{ key: 'empty', label: interfaceCopy('暂无可执行的操作'), disabled: true }],
            onClick: ({ key }) => {
              if (key === 'remove') onRemove();
            }
          }}
        >
          <IconButton
            htmlType="button"
            label={interfaceCopy('更多操作')}
            size="small"
            icon={<MoreHorizontal size={16} aria-hidden />}
          />
        </Dropdown>
      }
    >
      <div className="collaboration-member-drawer-body">
        <header className="collaboration-member-drawer-head">
          <MemberDetailAvatar member={member} />
          <div className="collaboration-member-drawer-identity">
            <h3>
              {member.name}
              {member.type === 'agent' ? <em className="is-ai">AI</em> : null}
            </h3>
            <p className="collaboration-member-drawer-presence">
              <span className={`collaboration-member-presence is-${member.presence}`} aria-hidden />
              {member.presenceLabel}
            </p>
          </div>
        </header>
        {member.bio && member.type === 'agent' ? (
          <p className="collaboration-member-drawer-quote">“{member.bio}”</p>
        ) : null}

        <Tabs
          className="collaboration-member-drawer-tabs app-page-tabs"
          defaultActiveKey="overview"
          items={[
            {
              key: 'overview',
              label: interfaceCopy('概览'),
              children: (
                <div className="collaboration-member-drawer-sections">
                  <section
                    className="collaboration-member-drawer-card"
                    aria-label={interfaceCopy('基本信息')}
                  >
                    <h4>{interfaceCopy('基本信息')}</h4>
                    <dl>
                      <div>
                        <dt>{interfaceCopy('类型')}</dt>
                        <dd>{typeLabel(member.type)}</dd>
                      </div>
                      <div>
                        <dt>{interfaceCopy('角色')}</dt>
                        <dd>
                          <span className={`collaboration-member-role is-${member.roleView}`}>
                            {member.roleLabel}
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt>{interfaceCopy('加入时间')}</dt>
                        <dd>{member.joinedAtLabel || '—'}</dd>
                      </div>
                      {member.type === 'agent' ? (
                        <div>
                          <dt>{interfaceCopy('创建者')}</dt>
                          <dd>
                            {creator ? (
                              <span className="collaboration-member-drawer-owner">
                                <NameAvatar fullText={creator.displayName} size={20} />
                                {creator.displayName}
                              </span>
                            ) : (
                              '—'
                            )}
                          </dd>
                        </div>
                      ) : null}
                      {member.expertise.length > 0 ? (
                        <div>
                          <dt>{interfaceCopy('擅长领域')}</dt>
                          <dd className="collaboration-member-drawer-tags">
                            {member.expertise.map((tag) => (
                              <span key={tag} className="collaboration-member-tag">
                                {tag}
                              </span>
                            ))}
                          </dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>{interfaceCopy('简介')}</dt>
                        <dd>{member.bio || '—'}</dd>
                      </div>
                    </dl>
                  </section>
                  <section
                    className="collaboration-member-drawer-card"
                    aria-label={interfaceCopy('当前状态')}
                  >
                    <h4>{interfaceCopy('当前状态')}</h4>
                    <p className="collaboration-member-drawer-status-line">
                      <span
                        className={`collaboration-member-presence is-${member.presence}`}
                        aria-hidden
                      />
                      {member.presenceLabel}
                    </p>
                    <dl>
                      {lastActive ? (
                        <div>
                          <dt>
                            <Clock3 size={13} aria-hidden />
                            {interfaceCopy(' 最近活跃')}
                          </dt>
                          <dd>{lastActive.replace('最近活跃 ', '')}</dd>
                        </div>
                      ) : (
                        <div>
                          <dt>
                            <Clock3 size={13} aria-hidden />
                            {interfaceCopy(' 最近活跃')}
                          </dt>
                          <dd>—</dd>
                        </div>
                      )}
                      <div>
                        <dt>
                          <CalendarDays size={13} aria-hidden />
                          {interfaceCopy(' 添加说明')}
                        </dt>
                        <dd>{member.member.reason || '—'}</dd>
                      </div>
                    </dl>
                  </section>
                  {capabilities.length > 0 ? (
                    <section
                      className="collaboration-member-drawer-card"
                      aria-label={interfaceCopy('核心能力')}
                    >
                      <h4>{interfaceCopy('核心能力')}</h4>
                      <div className="collaboration-member-capability-grid">
                        {capabilities.slice(0, 4).map((capability, index) => {
                          const Icon = CAPABILITY_ICONS[index % CAPABILITY_ICONS.length];
                          return (
                            <div className="collaboration-member-capability" key={capability}>
                              <span
                                className={`collaboration-member-capability-icon is-${index % 3}`}
                              >
                                <Icon size={15} aria-hidden />
                              </span>
                              {capability}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}
                </div>
              )
            },
            {
              key: 'capabilities',
              label: interfaceCopy('能力'),
              children:
                capabilities.length > 0 ? (
                  <div className="collaboration-member-capability-grid">
                    {capabilities.map((capability, index) => {
                      const Icon = CAPABILITY_ICONS[index % CAPABILITY_ICONS.length];
                      return (
                        <div className="collaboration-member-capability" key={capability}>
                          <span className={`collaboration-member-capability-icon is-${index % 3}`}>
                            <Icon size={15} aria-hidden />
                          </span>
                          {capability}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <Empty
                    description={member.type === 'agent' ? '暂无能力配置' : '人类成员暂无能力配置'}
                  />
                )
            },
            {
              key: 'matters',
              label: interfaceCopy('参与的事项'),
              children:
                ledMatters.length > 0 ? (
                  <CatalogLayout
                    layout="list"
                    surface="outlined"
                    iconTone="transparent"
                    density="compact"
                  >
                    <div className="collaboration-catalog-list" data-layout="list">
                      {ledMatters.map((matter) => (
                        <CatalogItem
                          key={matter.matterId}
                          item={{
                            title: matter.title,
                            description: matter.description || '暂无事项说明',
                            icon: <ListTodo size={20} aria-hidden />,
                            source: member.name,
                            status: MATTER_STATE_LABELS[matter.state],
                            tags: ['事项']
                          }}
                        />
                      ))}
                    </div>
                  </CatalogLayout>
                ) : (
                  <Empty description={interfaceCopy('暂无由该成员负责的事项')} />
                )
            },
            {
              key: 'artifacts',
              label: interfaceCopy('成果'),
              children:
                references.length > 0 ? (
                  <>
                    <p className="collaboration-member-drawer-note">
                      {interfaceCopy('该成员在当前会话中产出的近期成果。')}
                    </p>
                    <CatalogLayout
                      layout="list"
                      surface="outlined"
                      iconTone="transparent"
                      density="compact"
                    >
                      <div className="collaboration-catalog-list" data-layout="list">
                        {references.slice(0, 12).map((item) => (
                          <CatalogItem
                            key={item.id}
                            item={{
                              title: item.title,
                              description: item.summary || '暂无成果摘要',
                              icon: <FileText size={20} aria-hidden />,
                              source: REFERENCE_KIND_LABELS[item.kind],
                              tags: ['成果']
                            }}
                            ariaLabel={`查看成果 ${item.title}`}
                            onOpen={onPreviewReference ? () => onPreviewReference(item) : undefined}
                            actions={
                              onPreviewReference ? (
                                <ControlButton
                                  htmlType="button"
                                  className="collaboration-member-item-open"
                                  onClick={() => onPreviewReference(item)}
                                >
                                  {interfaceCopy('查看')}
                                </ControlButton>
                              ) : undefined
                            }
                          />
                        ))}
                      </div>
                    </CatalogLayout>
                  </>
                ) : (
                  <Empty description={interfaceCopy('当前会话暂无相关成果')} />
                )
            }
          ]}
        />
      </div>
    </Drawer>
  );
}

function typeLabel(type: CollaborationMemberDisplay['type']): string {
  return { human: '人类成员', agent: '智能体', service: '服务账号' }[type];
}

function MemberDetailAvatar({ member }: { member: CollaborationMemberDisplay }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (member.type === 'agent') {
    return (
      <span className="collaboration-member-avatar is-agent is-primary is-large" aria-hidden>
        {member.agent?.avatarUrl ? <img src={member.agent.avatarUrl} alt="" /> : <Bot size={26} />}
      </span>
    );
  }
  return (
    <span className="collaboration-member-avatar is-human is-large" aria-hidden>
      <NameAvatar fullText={member.name} fallbackText={member.name.slice(0, 1) || '员'} size={64} />
    </span>
  );
}
