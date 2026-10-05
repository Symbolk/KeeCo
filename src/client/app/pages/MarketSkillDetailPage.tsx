import { CopyOutlined } from '@ant-design/icons';
import { App, Button, Tabs, Tag } from 'antd';
import { ArrowLeft, ArrowUpRight, BookOpen, FileCode2, FileText, Folder, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import remarkGfm from 'remark-gfm';
import { formatFullDateTime } from '@tlaic/shared/domain';
import {
  useSelfSkillAsset,
  useSelfSkill,
  useSelfSkillRevision,
  useRecordSkillDiscovery
} from '@tlaic/shared/hooks';
import { QueryState } from '@tlaic/shared/ui';
import { useTranslation } from 'react-i18next';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import type { ApiError, SkillAssetEntryView, TenantSkillView } from '@tlaic/shared/api';
import { ProPageContainer } from '@tlaic/shared/ui';
import { marketProductStatus } from './MarketProductCard';
import { marketPathForTab } from './marketRoutes';
import { parseSkillCatalog, type SkillCatalogDetail } from './skillCatalog';
import './MarketSkillDetailPage.css';
import { skillLaunchNavigationState } from '../skillLaunchNavigation';

export default function MarketSkillDetailPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const [searchParams] = useSearchParams();
  const id = searchParams.get('id')?.trim() ?? '';
  const selectedPath = searchParams.get('file')?.trim() ?? '';
  const [tab, setTab] = useState(() => (selectedPath ? 'files' : 'overview'));
  const skillQuery = useSelfSkill(id || undefined, { enabled: signedIn });
  const skill = signedIn ? skillQuery.data : undefined;
  const revisionId = skill?.latestRevisionId;

  const skillRevisionQuery = useSelfSkillRevision(revisionId, {
    enabled: signedIn
  });

  const files = useMemo(
    () =>
      skillFiles(
        skillRevisionQuery.data?.manifest?.assets,
        skillRevisionQuery.data?.manifest?.instructionTemplate
      ),
    [skillRevisionQuery.data]
  );
  const instructionFile =
    files.find((file) => file.kind === 'instruction') ??
    files.find((file) => file.path.endsWith('SKILL.md')) ??
    null;
  const activeFile = files.find((file) => file.path === selectedPath) ?? files[0] ?? null;
  const overviewQuery = useSelfSkillAsset(instructionFile?.contentDigest, {
    enabled: signedIn && !instructionFile?.inlineBody
  });
  const assetQuery = useSelfSkillAsset(activeFile?.contentDigest, {
    enabled: signedIn && !activeFile?.inlineBody
  });
  const overviewBody =
    instructionFile?.inlineBody ??
    (typeof overviewQuery.data === 'string' ? overviewQuery.data : undefined);
  const preview = activeFile?.inlineBody ?? textAssetBody(assetQuery.data);
  const catalogFile = files.find((file) => file.path === 'references/catalog.json');
  const catalogQuery = useSelfSkillAsset(catalogFile?.contentDigest, {
    enabled: signedIn && Boolean(catalogFile)
  });
  const catalog = parseSkillCatalog(catalogQuery.data, skill?.key);

  function openFile(path: string) {
    const next = new URLSearchParams(searchParams);
    next.set('file', path);
    navigate(
      { pathname: location.pathname, search: next.toString() },
      { replace: true, state: location.state }
    );
    setTab('files');
  }

  return (
    <ProPageContainer className="market-skill-detail-page" scrollable>
      <div className="market-skill-detail-shell">
        {id ? (
          <QueryState
            isLoading={signedIn && skillQuery.isLoading}
            error={signedIn ? skillQuery.error : null}
            data={skill}
            isEmpty={(item) => !item}
            empty={
              signedIn ? undefined : <GuestAccessEmpty description={t('auth.skillsAfterLogin')} />
            }
            onRetry={() => {
              void skillQuery.refetch();
            }}
            emptyDescription="没有找到该技能"
          >
            {(item) => (
              <div className="market-skill-detail">
                <SkillHero
                  skill={item}
                  catalog={catalog}
                  onBack={() => navigate(marketPathForTab('skills'), { replace: true })}
                />

                <div className="market-skill-detail-layout">
                  <section
                    className="market-skill-product-content is-skill"
                    aria-label="技能产品详情"
                  >
                    <Tabs
                      className="market-skill-product-tabs"
                      activeKey={tab}
                      onChange={setTab}
                      items={[
                        {
                          key: 'overview',
                          label: '介绍',
                          children: (
                            <>
                              <OverviewPane
                                productName={item.name}
                                productDescription={item.description}
                                loading={
                                  catalogFile
                                    ? catalogQuery.isLoading
                                    : Boolean(instructionFile) &&
                                      !instructionFile?.inlineBody &&
                                      overviewQuery.isLoading
                                }
                                error={
                                  catalogFile
                                    ? catalogQuery.error
                                    : instructionFile?.inlineBody
                                      ? null
                                      : overviewQuery.error
                                }
                                body={catalog?.description ?? overviewBody}
                                onRetry={() => {
                                  if (catalogFile) void catalogQuery.refetch();
                                  void overviewQuery.refetch();
                                }}
                              />
                              {catalog ? <SkillUsage catalog={catalog} /> : null}
                            </>
                          )
                        },
                        {
                          key: 'files',
                          label: (
                            <span className="market-skill-tab-label">
                              文件
                              <span aria-hidden>{files.length}</span>
                            </span>
                          ),
                          children: (
                            <SkillFilesPane
                              files={files}
                              activeFile={activeFile}
                              preview={preview}
                              loading={skillRevisionQuery.isLoading}
                              previewLoading={!activeFile?.inlineBody && assetQuery.isLoading}
                              previewError={activeFile?.inlineBody ? null : assetQuery.error}
                              onOpenFile={openFile}
                              onRetryPreview={() => {
                                void assetQuery.refetch();
                              }}
                            />
                          )
                        }
                      ]}
                    />
                  </section>
                  <SkillSidebar skill={item} catalog={catalog} fileCount={files.length} />
                </div>
              </div>
            )}
          </QueryState>
        ) : (
          <p className="market-skill-file-empty">缺少技能编号</p>
        )}
      </div>
    </ProPageContainer>
  );
}

