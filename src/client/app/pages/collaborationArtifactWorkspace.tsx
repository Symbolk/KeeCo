import { App as AntdApp, Avatar, Dropdown, Empty } from 'antd';
import {
  BarChart3,
  ChevronRight,
  Code2,
  Download,
  ExternalLink,
  FileText,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Palette,
  Plus,
  Presentation,
  Share2,
  Star,
  Table2,
  X
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { downloadAgentAttachment, mattersApi } from '@tlaic/shared/api';
import type { CollaborationMatterContextItem } from '@tlaic/shared/api';
import { useOfficePreview } from '@tlaic/shared/agent';
import { copyTextToClipboard, isImageComposerAttachment } from '@tlaic/shared/ui';
import { downloadArtifactContent, isOfficeDocumentArtifact } from './collaborationArtifactModel';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import type { VisibleCollaborator } from './collaborationSideRail';
import {
  artifactQuickActions,
  artifactStatusLabels,
  artifactTypeFilters,
  artifactTypeLabels,
  buildCollaborationArtifacts,
  formatArtifactTime,
  matchesArtifactType,
  partitionArtifactBoard,
  type ArtifactStatus,
  type ArtifactType,
  type CollaborationArtifact
} from './collaborationArtifactView';
import { invokeOffice } from '@tlaic/shared/api/office';
import './collaborationArtifactWorkspace.css';
import './CollaborationWorkspaceSurface.css';

type DetailTab = 'overview' | 'versions' | 'discussion' | 'relations' | 'more';

const detailTabs: Array<{ key: DetailTab; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'versions', label: '版本' },
  { key: 'discussion', label: '讨论' },
  { key: 'relations', label: '关联' },
  { key: 'more', label: '更多' }
];

const TYPE_ICONS = {
  document: FileText,
  design: Palette,
  spreadsheet: Table2,
  code: Code2,
  dataset: BarChart3,
  presentation: Presentation,
  report: FileText,
  other: FileText
} as const;

