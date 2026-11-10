import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import {
  Alert,
  App,
  Button,
  Drawer,
  Form,
  FormActions,
  Select,
  Space,
  Tabs,
  Tag,
  TreeSelect,
  Upload
} from '@keeco/components/basic';
import { Cloud, FileSpreadsheet, FileUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  apiOrgValidationIssues,
  apiProblemCode,
  identityGovernanceApi,
  localizedApiErrorMessage,
  type EnterpriseAuthSettings,
  type OrgProblemIssue,
  type OrgSyncResult,
  type OrgSyncStrategy,
  type TeamGovernanceNode
} from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import {
  useApplyOrgSync,
  useEnterpriseAuthSettings,
  useImportOrgWorkbook,
  usePreviewOrgSync,
  useTeams
} from '@keeco/shared/hooks';
import { buildTeamTree, type TeamTreeNode } from '@keeco/shared/domain';

const onlineSyncProviders = ['feishu'] as const;

type OnlineSyncProvider = (typeof onlineSyncProviders)[number];
type OrgSource = 'online' | 'excel';

interface TargetTeamOption {
  value: string;
  label: string;
  children?: TargetTeamOption[];
}

interface OrgSyncPreview {
  digest: string;
  summary: OrgSyncResult['summary'];
}

/**
 * 组织同步抽屉：供团队与成员页使用。
 * 来源（在线渠道 / Excel）→ 预览差异 → 执行同步，执行成功后由调用方刷新团队与成员。
 */
export function OrgSyncDrawer({
  open,
  onClose,
  onApplied
}: {
  open: boolean;
  onClose: () => void;
  onApplied: () => void;
}) {
  const { t } = useTranslation();

  const canManage = useCan('user.create');
  const settingsQuery = useEnterpriseAuthSettings({ enabled: open });
  const teamsQuery = useTeams({ enabled: open });

  const settings: EnterpriseAuthSettings[] = settingsQuery.data ?? [];
  const onlineProviders = onlineSyncProviders.filter((provider) =>
    settings.some((item) => item.provider === provider && item.enabled && item.corpId?.trim())
  );
  const hasOnlineProvider = onlineProviders.length > 0;

  return (
    <Drawer
      title={t('settings.enterprise.orgSyncTitle')}
      overlaySize="standard"
      open={open}
      onClose={onClose}
      destroyOnHidden
    >
      {settingsQuery.isError || teamsQuery.isError ? (
        <Alert
          type="error"
          title="同步来源或团队加载失败"
          action={
            <Button
              onClick={() => {
                void settingsQuery.refetch();
                void teamsQuery.refetch();
              }}
            >
              重试
            </Button>
          }
        />
      ) : (
        <OrgSyncForm
          onlineProviders={onlineProviders}
          hasOnlineProvider={hasOnlineProvider}
          canManage={canManage}
          loading={settingsQuery.isLoading}
          teams={teamsQuery.data ?? []}
          onApplied={onApplied}
        />
      )}
    </Drawer>
  );
}