function SkillHero({
  skill,
  catalog,
  onBack
}: {
  skill: TenantSkillView;
  catalog: SkillCatalogDetail | null;
  onBack: () => void;
}) {
  const status = marketProductStatus(skill);
  return (
    <section className="market-skill-hero is-skill" aria-labelledby="market-skill-product-title">
      <div className="market-skill-hero-identity">
        <div className="market-skill-hero-icon is-skill" aria-hidden>
          <BookOpen size={32} strokeWidth={1.65} />
        </div>
      </div>
      <div className="market-skill-hero-copy">
        <div className="market-skill-hero-title">
          <h1 id="market-skill-product-title">{skill.name}</h1>
          <Tag
            className={`market-skill-status market-skill-status-${status.tone}`}
            variant="filled"
          >
            {status.label}
          </Tag>
        </div>
        <p className="market-skill-hero-description">
          {skill.description.split(/\n\s*来源:/)[0] || '暂无说明'}
        </p>
        {catalog?.tags.length ? (
          <ul className="market-skill-scenario-tags" aria-label="适用场景">
            {catalog.tags.map((tag) => (
              <li key={tag}>{tag}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <Button
        className="market-skill-hero-back"
        type="text"
        size="small"
        aria-label="返回技能集市"
        icon={<ArrowLeft size={14} aria-hidden />}
        onClick={onBack}
      >
        返回
      </Button>
    </section>
  );
}

function SkillSidebar({
  skill,
  catalog,
  fileCount
}: {
  skill: TenantSkillView;
  catalog: SkillCatalogDetail | null;
  fileCount: number;
}) {
  const navigate = useNavigate();
  const recordDiscovery = useRecordSkillDiscovery();
  const status = marketProductStatus(skill);
  const version = skill.latestRevisionNumber > 0 ? `v${skill.latestRevisionNumber}` : '尚未发布';
  const canUse =
    status.tone === 'ready' &&
    skill.latestRevisionStatus === 'ready' &&
    Boolean(skill.latestRevisionId);
  return (
    <aside className="market-skill-sidebar" aria-label="技能使用与来源">
      <section className="market-skill-acquire">
        <span className="market-skill-sidebar-eyebrow">专业技能</span>
        <h2>用在下一项工作中</h2>
        <p>带上任务要求和相关资料，在会话中使用这项技能。</p>
        <Button
          type="primary"
          block
          disabled={!canUse}
          icon={<ArrowUpRight size={16} aria-hidden />}
          onClick={() => {
            if (!canUse || !skill.latestRevisionId) return;
            const selection = {
              skillId: skill.id,
              revisionId: skill.latestRevisionId,
              name: skill.name
            };
            if (skill.key?.startsWith('linkee.'))
              recordDiscovery.mutate({
                skillId: selection.skillId,
                revisionId: selection.revisionId
              });
            navigate('/session', { state: skillLaunchNavigationState(selection) });
          }}
        >
          在会话中使用
        </Button>
        <SkillActions skill={skill} />
        {status.tone !== 'ready' ? (
          <p role="status">当前技能{status.label}，可以先查看说明与文件。</p>
        ) : null}
        <dl className="market-skill-sidebar-facts" aria-label="产品信息">
          {catalog?.author ? (
            <div>
              <dt>作者</dt>
              <dd>{catalog.author}</dd>
            </div>
          ) : null}
          <div>
            <dt>平台版本</dt>
            <dd>{version}</dd>
          </div>
          {catalog?.version ? (
            <div>
              <dt>来源版本</dt>
              <dd>v{catalog.version}</dd>
            </div>
          ) : null}
          <div>
            <dt>技能文件</dt>
            <dd>{fileCount} 份</dd>
          </div>
          <div>
            <dt>更新时间</dt>
            <dd>{formatFullDateTime(skill.updatedAt)}</dd>
          </div>
          {catalog?.checkedAt ? (
            <div>
              <dt>来源核对</dt>
              <dd>{catalog.checkedAt}</dd>
            </div>
          ) : null}
        </dl>
        {catalog?.sourceUrl ? (
          <a
            className="market-skill-source-link"
            href={catalog.sourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            查看 {catalog.sourceName || '原始来源'} <ArrowUpRight size={14} aria-hidden />
          </a>
        ) : null}
      </section>
    </aside>
  );
}

function SkillUsage({ catalog }: { catalog: SkillCatalogDetail }) {
  const { message } = App.useApp();
  return (
    <div className="market-skill-usage">
      {catalog.examples.length ? (
        <section aria-labelledby="skill-examples-heading">
          <h2 id="skill-examples-heading">怎么用在工作中</h2>
          {catalog.examples.map((example) => (
            <article className="market-skill-example" key={example.title}>
              <header>
                <h3>{example.title}</h3>
                <Button
                  size="small"
                  type="text"
                  icon={<CopyOutlined />}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(example.prompt);
                      void message.success('使用示例已复制');
                    } catch {
                      void message.error('复制失败，请选择文字复制');
                    }
                  }}
                >
                  复制示例
                </Button>
              </header>
              <blockquote>{example.prompt}</blockquote>
              <p>
                <span>预期产出</span>
                {example.output}
              </p>
            </article>
          ))}
        </section>
      ) : null}
      {catalog.setup.length ? (
        <section aria-labelledby="skill-setup-heading">
          <h2 id="skill-setup-heading">开始使用</h2>
          <ol>
            {catalog.setup.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

function SkillActions({ skill }: { skill: TenantSkillView }) {
  const { message } = App.useApp();
  const prompt = `请使用“${skill.name}”协助完成当前任务。`;

  async function copyText(text: string, ok: string) {
    if (!navigator.clipboard?.writeText) {
      void message.error('当前环境无法复制');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      void message.success(ok);
    } catch {
      void message.error('复制失败，请手动复制');
    }
  }

  return (
    <div className="market-skill-hero-actions">
      <Button
        type="default"
        size="small"
        aria-label="复制 prompt"
        icon={<Zap size={14} aria-hidden />}
        onClick={() => void copyText(prompt, '调用指令已复制')}
      >
        复制调用指令
      </Button>
    </div>
  );
}

function OverviewPane({
  productName,
  productDescription,
  loading,
  error,
  body,
  onRetry
}: {
  productName: string;
  productDescription: string;
  loading: boolean;
  error: ApiError | null;
  body?: string;
  onRetry: () => void;
}) {
  const documentBody = productOverviewMarkdown(body, productName, productDescription);

  return (
    <article className="market-skill-overview">
      <div className="market-skill-document-surface">
        <QueryState
          isLoading={loading}
          error={error}
          data={documentBody}
          isEmpty={(item) => !item}
          onRetry={onRetry}
          emptyDescription="暂无说明"
        >
          {(item) => (
            <div className="market-skill-markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{item}</ReactMarkdown>
            </div>
          )}
        </QueryState>
      </div>
    </article>
  );
}

function SkillFilesPane({
  files,
  activeFile,
  preview,
  loading,
  previewLoading,
  previewError,
  onOpenFile,
  onRetryPreview
}: {
  files: SkillFile[];
  activeFile: SkillFile | null;
  preview?: string;
  loading: boolean;
  previewLoading: boolean;
  previewError: ApiError | null;
  onOpenFile: (path: string) => void;
  onRetryPreview: () => void;
}) {
  const groups = groupSkillFiles(files);
  return (
    <section className="market-skill-files" aria-label="技能文件">
      <div className="market-skill-file-browser">
        <aside className="market-skill-file-rail" aria-label="文件目录">
          {loading ? (
            <p className="market-skill-file-empty">正在读取文件…</p>
          ) : files.length === 0 ? (
            <p className="market-skill-file-empty">暂无文件</p>
          ) : (
            <ul className="market-skill-file-tree">
              {groups.map((group) => (
                <li key={group.folder ?? group.files[0]?.path}>
                  {group.folder ? (
                    <div className="market-skill-file-folder">
                      <Folder size={16} aria-hidden />
                      <span>{group.folder}</span>
                    </div>
                  ) : null}
                  <ul>
                    {group.files.map((file) => {
                      const selected = file.path === activeFile?.path;
                      return (
                        <li key={file.path}>
                          <button
                            type="button"
                            className={`market-skill-file-row${selected ? ' is-selected' : ''}`}
                            onClick={() => onOpenFile(file.path)}
                            aria-current={selected}
                          >
                            {file.kind === 'code' ? (
                              <FileCode2 size={16} aria-hidden />
                            ) : (
                              <FileText size={16} aria-hidden />
                            )}
                            <strong>{file.name}</strong>
                            <small>{file.sizeBytes ? formatBytes(file.sizeBytes) : ''}</small>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <article
          className="market-skill-file-content"
          aria-label={activeFile ? `${activeFile.name} 文件内容` : '文件内容'}
        >
          {activeFile ? (
            <header className="market-skill-file-content-header">
              <span>{activeFile.path}</span>
              {activeFile.sizeBytes ? <small>{formatBytes(activeFile.sizeBytes)}</small> : null}
            </header>
          ) : null}
          <div className="market-skill-file-content-body">
            {activeFile ? (
              <QueryState
                isLoading={previewLoading}
                error={previewError}
                data={preview}
                isEmpty={(item) => !item}
                onRetry={onRetryPreview}
                emptyDescription="文件为空"
              >
                {(body) => <ReadOnlyFileContent body={body} file={activeFile} />}
              </QueryState>
            ) : (
              <p className="market-skill-file-empty">选择文件</p>
            )}
          </div>
        </article>
      </div>
    </section>
  );
}

function ReadOnlyFileContent({ body, file }: { body: string; file: SkillFile }) {
  const normalizedBody = body.replace(/\r\n?/g, '\n');
  const isMarkdown =
    file.mediaType?.toLowerCase().includes('markdown') || /\.(?:md|markdown)$/i.test(file.name);

  if (isMarkdown) {
    const markdown = markdownWithoutFrontMatter(normalizedBody) ?? '';
    return (
      <div className="market-skill-markdown market-skill-file-markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
      </div>
    );
  }

  return (
    <pre className="market-skill-file-plain">
      <code>{normalizedBody}</code>
    </pre>
  );
}

interface SkillFile {
  path: string;
  name: string;
  kind: string;
  mediaType?: string;
  sizeBytes?: number;
  contentDigest?: string;
  inlineBody?: string;
}

function skillFiles(
  assets: SkillAssetEntryView[] | undefined,
  instructionTemplate: string | undefined
): SkillFile[] {
  if (assets && assets.length > 0) {
    return assets.map((asset) => ({
      path: asset.path,
      name: asset.path.split('/').pop() || asset.path,
      kind: asset.kind,
      mediaType: asset.mediaType,
      sizeBytes: asset.sizeBytes,
      contentDigest: asset.contentDigest
    }));
  }
  if (instructionTemplate) {
    return [
      {
        path: 'SKILL.md',
        name: 'SKILL.md',
        kind: 'instruction',
        mediaType: 'text/markdown',
        sizeBytes: new TextEncoder().encode(instructionTemplate).length,
        inlineBody: instructionTemplate
      }
    ];
  }
  return [];
}

function textAssetBody(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return undefined;

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function markdownWithoutFrontMatter(body: string | undefined): string | undefined {
  if (!body) return body;

  const normalizedBody = body.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalizedBody.split('\n');
  if (!/^---[\t ]*$/.test(lines[0] ?? '')) return normalizedBody;

  const closingIndex = lines.findIndex(
    (line, index) => index > 0 && /^(?:---|\.\.\.)[\t ]*$/.test(line)
  );
  if (closingIndex === -1) return normalizedBody;

  return lines
    .slice(closingIndex + 1)
    .join('\n')
    .replace(/^\n+/, '');
}

function productOverviewMarkdown(
  body: string | undefined,
  productName: string,
  productDescription: string
): string | undefined {
  const markdown = markdownWithoutFrontMatter(body);
  if (!markdown) return markdown;

  const lines = markdown.split('\n');
  let cursor = lines.findIndex((line) => line.trim().length > 0);
  if (cursor === -1) return '';

  const heading = /^#\s+(.+?)\s*$/.exec(lines[cursor] ?? '');
  if (!heading || normalizedProductText(heading[1]) !== normalizedProductText(productName)) {
    return markdown;
  }

  cursor += 1;
  while (lines[cursor]?.trim() === '') cursor += 1;

  const paragraphStart = cursor;
  while (
    cursor < lines.length &&
    lines[cursor]?.trim() !== '' &&
    !/^#{1,6}\s/.test(lines[cursor] ?? '') &&
    !/^(?:```|~~~)/.test(lines[cursor] ?? '')
  ) {
    cursor += 1;
  }

  const openingParagraph = lines.slice(paragraphStart, cursor).join(' ').trim();
  if (
    openingParagraph &&
    normalizedProductText(productDescription).startsWith(normalizedProductText(openingParagraph))
  ) {
    while (lines[cursor]?.trim() === '') cursor += 1;
  } else {
    cursor = paragraphStart;
  }

  return lines.slice(cursor).join('\n').replace(/^\n+/, '');
}

function normalizedProductText(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s_-]+/g, '');
}

function groupSkillFiles(files: SkillFile[]): { folder: string | null; files: SkillFile[] }[] {
  const folders = new Map<string, SkillFile[]>();
  const roots: SkillFile[] = [];
  for (const file of files) {
    const slash = file.path.lastIndexOf('/');
    if (slash === -1) {
      roots.push(file);
      continue;
    }
    const folder = file.path.slice(0, slash);
    folders.set(folder, [...(folders.get(folder) ?? []), file]);
  }
  return [
    ...(roots.length ? [{ folder: null, files: roots }] : []),
    ...[...folders.entries()].map(([folder, grouped]) => ({ folder, files: grouped }))
  ];
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  return `${(size / 1024).toFixed(1)} KB`;
}
