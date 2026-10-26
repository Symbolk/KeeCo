import { localizedAssetTags } from '@keeco/contracts';
import { i18n } from '@keeco/shared/i18n';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { SkillProfileEditor } from '@keeco/components/advanced/SkillProfileEditor';
import { ContentState } from '@keeco/components/basic/ContentState';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import { AssetIdentifier } from '@keeco/components/basic/AssetIdentifier';
import { copyTextToClipboard } from '@keeco/components/basic';
import { CopyOutlined } from '@ant-design/icons';
import { App, Button, Tabs, Tag } from '@keeco/components/basic';
import { ArrowUpRight, BookOpen, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ResourceFileBrowser } from '@keeco/components/advanced/resourceDocument/ResourceFileBrowser';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useSelfSkillAsset,
  useSelfSkill,
  useSelfSkillRevision,
  useRecordSkillDiscovery
} from '@keeco/shared/hooks';
import { QueryState } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import type { ApiError, SkillAssetEntryView, TenantSkillView } from '@keeco/shared/api';
import { ProPageContainer } from '@keeco/components/advanced';
import { marketProductStatus } from './MarketProductCard';
import { marketPathForTab } from './marketRoutes';
import { parseSkillCatalog, type SkillCatalogDetail } from './skillCatalog';
import './MarketSkillDetailPage.css';
import { MarketDetailBack } from './MarketDetailBack';
import { skillLaunchNavigationState } from '../skillLaunchNavigation';
import { SkillCommunityContribution } from './SkillCommunityContribution';

export default function MarketSkillDetailPage() {
  useInterfaceLanguage();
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
            layout="fill"
            emptyActions={<a href="/market/skills">{interfaceCopy('返回技能目录')}</a>}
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
            emptyDescription={interfaceCopy('没有找到该技能')}
          >
            {(item) => (
              <div className="market-skill-detail">
                <SkillProfileEditor skill={item} />
                <SkillCommunityContribution skillId={item.id} />
                <MarketDetailBack
                  onBack={() => navigate(marketPathForTab('skills'), { replace: true })}
                  label={interfaceCopy('返回技能集市')}
                />
                <SkillHero skill={item} catalog={catalog} />

                <div className="market-skill-detail-layout">
                  <section
                    className="market-skill-product-content is-skill"
                    aria-label={interfaceCopy('技能产品详情')}
                  >
                    <Tabs
                      className="market-skill-product-tabs"
                      activeKey={tab}
                      onChange={setTab}
                      items={[
                        {
                          key: 'overview',
                          label: interfaceCopy('介绍'),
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
                              {interfaceCopy('文件')}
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
                        },
                        {
                          key: 'information',
                          label: interfaceCopy('信息'),
                          children: (
                            <SkillInformation
                              skill={item}
                              catalog={catalog}
                              fileCount={files.length}
                            />
                          )
                        }
                      ]}
                    />
                  </section>
                </div>
              </div>
            )}
          </QueryState>
        ) : (
          <ContentState
            layout="fill"
            title={interfaceCopy('缺少技能编号')}
            actions={<a href="/market/skills">{interfaceCopy('返回技能目录')}</a>}
          />
        )}
      </div>
    </ProPageContainer>
  );
}

