import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import {
  Alert,
  App,
  Button,
  Drawer,
  FieldActions,
  Input,
  List,
  Radio,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import { Download } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  OpenSkillMarket,
  OpenSkillMarketView,
  SkillImportListingView,
  SkillImportPreviewView
} from '../../shared/api';
import { getActiveTenantScope, setActiveTenantScope } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import {
  useImportOpenSkill,
  useOpenSkillMarkets,
  usePreviewSkillImport,
  useSearchSkillImports
} from '../../shared/hooks';

const { Paragraph, Text } = Typography;

export function OpenSkillImportDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = App.useApp();
  const { user } = useAuth();

  const [market, setMarket] = useState<OpenSkillMarket>('skillhub');
  const [query, setQuery] = useState('');
  const [refInput, setRefInput] = useState('');
  const [listings, setListings] = useState<SkillImportListingView[]>([]);
  const [preview, setPreview] = useState<SkillImportPreviewView | null>(null);

  const marketsQuery = useOpenSkillMarkets({ enabled: open });
  const searchMutation = useSearchSkillImports();
  const previewMutation = usePreviewSkillImport();
  const importMutation = useImportOpenSkill();

  const markets = useMemo<OpenSkillMarketView[]>(
    () => marketsQuery.data ?? [],
    [marketsQuery.data]
  );
  const selectedMarket = markets.find((item) => item.id === market) ?? markets[0];
  const supportsSearch = selectedMarket?.supportsSearch ?? market !== 'url';

  useEffect(() => {
    if (!open) return;
    // Tenant command routes require `tid`; the employee marketplace does not
    // keep an active scope for self reads, so bind it while the drawer is open.
    if (user?.tenantId) {
      setActiveTenantScope(user.tenantId);
    }
  }, [open, user?.tenantId]);

  useEffect(() => {
    if (!open || markets.length === 0) return;
    if (!markets.some((item) => item.id === market)) {
      setMarket(markets[0].id);
    }
  }, [open, markets, market]);

  function ensureTenantScope(): boolean {
    if (user?.tenantId) {
      setActiveTenantScope(user.tenantId);
      return true;
    }
    if (getActiveTenantScope()) {
      return true;
    }
    void message.error('当前账号没有可用租户，无法导入开源技能');
    return false;
  }

  async function runSearch() {
    if (!supportsSearch) {
      void message.info('当前市场不支持搜索，请粘贴技能 URL 后预览');
      return;
    }
    const q = query.trim();
    if (q.length < 1) {
      void message.warning('请输入搜索关键词');
      return;
    }
    if (!ensureTenantScope()) return;
    try {
      const data = await searchMutation.mutateAsync({ market, query: q, limit: 10 });
      setListings(data);
      setPreview(null);
      if (data.length === 0) {
        void message.info('没有找到匹配的开源技能');
      }
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '搜索失败');
    }
  }

  async function runPreview(body: {
    market: OpenSkillMarket;
    owner?: string;
    slug?: string;
    ref?: string;
  }) {
    if (!ensureTenantScope()) return;
    try {
      const result = await previewMutation.mutateAsync(body);
      setPreview(result);
      if (body.owner && body.slug) {
        setRefInput(`${body.owner}/${body.slug}`);
      } else if (body.ref) {
        setRefInput(body.ref);
      }
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '预览失败');
    }
  }

  async function runImport() {
    if (!preview?.draft.review.allowed) {
      void message.error('安全审查未通过，无法注册');
      return;
    }
    if (!ensureTenantScope()) return;
    try {
      const draftMarket = preview.draft.market;
      const sourceUrl = preview.draft.sourceUrl ?? '';
      const preferRef =
        draftMarket === 'url' ||
        draftMarket === 'skillsmp' ||
        draftMarket === 'skillssh' ||
        /github\.com|githubusercontent\.com/i.test(sourceUrl);
      const result = await importMutation.mutateAsync(
        preferRef && sourceUrl
          ? {
              market: draftMarket,
              ref: sourceUrl,
              version: preview.draft.version
            }
          : {
              market: draftMarket,
              owner: preview.draft.owner,
              slug: preview.draft.slug,
              version: preview.draft.version
            }
      );
      void message.success(
        result.revisionAction === 'skip'
          ? `已存在相同版本：${result.key}`
          : `已注册开源技能：${result.key}`
      );
      onClose();
      setPreview(null);
      setListings([]);
      setQuery('');
      setRefInput('');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '导入失败');
    }
  }

  return (
    <Drawer
      title={interfaceCopy('导入开源技能')}
      open={open}
      onClose={onClose}
      overlaySize="standard"
      destroyOnHidden
      extra={
        <Button
          type="primary"
          icon={<Download size={14} />}
          disabled={!preview?.draft.review.allowed || preview.revisionAction === 'blocked'}
          loading={importMutation.isPending}
          onClick={() => void runImport()}
        >
          {interfaceCopy('确认注册')}
        </Button>
      }
    >
      <Space orientation="vertical" size={16} style={{ width: '100%' }}>
        <div>
          <Text type="secondary">{interfaceCopy('市场')}</Text>
          <div style={{ marginTop: 8 }}>
            <Radio.Group
              aria-label={interfaceCopy('技能来源市场')}
              className="tm-option-switch"
              value={market}
              onChange={(event) => {
                setMarket(event.target.value);
                setListings([]);
                setPreview(null);
              }}
              optionType="button"
              options={
                markets.length > 0
                  ? markets.map((item) => ({ label: item.displayName, value: item.id }))
                  : [
                      { label: 'SkillHub', value: 'skillhub' },
                      { label: 'ClawHub', value: 'clawhub' },
                      { label: 'Skills.sh', value: 'skillssh' },
                      { label: 'SkillsMP', value: 'skillsmp' },
                      { label: 'URL / SKILL.md', value: 'url' }
                    ]
              }
            />
          </div>
        </div>

        {supportsSearch ? (
          <FieldActions
            field={
              <UnifiedSearchInput
                allowClear

                placeholder={interfaceCopy('搜索公开技能')}
                value={query}
                onChange={(value) => setQuery(value)}
                onPressEnter={() => void runSearch()}
              />
            }
            actions={
              <Button loading={searchMutation.isPending} onClick={() => void runSearch()}>
                {interfaceCopy('搜索')}
              </Button>
            }
          />
        ) : (
          <Alert
            type="info"
            showIcon
            message="该来源不提供目录搜索"
            description={interfaceCopy(
              '请粘贴 GitHub blob/raw 或 allowlisted 的 SKILL.md HTTPS 链接后预览导入。'
            )}
          />
        )}

        <FieldActions
          field={
            <Input
              aria-label={interfaceCopy('技能来源链接或标识')}
              allowClear
              placeholder={
                supportsSearch
                  ? interfaceCopy('或粘贴 owner/slug 或技能 URL')
                  : interfaceCopy('粘贴 SKILL.md / GitHub blob 或 raw URL')
              }
              value={refInput}
              onChange={(event) => setRefInput(event.target.value)}
              onPressEnter={() => void runPreview({ market, ref: refInput.trim() })}
            />
          }
          actions={
            <Button
              loading={previewMutation.isPending}
              onClick={() => void runPreview({ market, ref: refInput.trim() })}
            >
              {interfaceCopy('预览')}
            </Button>
          }
        />

        {listings.length > 0 ? (
          <List
            size="small"
            header="搜索结果"
            dataSource={listings}
            renderItem={(item) => (
              <List.Item
                actions={[
                  <Button
                    key="preview"
                    type="link"
                    onClick={() =>
                      void runPreview({
                        market: item.market,
                        owner: item.owner,
                        slug: item.slug,
                        ...(item.sourceUrl ? { ref: item.sourceUrl } : {})
                      })
                    }
                  >
                    {interfaceCopy('预览')}
                  </Button>
                ]}
              >
                <List.Item.Meta
                  title={
                    <Space wrap>
                      <Text strong>{item.name}</Text>
                      {item.owner ? (
                        <Tag>
                          {item.owner}/{item.slug}
                        </Tag>
                      ) : (
                        <Tag>{item.slug}</Tag>
                      )}
                    </Space>
                  }
                  description={item.description || '暂无描述'}
                />
              </List.Item>
            )}
          />
        ) : null}

        {preview ? (
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type={preview.draft.review.allowed ? 'success' : 'error'}
              showIcon
              message={
                preview.draft.review.allowed
                  ? `可注册 · 项目 ${preview.projectAction} · 修订 ${preview.revisionAction}`
                  : '安全审查未通过，不能注册'
              }
              description={
                preview.draft.review.findings.length > 0
                  ? preview.draft.review.findings
                      .map((finding) => `[${finding.severity}] ${finding.message}`)
                      .join('\n')
                  : undefined
              }
            />
            <div>
              <Text strong>{preview.draft.name}</Text>
              <div>
                <Text type="secondary">{preview.draft.key}</Text>
              </div>
              {preview.draft.sourceUrl ? (
                <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                  <a href={preview.draft.sourceUrl} target="_blank" rel="noreferrer">
                    {interfaceCopy('查看来源')}
                  </a>
                </Paragraph>
              ) : null}
            </div>
            <div>
              <Text type="secondary">{interfaceCopy('适配后的 SKILL.md')}</Text>
              <Input.TextArea
                aria-label={interfaceCopy('适配后的 SKILL.md')}
                value={preview.draft.instruction}
                readOnly
                autoSize={{ minRows: 10, maxRows: 24 }}
                style={{
                  marginTop: 8,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
                }}
              />
            </div>
          </Space>
        ) : null}
      </Space>
    </Drawer>
  );
}