function OrgSyncForm({
  onlineProviders,
  hasOnlineProvider,
  canManage,
  loading,
  teams,
  onApplied
}: {
  onlineProviders: OnlineSyncProvider[];
  hasOnlineProvider: boolean;
  canManage: boolean;
  loading: boolean;
  teams: TeamGovernanceNode[];
  onApplied: () => void;
}) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const [source, setSource] = useState<OrgSource>('online');
  const [provider, setProvider] = useState<OnlineSyncProvider | undefined>();
  const [strategy, setStrategy] = useState<OrgSyncStrategy>('merge');
  const [targetTeamId, setTargetTeamId] = useState('');
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<OrgSyncPreview | null>(null);
  const [issues, setIssues] = useState<OrgProblemIssue[]>([]);
  const [downloading, setDownloading] = useState(false);
  const previewOrg = usePreviewOrgSync();
  const applyOrg = useApplyOrgSync();
  const importOrg = useImportOrgWorkbook();

  const pageDraft = useManagementFormDraft(true, applyOrg.isPending || importOrg.isPending);
  const targetOptions = useMemo(() => {
    const toOption = (node: TeamTreeNode): TargetTeamOption => ({
      value: node.id,
      label: node.name,
      children: (node.children ?? []).map(toOption)
    });
    return [
      { value: '', label: t('settings.enterprise.orgTargetRoot') },
      ...buildTeamTree(teams).map(toOption)
    ];
  }, [teams, t]);

  useEffect(() => {
    setProvider((current) =>
      current && onlineProviders.includes(current) ? current : onlineProviders[0]
    );
  }, [onlineProviders]);

  useEffect(() => {
    if (source === 'online' && !hasOnlineProvider && !loading) setSource('excel');
  }, [source, hasOnlineProvider, loading]);

  const resetResult = () => {
    pageDraft.changed();
    setPreview(null);
    setIssues([]);
  };

  const handleDownloadTemplate = async () => {
    try {
      setDownloading(true);
      await identityGovernanceApi.downloadOrgImportTemplate();
    } catch {
      message.error(t('settings.enterprise.orgSyncFailed'));
    } finally {
      setDownloading(false);
    }
  };

  const handlePreview = async () => {
    try {
      if (source === 'online') {
        if (!provider) return;
        const result = await previewOrg.mutateAsync({ provider, strategy, targetTeamId });
        setIssues([]);
        setPreview({ digest: result.snapshotDigest ?? '', summary: result.summary });
      } else {
        if (!file) {
          message.warning(t('settings.enterprise.orgExcelFileRequired'));
          return;
        }
        const result = await importOrg.mutateAsync({
          file,
          apply: false,
          strategy,
          confirmReplace: false,
          snapshotDigest: '',
          targetTeamId
        });
        setIssues([]);
        setPreview({ digest: result.snapshotDigest ?? '', summary: result.summary });
      }
    } catch (error) {
      setPreview(null);
      setIssues(apiOrgValidationIssues(error));
      message.error(localizedApiErrorMessage(error, t, t('settings.enterprise.orgSyncFailed')));
    }
  };

  const handleApply = async () => {
    const run = async (): Promise<OrgSyncResult | undefined> => {
      if (source === 'online') {
        if (!provider) return undefined;
        return applyOrg.mutateAsync({
          provider,
          strategy,
          confirmReplace: strategy === 'replace',
          snapshotDigest: preview?.digest ?? '',
          targetTeamId
        });
      }
      if (!file) return undefined;
      return importOrg.mutateAsync({
        file,
        apply: true,
        strategy,
        confirmReplace: strategy === 'replace',
        snapshotDigest: preview?.digest ?? '',
        targetTeamId
      });
    };
    const execute = async () => {
      try {
        const result = await run();
        if (!result) return;
        setPreview(null);
        setIssues([]);
        message.success(formatOrgSummary(t, result));
        pageDraft.saved(onApplied);
      } catch (error) {
        setIssues(apiOrgValidationIssues(error));
        message.error(localizedApiErrorMessage(error, t, t('settings.enterprise.orgSyncFailed')));
        if (
          error instanceof ApiError &&
          [
            'replacement_preview_changed',
            'replacement_preview_required',
            'snapshot_conflict'
          ].includes(apiProblemCode(error) ?? '')
        ) {
          setPreview(null);
          return;
        }
        if (strategy === 'replace') throw error;
      }
    };
    if (strategy === 'replace') {
      modal.confirm({
        title: t('settings.enterprise.orgReplaceConfirmTitle'),
        content: t(
          source === 'online'
            ? 'settings.enterprise.orgOnlineReplaceConfirmDesc'
            : 'settings.enterprise.orgReplaceConfirmDesc'
        ),
        okText: t('settings.enterprise.orgApply'),
        okButtonProps: { danger: true },
        onOk: execute
      });
      return;
    }
    await execute();
  };

  const previewDisabled =
    !canManage ||
    loading ||
    (source === 'online' && (!hasOnlineProvider || !provider)) ||
    (source === 'excel' && !file) ||
    previewOrg.isPending ||
    importOrg.isPending;
  const applyDisabled = !canManage || !preview || applyOrg.isPending || importOrg.isPending;

  return (
    <Space direction="vertical" size={16} style={{ display: 'flex' }}>
      {!loading && !hasOnlineProvider ? (
        <Alert type="info" showIcon title={t('settings.enterprise.orgSyncNoProvider')} />
      ) : null}
      <Form layout="vertical" disabled={!canManage}>
        <Tabs
          activeKey={source}
          onChange={(key) => {
            setSource(key as OrgSource);
            resetResult();
          }}
          items={[
            {
              key: 'online',
              label: (
                <Space size={6}>
                  <Cloud size={14} aria-hidden />
                  {t('settings.enterprise.orgSourceOnline')}
                </Space>
              ),
              disabled: !hasOnlineProvider,
              children: (
                <Form.Item
                  label={t('settings.enterprise.orgSyncProvider')}
                  extra={t('settings.enterprise.orgOnlineHint')}
                >
                  <Select<OnlineSyncProvider>
                    aria-label={t('settings.enterprise.orgSyncProvider')}
                    value={provider}
                    onChange={(value) => {
                      setProvider(value);
                      resetResult();
                    }}
                    loading={loading}
                    options={onlineProviders.map((candidate) => ({
                      value: candidate,
                      label: t(`settings.enterprise.providers.${candidate}.short`)
                    }))}
                  />
                </Form.Item>
              )
            },
            {
              key: 'excel',
              label: (
                <Space size={6}>
                  <FileSpreadsheet size={14} aria-hidden />
                  {t('settings.enterprise.orgSourceExcel')}
                </Space>
              ),
              children: (
                <Form.Item
                  label={t('settings.enterprise.orgFileLabel')}
                  extra={
                    <>
                      {t('settings.enterprise.orgExcelFormat')}{' '}
                      <Button
                        type="link"
                        size="small"
                        loading={downloading}
                        onClick={() => void handleDownloadTemplate()}
                      >
                        {t('settings.enterprise.orgExcelTemplate')}
                      </Button>
                    </>
                  }
                >
                  <Space direction="vertical" size={8} style={{ display: 'flex' }}>
                    <Upload.Dragger
                      className="org-excel-upload"
                      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      maxCount={1}
                      showUploadList={false}
                      disabled={!canManage}
                      beforeUpload={(uploaded) => {
                        setFile(uploaded);
                        resetResult();
                        return false;
                      }}
                    >
                      <p className="ant-upload-drag-icon">
                        <FileUp size={26} aria-hidden />
                      </p>
                      <p className="ant-upload-text">{t('settings.enterprise.orgExcelDrop')}</p>
                    </Upload.Dragger>
                    {file ? (
                      <Tag
                        closable
                        onClose={(event) => {
                          event.preventDefault();
                          setFile(undefined);
                          resetResult();
                        }}
                      >
                        {file.name}
                      </Tag>
                    ) : null}
                  </Space>
                </Form.Item>
              )
            }
          ]}
        />
        <Form.Item
          label={t('settings.enterprise.orgTargetLabel')}
          extra={t('settings.enterprise.orgTargetHint')}
        >
          <TreeSelect<string>
            aria-label={t('settings.enterprise.orgTargetLabel')}
            value={targetTeamId}
            onChange={(value) => {
              setTargetTeamId(value ?? '');
              resetResult();
            }}
            treeData={targetOptions}
            treeDefaultExpandAll
            showSearch
            treeNodeFilterProp="label"
            allowClear
            placeholder={t('settings.enterprise.orgTargetRoot')}
          />
        </Form.Item>
        <Form.Item
          label={t('settings.enterprise.orgStrategyLabel')}
          extra={t(
            source === 'online'
              ? 'settings.enterprise.orgOnlineStrategyHint'
              : 'settings.enterprise.orgStrategyHint'
          )}
        >
          <Select<OrgSyncStrategy>
            aria-label={t('settings.enterprise.orgStrategyLabel')}
            value={strategy}
            onChange={(value) => {
              setStrategy(value);
              resetResult();
            }}
            options={[
              { value: 'merge', label: t('settings.enterprise.orgMerge') },
              { value: 'replace', label: t('settings.enterprise.orgReplace') }
            ]}
          />
        </Form.Item>
      </Form>
      <FormActions>
        <Button variant="outlined" disabled={previewDisabled} onClick={() => void handlePreview()}>
          {t('settings.enterprise.orgPreview')}
        </Button>
        <Button
          type="primary"
          danger={strategy === 'replace'}
          disabled={applyDisabled}
          onClick={() => void handleApply()}
        >
          {t('settings.enterprise.orgApply')}
        </Button>
      </FormActions>
      {preview ? (
        <Alert
          type="success"
          showIcon
          title={t('settings.enterprise.orgPreviewReady')}
          description={<PreviewSummary summary={preview.summary} />}
        />
      ) : null}
      {issues.length > 0 ? (
        <Alert
          type="error"
          showIcon
          title={t('settings.enterprise.orgSyncInvalid')}
          description={
            <Space direction="vertical" size={4}>
              {issues.slice(0, 8).map((issue, index) => (
                <span key={`${issue.path}-${index}`}>{issue.message}</span>
              ))}
            </Space>
          }
        />
      ) : null}
    </Space>
  );
}