function SkillHero({
  skill,
  catalog
}: {
  skill: TenantSkillView;
  catalog: SkillCatalogDetail | null;
}) {
  useInterfaceLanguage();
  const Title = useSettingsLayout() ? 'h2' : 'h1';
  const status = marketProductStatus(skill);
  const tags = localizedAssetTags(skill, i18n.language);
  const categoryLabels = tags.length ? tags.map((tag) => tag.label) : (catalog?.tags ?? []);
  return (
    <section className="market-skill-hero is-skill" aria-labelledby="market-skill-product-title">
      <div className="market-skill-hero-identity">
        <div className="market-skill-hero-icon is-skill" aria-hidden>
          <BookOpen size={24} strokeWidth={1.65} />
        </div>
      </div>
      <div className="market-skill-hero-copy">
        <div className="market-skill-hero-title">
          <Title id="market-skill-product-title">
            <EnterpriseResourceMark enterprise={skill.enterpriseProvided === true} />
            {skill.name}
          </Title>
          <Tag
            className={`market-skill-status market-skill-status-${status.tone}`}
            variant="filled"
          >
            {status.label}
          </Tag>
        </div>
        <AssetIdentifier value={skill.key} />
        {skill.description.split(/\n\s*来源:/)[0] ? (
          <p className="market-skill-hero-description">
            {skill.description.split(/\n\s*来源:/)[0]}
          </p>
        ) : null}
        {categoryLabels.length ? (
          <ul className="market-skill-scenario-tags" aria-label={interfaceCopy('适用场景')}>
            {categoryLabels.map((tag) => (
              <li key={tag}>{tag}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="market-detail-hero-actions">
        <SkillAcquire skill={skill} />
      </div>
    </section>
  );
}

function SkillAcquire({ skill }: { skill: TenantSkillView }) {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const recordDiscovery = useRecordSkillDiscovery();
  const status = marketProductStatus(skill);
  const canUse =
    status.tone === 'ready' &&
    skill.latestRevisionStatus === 'ready' &&
    Boolean(skill.latestRevisionId);
  return (
    <div className="market-detail-actions" aria-label={interfaceCopy('技能操作')}>
      <section className="market-skill-acquire">
        <Button
          type="primary"
          disabled={!canUse}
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
          {interfaceCopy('在会话中使用')}
        </Button>
        <SkillActions skill={skill} />
        {status.tone !== 'ready' ? (
          <p role="status">
            {interfaceCopy('当前技能')}
            {status.label}
            {interfaceCopy('，可以先查看说明与文件。')}
          </p>
        ) : null}
      </section>
    </div>
  );
}

function SkillInformation({
  skill,
  catalog,
  fileCount
}: {
  skill: TenantSkillView;
  catalog: SkillCatalogDetail | null;
  fileCount: number;
}) {
  useInterfaceLanguage();
  const version =
    skill.latestRevisionNumber > 0 ? `v${skill.latestRevisionNumber}` : interfaceCopy('尚未发布');
  return (
    <section className="market-detail-information">
      <dl className="market-detail-facts" aria-label={interfaceCopy('产品信息')}>
        {catalog?.author ? (
          <div>
            <dt>{interfaceCopy('作者')}</dt>
            <dd>{catalog.author}</dd>
          </div>
        ) : null}
        <div>
          <dt>{interfaceCopy('平台版本')}</dt>
          <dd>{version}</dd>
        </div>
        {catalog?.version ? (
          <div>
            <dt>{interfaceCopy('来源版本')}</dt>
            <dd>v{catalog.version}</dd>
          </div>
        ) : null}
        <div>
          <dt>{interfaceCopy('技能文件')}</dt>
          <dd>
            {fileCount} {interfaceCopy(' 份')}
          </dd>
        </div>
        <div>
          <dt>{interfaceCopy('更新时间')}</dt>
          <dd>{formatFullDateTime(skill.updatedAt)}</dd>
        </div>
        {catalog?.checkedAt ? (
          <div>
            <dt>{interfaceCopy('来源核对')}</dt>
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
          {interfaceCopy('查看 ')}
          {catalog.sourceName || interfaceCopy('原始来源')} <ArrowUpRight size={14} aria-hidden />
        </a>
      ) : null}
    </section>
  );
}

function SkillUsage({ catalog }: { catalog: SkillCatalogDetail }) {
  useInterfaceLanguage();
  const { message } = App.useApp();
  return (
    <div className="market-skill-usage">
      {catalog.examples.length ? (
        <section aria-labelledby="skill-examples-heading">
          <h2 id="skill-examples-heading">{interfaceCopy('怎么用在工作中')}</h2>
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
                      if (!(await copyTextToClipboard(example.prompt)))
                        throw new Error(interfaceCopy('复制失败'));
                      void message.success(interfaceCopy('使用示例已复制'));
                    } catch {
                      void message.error(interfaceCopy('复制失败，请选择文字复制'));
                    }
                  }}
                >
                  {interfaceCopy('复制示例')}
                </Button>
              </header>
              <blockquote>{example.prompt}</blockquote>
              <p>
                <span>{interfaceCopy('预期产出')}</span>
                {example.output}
              </p>
            </article>
          ))}
        </section>
      ) : null}
      {catalog.setup.length ? (
        <section aria-labelledby="skill-setup-heading">
          <h2 id="skill-setup-heading">{interfaceCopy('开始使用')}</h2>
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
  useInterfaceLanguage();
  const { message } = App.useApp();
  const prompt = interfaceCopy('请使用“{{v0}}”协助完成当前任务。', { v0: skill.name });

  async function copyText(text: string, ok: string) {
    try {
      if (!(await copyTextToClipboard(text))) throw new Error(interfaceCopy('复制失败'));
      void message.success(ok);
    } catch {
      void message.error(interfaceCopy('复制失败，请手动复制'));
    }
  }

  return (
    <div className="market-skill-hero-actions">
      <Button
        type="text"
        size="small"
        aria-label={interfaceCopy('复制 prompt')}
        icon={<Zap size={14} aria-hidden />}
        onClick={() => void copyText(prompt, interfaceCopy('调用指令已复制'))}
      >
        {interfaceCopy('复制调用指令')}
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
  useInterfaceLanguage();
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
          emptyDescription={interfaceCopy('暂无说明')}
        >
          {(item) => <ResourceDocument markdown={item} documentTitle={productName} />}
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
  useInterfaceLanguage();
  return (
    <section className="market-skill-files" aria-label={interfaceCopy('技能文件')}>
      <ResourceFileBrowser
        files={files}
        selectedPath={activeFile?.path}
        onSelect={onOpenFile}
        loading={loading}
      >
        <article
          className="market-skill-file-content"
          aria-label={
            activeFile
              ? interfaceCopy('{{v0}} 文件内容', { v0: activeFile.name })
              : interfaceCopy('文件内容')
          }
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
                emptyDescription={interfaceCopy('文件为空')}
              >
                {(body) => <ReadOnlyFileContent body={body} file={activeFile} />}
              </QueryState>
            ) : (
              <p className="market-skill-file-empty">{interfaceCopy('选择文件')}</p>
            )}
          </div>
        </article>
      </ResourceFileBrowser>
    </section>
  );
}

function ReadOnlyFileContent({ body, file }: { body: string; file: SkillFile }) {
  useInterfaceLanguage();
  const normalizedBody = body.replace(/\r\n?/g, '\n');
  const isMarkdown =
    file.mediaType?.toLowerCase().includes('markdown') || /\.(?:md|markdown)$/i.test(file.name);

  if (isMarkdown) {
    const markdown = markdownWithoutFrontMatter(normalizedBody) ?? '';
    return <ResourceDocument className="market-skill-file-markdown" markdown={markdown} />;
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

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  return `${(size / 1024).toFixed(1)} KB`;
}
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