export function CollaborationArtifactWorkspace({
  items,
  previewUrls = {},
  collaborationId,
  currentUserId,
  matters = [],
  collaborators = [],
  artifactCollection,
  onManage,
  onCreate,
  onPreview,
  onOpenMatter,
  onCompose
}: {
  items: CollaborationReferenceItem[];
  previewUrls?: Record<string, string>;
  collaborationId?: string;
  currentUserId?: string;
  currentMatterId?: string;
  matters?: CollaborationMatterContextItem[];
  collaborators?: VisibleCollaborator[];
  artifactCollection?: CollaborationArtifact[];
  onManage?: (artifact: CollaborationArtifact) => void;
  onCreate?: () => void;
  onPreview: (item: CollaborationReferenceItem) => void;
  onOpenMatter?: (matterId: string) => void;
  onCompose?: () => void;
}) {
  const { message } = AntdApp.useApp();
  const { openOfficePreview } = useOfficePreview();
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState<ArtifactType | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string>();
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [favorites, setFavorites] = useState<string[]>(() =>
    readArtifactIds(favoriteKey(collaborationId))
  );
  const [createHint, setCreateHint] = useState(false);
  const documentIds = [
    ...new Set(
      (artifactCollection ? [] : items)
        .map((item) => item.officeDocumentId)
        .filter((id): id is string => Boolean(id))
    )
  ];
  const documents = useQueries({ queries: documentIds.map(artifactDocumentQuery) });
  const liveItems = items.map((item) => {
    const document = documents[documentIds.indexOf(item.officeDocumentId ?? '')]?.data;
    return document && document.documentId === item.officeDocumentId
      ? { ...item, officeDocumentVersion: document.version, officeDocumentDigest: document.digest }
      : item;
  });

  const matterIds = matters.map((item) => item.matter.matterId);
  const matterDocuments = useQuery({
    queryKey: ['collaboration-artifact-matter-documents', collaborationId, ...matterIds],
    queryFn: async () =>
      Promise.all(
        matters.slice(0, 24).map(async (item) => {
          try {
            const result = await mattersApi.documents(item.matter.matterId);
            return {
              matterId: item.matter.matterId,
              title: item.matter.title,
              state: item.matter.state,
              documents: result.data ?? []
            };
          } catch {
            return {
              matterId: item.matter.matterId,
              title: item.matter.title,
              state: item.matter.state,
              documents: []
            };
          }
        })
      ),
    enabled: Boolean(collaborationId) && matters.length > 0,
    staleTime: 30_000
  });

  const artifacts = useMemo(
    () =>
      artifactCollection?.map((artifact) => ({
        ...artifact,
        favorite: favorites.includes(artifact.id)
      })) ??
      buildCollaborationArtifacts({
        items: liveItems,
        matters: matters.map((item) => item.matter),
        matterDocuments: matterDocuments.data ?? [],
        collaborators,
        currentUserId,
        favorites
      }),
    [
      artifactCollection,
      liveItems,
      matters,
      matterDocuments.data,
      collaborators,
      currentUserId,
      favorites
    ]
  );
  const visible = useMemo(
    () =>
      artifacts
        .filter((item) => matchesArtifactType(item, typeFilter))
        .sort((a, b) =>
          sort === 'name'
            ? a.title.localeCompare(b.title, 'zh-CN')
            : (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
        ),
    [artifacts, typeFilter, sort]
  );
  const board = useMemo(() => partitionArtifactBoard(visible), [visible]);
  const pageCount = Math.max(1, Math.ceil(board.all.length / 20));
  const currentPage = Math.min(page, pageCount);
  const tableItems = board.all.slice((currentPage - 1) * 20, currentPage * 20);
  useEffect(() => {
    setPage(1);
  }, [typeFilter, sort]);
  const selected =
    visible.find((item) => item.id === selectedId) ??
    artifacts.find((item) => item.id === selectedId);

  useEffect(() => {
    if (!selectedId) return;
    if (artifacts.some((item) => item.id === selectedId)) return;
    setSelectedId(undefined);
  }, [artifacts, selectedId]);

  function selectArtifact(artifact: CollaborationArtifact) {
    setSelectedId(artifact.id);
    setDetailTab('overview');
    writeOpenedId(collaborationId, artifact.id);
  }

  function toggleFavorite(artifact: CollaborationArtifact) {
    const next = writeFavorite(collaborationId, artifact.id, !artifact.favorite);
    setFavorites(next);
  }

  async function openArtifact(artifact: CollaborationArtifact) {
    const item = artifact.source;
    if (isOfficeDocumentArtifact(item) && (item.officeDocumentId || item.attachment)) {
      openOfficePreview({
        ...(item.officeDocumentId
          ? { documentId: item.officeDocumentId }
          : { attachmentId: item.attachment!.id }),
        name: item.title
      });
      return;
    }
    onPreview(item);
  }

  async function downloadArtifact(artifact: CollaborationArtifact) {
    const item = artifact.source;
    if (item.officeDocumentId && item.officeDocumentVersion) {
      try {
        const exported = await invokeOffice('export', {
          documentId: item.officeDocumentId
        });
        if (
          !exported.attachmentId ||
          exported.documentId !== item.officeDocumentId ||
          exported.version !== item.officeDocumentVersion ||
          (item.officeDocumentDigest &&
            exported.digest.replace(/^sha256:/, '') !==
              item.officeDocumentDigest.replace(/^sha256:/, ''))
        ) {
          throw new Error('文件版本已变化');
        }
        await downloadAgentAttachment(
          exported.attachmentId,
          exported.name || artifact.fileName || item.title
        );
      } catch {
        message.error('该版本文件下载失败，请重试。');
      }
      return;
    }
    if (item.attachment?.id) {
      try {
        await downloadAgentAttachment(item.attachment.id, item.title);
      } catch {
        message.error('文件下载失败，请重试。');
      }
      return;
    }
    if (
      !downloadArtifactContent({
        name: item.title,
        mediaType: item.mediaType,
        content: item.content,
        href: previewHref(item, previewUrls)
      })
    ) {
      message.warning('这份成果还存不下来。');
    }
  }

  async function shareArtifact(artifact: CollaborationArtifact) {
    const text = artifact.matter
      ? `${artifact.title}（${artifact.versionLabel}）· ${artifact.matter.title}`
      : `${artifact.title}（${artifact.versionLabel}）`;
    if (await copyTextToClipboard(text)) message.success('已复制成果名称');
    else message.warning('复制失败，请手动分享。');
  }

  async function runAction(artifact: CollaborationArtifact, key: string) {
    if (key === 'manage') {
      onManage?.(artifact);
      return;
    }
    if (key === 'open' || key === 'edit') {
      await openArtifact(artifact);
      return;
    }
    if (key === 'download') {
      await downloadArtifact(artifact);
      return;
    }
    if (key === 'share') {
      await shareArtifact(artifact);
      return;
    }
    if (key === 'versions') setDetailTab('versions');
  }

  const emptyBoard = artifacts.length === 0;

  return (
    <section
      className={`agent-home-artifact-explorer agent-home-artifact-workspace${selected ? ' is-open' : ''}${emptyBoard ? ' is-empty' : ''}`}
      data-view-mode="list"
      aria-label="协作成果"
    >
      <div className={`artifact-board${selected ? ' is-open' : ''}`}>
        <div className="artifact-board-list" aria-label="成果主视图">
          <div className="artifact-board-toolbar">
            <div className="artifact-type-filters" role="tablist" aria-label="成果类型">
              {artifactTypeFilters.map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  role="tab"
                  className="artifact-chip"
                  aria-selected={typeFilter === filter.value}
                  onClick={() => setTypeFilter(filter.value)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
            <div className="artifact-board-tools">
              <select
                className="artifact-sort-label"
                aria-label="成果排序"
                value={sort}
                onChange={(event) => setSort(event.target.value as 'recent' | 'name')}
              >
                <option value="recent">最近更新</option>
                <option value="name">按名称</option>
              </select>

              <button
                type="button"
                className="artifact-create"
                aria-expanded={createHint}
                onClick={() => (onCreate ? onCreate() : setCreateHint((value) => !value))}
              >
                <Plus size={14} aria-hidden />
                新建成果
              </button>
            </div>
          </div>
          {createHint ? (
            <div className="artifact-create-hint" role="note">
              成果更适合从工作中自然产生。在聊天里说「整理成报告」或「做成方案」，就会出现在这里。
              {onCompose ? (
                <button type="button" onClick={onCompose}>
                  回到聊天
                </button>
              ) : null}
            </div>
          ) : null}

          <section className="artifact-section" aria-label="全部成果">
            <header>
              <div>
                <strong>全部成果</strong>
              </div>
            </header>
            <div className="artifact-table-wrap">
              <table className="artifact-table">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>类型</th>
                    <th>关联事项</th>
                    <th>更新人</th>
                    <th>更新时间</th>
                    <th aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {board.all.length ? (
                    tableItems.map((artifact) => (
                      <tr
                        key={artifact.id}
                        data-open={selected?.id === artifact.id}
                        tabIndex={0}
                        aria-label={`查看成果 ${artifact.title}`}
                        onKeyDown={(event) => {
                          if (
                            event.target === event.currentTarget &&
                            (event.key === 'Enter' || event.key === ' ')
                          ) {
                            event.preventDefault();
                            selectArtifact(artifact);
                          }
                        }}
                        onClick={() => selectArtifact(artifact)}
                      >
                        <td>
                          <span className="artifact-table-name" title={artifact.title}>
                            <ArtifactTypeMark
                              artifact={artifact}
                              previewUrls={previewUrls}
                              compact
                            />
                            {artifact.title}
                          </span>
                        </td>
                        <td>{artifactTypeLabels[artifact.type]}</td>
                        <td>{artifact.matter?.title || '—'}</td>
                        <td>
                          <span className="artifact-table-user">
                            {artifact.updatedBy ? (
                              <Avatar size={18}>{memberInitial(artifact.updatedBy.name)}</Avatar>
                            ) : null}
                            {artifact.updatedBy?.name || '—'}
                          </span>
                        </td>
                        <td>{formatArtifactTime(artifact.updatedAt) || '—'}</td>
                        <td>
                          <div className="artifact-table-actions">
                            <button
                              type="button"
                              className={`artifact-star${artifact.favorite ? ' is-on' : ''}`}
                              aria-label={artifact.favorite ? '取消收藏' : '收藏'}
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleFavorite(artifact);
                              }}
                            >
                              <Star size={14} aria-hidden />
                            </button>
                            <ArtifactMoreMenu
                              canManage={Boolean(onManage)}
                              artifact={artifact}
                              onAction={(key) => void runAction(artifact, key)}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr className="is-empty">
                      <td colSpan={6}>
                        <div className="artifact-table-empty">
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description={
                              <span>
                                <strong>
                                  {emptyBoard
                                    ? '还没有形成可持续维护的成果'
                                    : '没有符合筛选条件的成果'}
                                </strong>
                                <small>
                                  {emptyBoard
                                    ? '在聊天里让助手整理成报告、方案或文档后，会出现在这里。上传的原始文件仍在资料里。'
                                    : '切换成果类型，查看其他成果。'}
                                </small>
                              </span>
                            }
                          />
                          {!emptyBoard ? (
                            <button
                              type="button"
                              className="artifact-empty-compose"
                              onClick={() => setTypeFilter('all')}
                            >
                              查看全部成果
                            </button>
                          ) : onCompose ? (
                            <button
                              type="button"
                              className="artifact-empty-compose"
                              onClick={onCompose}
                            >
                              回到聊天
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {pageCount > 1 ? (
              <nav className="artifact-pagination" aria-label="成果列表分页">
                <span>共 {board.all.length} 份成果</span>
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  上一页
                </button>
                <span>
                  {currentPage} / {pageCount}
                </span>
                <button
                  type="button"
                  disabled={currentPage === pageCount}
                  onClick={() => setPage(currentPage + 1)}
                >
                  下一页
                </button>
              </nav>
            ) : null}
          </section>
        </div>

        {selected ? (
          <aside className="artifact-board-detail" role="region" aria-label="成果详情">
            <header className="artifact-detail-head">
              <div>
                <div className="artifact-detail-title">
                  <h2>{selected.title}</h2>
                  <button
                    type="button"
                    className={`artifact-star${selected.favorite ? ' is-on' : ''}`}
                    aria-label={selected.favorite ? '取消收藏' : '收藏'}
                    onClick={() => toggleFavorite(selected)}
                  >
                    <Star size={16} aria-hidden />
                  </button>
                </div>
                <p>
                  <span>{artifactTypeLabels[selected.type]}</span>
                  <span>{artifactStatusLabels[selected.status]}</span>
                  <span>{selected.versionLabel}</span>
                </p>
              </div>
              <button
                type="button"
                className="artifact-icon-btn"
                aria-label="关闭成果详情"
                onClick={() => setSelectedId(undefined)}
              >
                <X size={16} aria-hidden />
              </button>
            </header>

            <div className="artifact-detail-preview">
              <ArtifactPreview artifact={selected} previewUrls={previewUrls} large />
            </div>

            <nav className="artifact-detail-tabs" aria-label="成果详情分区">
              {detailTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  className={detailTab === tab.key ? 'is-active' : undefined}
                  aria-current={detailTab === tab.key ? 'page' : undefined}
                  onClick={() => setDetailTab(tab.key)}
                >
                  {tab.label}
                  {tab.key === 'versions' && selected.versions.length > 1 ? (
                    <small aria-hidden>{selected.versions.length}</small>
                  ) : null}
                  {tab.key === 'relations' && selected.matter ? <small aria-hidden>1</small> : null}
                </button>
              ))}
            </nav>

            <div className="artifact-detail-body">
              {detailTab === 'overview' ? (
                <ArtifactOverview
                  artifact={selected}
                  onOpenMatter={onOpenMatter}
                  onAction={(key) => void runAction(selected, key)}
                />
              ) : null}
              {detailTab === 'versions' ? <ArtifactVersions artifact={selected} /> : null}
              {detailTab === 'discussion' ? (
                <div className="artifact-discussion">
                  <p>讨论仍属于当前协作，不会变成一份独立聊天。</p>
                  {onCompose ? (
                    <button type="button" onClick={onCompose}>
                      <MessageSquare size={14} aria-hidden />
                      在聊天中继续讨论
                    </button>
                  ) : null}
                </div>
              ) : null}
              {detailTab === 'relations' ? (
                <ArtifactRelations
                  artifact={selected}
                  artifacts={artifacts}
                  onOpenMatter={onOpenMatter}
                  onOpenArtifact={selectArtifact}
                />
              ) : null}
              {detailTab === 'more' ? (
                <dl className="artifact-info">
                  <div>
                    <dt>存储位置</dt>
                    <dd>{selected.location}</dd>
                  </div>
                  <div>
                    <dt>文件名</dt>
                    <dd>{selected.fileName}</dd>
                  </div>
                  <div>
                    <dt>成果身份</dt>
                    <dd>{selected.id}</dd>
                  </div>
                </dl>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>
    </section>
  );
}

function ArtifactOverview({
  artifact,
  onOpenMatter,
  onAction
}: {
  artifact: CollaborationArtifact;
  onOpenMatter?: (matterId: string) => void;
  onAction: (key: string) => void;
}) {
  return (
    <>
      <section className="artifact-detail-block">
        <h3>基本信息</h3>
        <dl className="artifact-info">
          <div>
            <dt>名称</dt>
            <dd>{artifact.title}</dd>
          </div>
          <div>
            <dt>类型</dt>
            <dd>{artifactTypeLabels[artifact.type]}</dd>
          </div>
          <div>
            <dt>创建时间</dt>
            <dd>{formatArtifactTime(artifact.createdAt) || '—'}</dd>
          </div>
          <div>
            <dt>更新时间</dt>
            <dd>{formatArtifactTime(artifact.updatedAt) || '—'}</dd>
          </div>
          <div>
            <dt>创建人</dt>
            <dd>{artifact.createdBy?.name || '—'}</dd>
          </div>
          <div>
            <dt>当前负责人</dt>
            <dd>{artifact.owner?.name || '—'}</dd>
          </div>
          <div>
            <dt>关联事项</dt>
            <dd>
              {artifact.matter ? (
                <button
                  type="button"
                  className="artifact-link"
                  onClick={() => onOpenMatter?.(artifact.matter!.matterId)}
                >
                  {artifact.matter.title}
                </button>
              ) : (
                '尚未关联事项'
              )}
            </dd>
          </div>
          <div>
            <dt>存储位置</dt>
            <dd>{artifact.location}</dd>
          </div>
        </dl>
      </section>

      <section className="artifact-detail-block">
        <h3>简介</h3>
        <p>{artifact.summary}</p>
      </section>

      <section className="artifact-detail-block">
        <header>
          <h3>相关事项</h3>
        </header>
        {artifact.matter ? (
          <button
            type="button"
            className="artifact-related-row"
            onClick={() => onOpenMatter?.(artifact.matter!.matterId)}
          >
            <span>
              <strong>{artifact.matter.title}</strong>
              <small>{matterStateLabel(artifact.matter.state)}</small>
            </span>
            <ChevronRight size={14} aria-hidden />
          </button>
        ) : (
          <p className="artifact-muted">暂无关联事项</p>
        )}
      </section>

      <section className="artifact-detail-block">
        <header>
          <h3>相关成员</h3>
        </header>
        {artifact.members.length ? (
          <ul className="artifact-member-list">
            {artifact.members.map((member) => (
              <li key={member.id}>
                <Avatar size={24}>{memberInitial(member.name)}</Avatar>
                <span>
                  <strong>{member.name}</strong>
                  <small>{member.type === 'agent' ? '智能体' : '成员'}</small>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="artifact-muted">暂无贡献者记录</p>
        )}
      </section>

      <section className="artifact-detail-block">
        <h3>快速操作</h3>
        <div className="artifact-actions">
          {artifactQuickActions(artifact.type).map((action) => (
            <button key={action.key} type="button" onClick={() => onAction(action.key)}>
              {actionIcon(action.key)}
              {action.label}
            </button>
          ))}
        </div>
      </section>

      <section className="artifact-detail-block">
        <h3>最近动态</h3>
        <ol className="artifact-activity">
          {artifact.activities.map((activity) => (
            <li key={activity.id}>
              <span />
              <div>
                <strong>
                  {activity.actor} {activity.text}
                </strong>
                <small>{formatArtifactTime(activity.at)}</small>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

function ArtifactVersions({ artifact }: { artifact: CollaborationArtifact }) {
  return (
    <ol className="artifact-version-list">
      {artifact.versions.map((version) => (
        <li key={version.label} data-current={version.current}>
          <strong>
            {version.label}
            {version.current ? <em>当前版本</em> : null}
          </strong>
          <small>
            {formatArtifactTime(version.createdAt) || '时间未记录'}
            {version.createdBy ? ` · ${version.createdBy}` : ''}
          </small>
          {version.changeSummary ? <p>{version.changeSummary}</p> : null}
        </li>
      ))}
      {artifact.version > 1 ? (
        <li className="is-note">
          <p>更早版本保留在文档历史中，打开后可以继续查看，不会拆成另一份成果。</p>
        </li>
      ) : null}
    </ol>
  );
}

function ArtifactRelations({
  artifact,
  artifacts,
  onOpenMatter,
  onOpenArtifact
}: {
  artifact: CollaborationArtifact;
  artifacts: CollaborationArtifact[];
  onOpenMatter?: (matterId: string) => void;
  onOpenArtifact: (artifact: CollaborationArtifact) => void;
}) {
  const related = artifacts.filter((item) => artifact.relatedArtifactIds.includes(item.id));
  return (
    <div className="artifact-relations">
      <section className="artifact-detail-block">
        <h3>事项</h3>
        {artifact.matter ? (
          <button
            type="button"
            className="artifact-related-row"
            onClick={() => onOpenMatter?.(artifact.matter!.matterId)}
          >
            <span>
              <strong>{artifact.matter.title}</strong>
              <small>{matterStateLabel(artifact.matter.state)}</small>
            </span>
            <ChevronRight size={14} aria-hidden />
          </button>
        ) : (
          <p className="artifact-muted">尚未关联事项</p>
        )}
      </section>
      <section className="artifact-detail-block">
        <h3>成果</h3>
        {related.length ? (
          related.map((item) => (
            <button
              key={item.id}
              type="button"
              className="artifact-related-row"
              onClick={() => onOpenArtifact(item)}
            >
              <span>
                <strong>{item.title}</strong>
                <small>{artifactTypeLabels[item.type]}</small>
              </span>
              <ChevronRight size={14} aria-hidden />
            </button>
          ))
        ) : (
          <p className="artifact-muted">还没有其他相关成果</p>
        )}
      </section>
    </div>
  );
}

function ArtifactMoreMenu({
  artifact,
  canManage,
  onAction
}: {
  artifact: CollaborationArtifact;
  canManage?: boolean;
  onAction: (key: string) => void;
}) {
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          ...artifactQuickActions(artifact.type),
          ...(canManage ? [{ key: 'manage', label: '编辑资源信息' }] : [])
        ].map((action) => ({
          key: action.key,
          label: action.label
        })),
        onClick: ({ key, domEvent }) => {
          domEvent.stopPropagation();
          onAction(key);
        }
      }}
    >
      <button
        type="button"
        className="artifact-icon-btn"
        aria-label={`${artifact.title} 的更多操作`}
        onClick={(event) => event.stopPropagation()}
      >
        <MoreHorizontal size={15} aria-hidden />
      </button>
    </Dropdown>
  );
}

function ArtifactTypeMark({
  artifact,
  previewUrls,
  compact
}: {
  artifact: CollaborationArtifact;
  previewUrls: Record<string, string>;
  compact?: boolean;
}) {
  const href = previewHref(artifact.source, previewUrls);
  if (href && isImageComposerAttachment(artifact.fileName, artifact.source.mediaType)) {
    return (
      <img src={href} alt="" className={`artifact-mark-thumb${compact ? ' is-compact' : ''}`} />
    );
  }
  const Icon = TYPE_ICONS[artifact.type];
  return (
    <span
      className={`artifact-type-mark is-${artifact.type}${compact ? ' is-compact' : ''}`}
      aria-hidden
    >
      <Icon size={compact ? 13 : 16} />
    </span>
  );
}

function ArtifactPreview({
  artifact,
  previewUrls,
  large,
  compact
}: {
  artifact: CollaborationArtifact;
  previewUrls: Record<string, string>;
  large?: boolean;
  compact?: boolean;
}) {
  const documentId = artifact.source.officeDocumentId;
  const targetVersion = artifact.source.resourceId
    ? artifact.source.officeDocumentVersion
    : undefined;
  const currentDocument = useQuery({
    ...artifactDocumentQuery(documentId ?? '', targetVersion),
    enabled: Boolean(documentId)
  });
  const preview = useQuery({
    queryKey: ['collaboration-artifact-preview', documentId, currentDocument.data?.version],
    enabled: Boolean(currentDocument.data),
    staleTime: 10 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const document = currentDocument.data!;
      const inspect = document.result?.inspect;
      const slideId = inspect?.slides?.[0]?.slideId;
      if (slideId) {
        // A concurrent edit can advance rendering beyond the inspected version.
        const rendered = await invokeOffice('render', { documentId, slideId }).catch(
          () => undefined
        );
        if (
          rendered?.documentId === document.documentId &&
          rendered?.version === document.version &&
          rendered.result?.svg
        )
          return {
            image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rendered.result.svg)}`
          };
      }
      const text =
        inspect?.blocks
          ?.map((block) => block.text)
          .filter(Boolean)
          .join('\n') ||
        inspect?.text ||
        inspect?.slides?.[0]?.elements
          .map((element) => element.text)
          .filter(Boolean)
          .join('\n');
      return { text };
    }
  });
  const href = previewHref(artifact.source, previewUrls);
  if (preview.data?.image)
    return (
      <img
        src={preview.data.image}
        alt={`${artifact.title} 首页预览`}
        className="artifact-preview-image"
      />
    );
  if (href && isImageComposerAttachment(artifact.fileName, artifact.source.mediaType)) {
    return (
      <img src={href} alt="" className={`artifact-preview-image${large ? ' is-large' : ''}`} />
    );
  }
  const Icon = TYPE_ICONS[artifact.type];
  const excerpt = preview.data?.text || artifact.source.content;
  if (excerpt)
    return (
      <div className={`artifact-preview-document is-${artifact.type}`}>
        {excerpt.slice(0, 1200)}
      </div>
    );
  return (
    <div className={`artifact-preview-fallback is-${artifact.type}${large ? ' is-large' : ''}`}>
      <Icon size={large ? 28 : 20} aria-hidden />
      <small>
        {compact
          ? `${artifactTypeLabels[artifact.type]} · 打开查看`
          : documentId
            ? preview.isFetching
              ? '正在加载预览…'
              : '此版本暂无预览'
            : artifactTypeLabels[artifact.type]}
      </small>
    </div>
  );
}

function artifactDocumentQuery(documentId: string, targetVersion?: number) {
  return {
    queryKey: ['collaboration-artifact-document', documentId, targetVersion],
    queryFn: async () => {
      let document = await invokeOffice('inspect', { documentId });
      if (targetVersion && document.version !== targetVersion) {
        document = await invokeOffice('inspect', { documentId, targetVersion });
      }
      if (document.documentId !== documentId) throw new Error('Document preview mismatch');
      if (targetVersion && document.version !== targetVersion)
        throw new Error('Document version mismatch');
      return document;
    },
    staleTime: 30_000,
    retry: false as const
  };
}

function actionIcon(key: string) {
  if (key === 'download') return <Download size={14} aria-hidden />;
  if (key === 'share') return <Share2 size={14} aria-hidden />;
  if (key === 'versions') return <Link2 size={14} aria-hidden />;
  return <ExternalLink size={14} aria-hidden />;
}

function memberInitial(name?: string) {
  const trimmed = name?.trim() ?? '';
  return trimmed ? trimmed.slice(0, 1) : '成';
}

function matterStateLabel(state: ArtifactStatus | string) {
  if (state === 'active') return '进行中';
  if (state === 'completed') return '已完成';
  if (state === 'blocked') return '受阻';
  if (state === 'draft') return '草稿';
  if (state === 'cancelled') return '已取消';
  return state;
}

function previewHref(item: CollaborationReferenceItem, previewUrls: Record<string, string>) {
  return item.attachment?.id ? previewUrls[item.attachment.id] : previewUrls[item.id];
}

function favoriteKey(collaborationId?: string) {
  return `tlaic.collaboration.artifact-favorites:${collaborationId ?? 'local'}`;
}

function openedKey(collaborationId?: string) {
  return `tlaic.collaboration.artifact-opened:${collaborationId ?? 'local'}`;
}

function readArtifactIds(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function writeFavorite(collaborationId: string | undefined, id: string, on: boolean) {
  const key = favoriteKey(collaborationId);
  const current = new Set(readArtifactIds(key));
  if (on) current.add(id);
  else current.delete(id);
  const next = [...current];
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Favorites are a convenience; a full store is not required.
  }
  return next;
}

function writeOpenedId(collaborationId: string | undefined, id: string) {
  const key = openedKey(collaborationId);
  const next = [id, ...readArtifactIds(key).filter((item) => item !== id)].slice(0, 12);
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Recent opens only refine the working set.
  }
  return next;
}