/** 预览差异分项统计：只展示本次实际发生的变更。 */
function PreviewSummary({ summary }: { summary: OrgSyncResult['summary'] }) {
  const { t } = useTranslation();
  const entries: Array<[string, number | undefined]> = [
    ['orgStatDepartmentsCreated', summary.departmentsCreated],
    ['orgStatDepartmentsUpdated', summary.departmentsUpdated],
    ['orgStatDepartmentsDisabled', summary.departmentsDisabled],
    ['orgStatUsersCreated', summary.usersCreated],
    ['orgStatUsersUpdated', summary.usersUpdated],
    ['orgStatUsersDisabled', summary.usersDisabled],
    ['orgStatMemberships', summary.membershipsUpserted],
    ['orgStatMembershipsRemoved', summary.membershipsRemoved],
    ['orgStatRoles', summary.rolesUpserted],
    ['orgStatAssignments', summary.assignmentsUpserted]
  ];
  const changed = entries.filter(([, value]) => (value ?? 0) > 0);
  if (changed.length === 0) {
    return <span>{t('settings.enterprise.orgStatNoChanges')}</span>;
  }
  return (
    <Space size={[8, 8]} wrap>
      {changed.map(([key, value]) => (
        <Tag key={key} color="green">
          {t(`settings.enterprise.${key}`)} +{value}
        </Tag>
      ))}
    </Space>
  );
}

function formatOrgSummary(
  t: (key: string, options?: Record<string, unknown>) => string,
  result: OrgSyncResult
) {
  const summary = result.summary;
  return t('settings.enterprise.orgSyncSummary', {
    departments: (summary.departmentsCreated ?? 0) + (summary.departmentsUpdated ?? 0),
    users: (summary.usersCreated ?? 0) + (summary.usersUpdated ?? 0),
    memberships: summary.membershipsUpserted,
    roles: summary.rolesUpserted,
    assignments: summary.assignmentsUpserted
  });
}
