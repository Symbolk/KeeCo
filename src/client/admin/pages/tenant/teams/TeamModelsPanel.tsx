import {
  Alert,
  App,
  Button,
  Card,
  Modal,
  Popconfirm,
  QueryState,
  Segmented,
  Space,
  StatusTag,
  Tag,
  Typography
} from '@keeco/components/basic';
import { Brain, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { DataTable } from '@keeco/components';
import { type CatalogView, type GrantView } from '@keeco/shared/api';
import {
  DEFAULT_MODEL_PRICE_DISPLAY_UNIT,
  MODEL_PRICE_DISPLAY_OPTIONS,
  formatModelTokenPrice,
  modelhubDisplayMeta,
  resolveModelPoolSource,
  type ModelPriceDisplayUnit
} from '@keeco/shared/domain';
import {
  useCatalog,
  useCreateGrant,
  useDeleteGrant,
  useGrants,
  useTeams
} from '@keeco/shared/hooks';

const { Text } = Typography;

/** 团队模型池面板：供团队与成员页的团队抽屉使用。 */
export function TeamModelsPanel({ teamId }: { teamId: string }) {
  const { message } = App.useApp();

  const catalogQuery = useCatalog();
  const grantsQuery = useGrants();
  const teamsQuery = useTeams();
  const createGrant = useCreateGrant();
  const deleteGrant = useDeleteGrant();
  const [priceDisplayUnit, setPriceDisplayUnit] = useState<ModelPriceDisplayUnit>(
    DEFAULT_MODEL_PRICE_DISPLAY_UNIT
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  const catalog = useMemo(
    () => (catalogQuery.data ?? []).filter((c) => c.status === 'enabled'),
    [catalogQuery.data]
  );
  const teams = useMemo(() => teamsQuery.data ?? [], [teamsQuery.data]);
  // 本团队直接配置的模型池（scope='team' 且 subject_id=当前团队 的启用 grant）。
  const teamGrantsByCatalogId = useMemo(() => {
    const result = new Map<string, GrantView>();
    for (const grant of grantsQuery.data ?? []) {
      if (grant.scope !== 'team' || grant.subjectId !== teamId) continue;
      if (grant.status !== 'enabled') continue;
      result.set(grant.modelCatalogId, grant);
    }
    return result;
  }, [grantsQuery.data, teamId]);
  // 继承来源：沿祖先链找最近配置层；未配置则回落租户全局池。
  const configuredTeamIds = useMemo(() => {
    const out = new Set<string>();
    for (const grant of grantsQuery.data ?? []) {
      if (grant.scope === 'team' && grant.status === 'enabled') out.add(grant.subjectId);
    }
    return out;
  }, [grantsQuery.data]);
  const poolSource = useMemo(
    () => resolveModelPoolSource(teams, teamId, configuredTeamIds),
    [teams, teamId, configuredTeamIds]
  );
  const inheritedFrom = poolSource && poolSource.id !== teamId ? poolSource : undefined;
  // 当前实际生效的池：本团队配置 > 继承层配置 > 租户全局池。
  const effectivePoolCatalogIds = useMemo(() => {
    if (!poolSource) return null; // 回落租户全局池
    const out = new Set<string>();
    for (const grant of grantsQuery.data ?? []) {
      if (
        grant.scope === 'team' &&
        grant.subjectId === poolSource.id &&
        grant.status === 'enabled'
      ) {
        out.add(grant.modelCatalogId);
      }
    }
    return out;
  }, [grantsQuery.data, poolSource]);

  const poolModels = useMemo(
    () =>
      effectivePoolCatalogIds === null
        ? catalog.filter((model) =>
            (grantsQuery.data ?? []).some(
              (grant) =>
                grant.scope === 'tenant' &&
                grant.status === 'enabled' &&
                grant.subjectId === model.tenantId &&
                grant.modelCatalogId === model.id
            )
          )
        : catalog.filter((c) => effectivePoolCatalogIds.has(c.id)),
    [catalog, effectivePoolCatalogIds, grantsQuery.data]
  );
  const candidateModels = useMemo(
    () => catalog.filter((c) => !teamGrantsByCatalogId.has(c.id)),
    [catalog, teamGrantsByCatalogId]
  );

  const handleAdd = async (model: CatalogView) => {
    try {
      await createGrant.mutateAsync({
        modelCatalogId: model.id,
        scope: 'team',
        subjectId: teamId
      });
      message.success(`已将 ${model.displayName || model.modelId} 加入团队模型池`);
    } catch (err) {
      message.error((err as Error).message || '加入团队模型池失败');
    }
  };

  const handleRemove = async (model: CatalogView) => {
    const grant = teamGrantsByCatalogId.get(model.id);
    if (!grant) return;
    try {
      await deleteGrant.mutateAsync(grant.id);
      message.success(`已从团队模型池移除 ${model.displayName || model.modelId}`);
    } catch (err) {
      message.error((err as Error).message || '移除失败');
      throw err;
    }
  };

  const modelColumns = (actions: (record: CatalogView) => ReactNode) => [
    {
      title: '模型',
      dataIndex: 'displayName',
      render: (_v: string, record: CatalogView) => {
        const modelDisplay = modelhubDisplayMeta(record, catalog);
        return (
          <Space>
            <Brain size={16} />
            <span>{modelDisplay.name}</span>
            {modelDisplay.providerLabel && <Tag>{modelDisplay.providerLabel}</Tag>}
          </Space>
        );
      }
    },
    {
      title: <PriceColumnTitle value={priceDisplayUnit} onChange={setPriceDisplayUnit} />,
      render: (_v: unknown, record: CatalogView) => (
        <Space orientation="vertical" size={0}>
          <Text style={{ fontSize: 'calc(12px * var(--keeco-font-size-scale, 1))' }}>
            输入{' '}
            {formatModelTokenPrice(
              record.inputPriceCentsPer1k,
              record.inputPriceCurrency ?? record.priceCurrency,
              priceDisplayUnit
            )}
          </Text>
          <Text style={{ fontSize: 'calc(12px * var(--keeco-font-size-scale, 1))' }}>
            输出{' '}
            {formatModelTokenPrice(
              record.outputPriceCentsPer1k,
              record.outputPriceCurrency ?? record.priceCurrency,
              priceDisplayUnit
            )}
          </Text>
          <Text style={{ fontSize: 'calc(12px * var(--keeco-font-size-scale, 1))' }}>
            隐式命中{' '}
            {formatModelTokenPrice(
              record.implicitCacheHitPriceCentsPer1k,
              record.cachePriceCurrency ?? record.priceCurrency,
              priceDisplayUnit
            )}
          </Text>
          <Text style={{ fontSize: 'calc(12px * var(--keeco-font-size-scale, 1))' }}>
            显式读取{' '}
            {formatModelTokenPrice(
              record.explicitCacheReadPriceCentsPer1k,
              record.cachePriceCurrency ?? record.priceCurrency,
              priceDisplayUnit
            )}
          </Text>
          <Text style={{ fontSize: 'calc(12px * var(--keeco-font-size-scale, 1))' }}>
            显式创建{' '}
            {formatModelTokenPrice(
              record.explicitCacheCreate5mPriceCentsPer1k,
              record.inputPriceCurrency ?? record.priceCurrency,
              priceDisplayUnit
            )}
          </Text>
        </Space>
      )
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v: string) => <StatusTag value={v} />
    },
    {
      title: '操作',
      width: 150,
      render: (_v: unknown, record: CatalogView) => actions(record)
    }
  ];

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card
        title={
          teamGrantsByCatalogId.size > 0
            ? '团队模型池（本团队配置）'
            : inheritedFrom
              ? `团队模型池（继承自 ${inheritedFrom.name}）`
              : '团队模型池（继承租户全局池）'
        }
        className="panel"
        extra={
          <Button type="primary" icon={<Plus size={16} />} onClick={() => setPickerOpen(true)}>
            从全局模型池挑选
          </Button>
        }
      >
        <Alert
          showIcon
          type="info"
          style={{ marginBottom: 16 }}
          title="模型池按层继承：未配置则继承上一层"
          description={
            teamGrantsByCatalogId.size > 0
              ? '本团队已配置独立模型池，团队及下级未配置团队的成员使用此池；移除全部模型后将回到继承上一层。个人独授与个人偏好不受影响。'
              : inheritedFrom
                ? `本团队未配置模型池，当前继承上级团队「${inheritedFrom.name}」的模型池；从全局池挑选模型后将建立本团队独立池。`
                : '本团队及其上级链均未配置模型池，成员当前继承租户全局模型池；从全局池挑选模型后将建立本团队独立池。'
          }
        />
        <QueryState
          isLoading={catalogQuery.isLoading || grantsQuery.isLoading || teamsQuery.isLoading}
          error={catalogQuery.error ?? grantsQuery.error ?? teamsQuery.error}
          data={poolModels}
          isEmpty={(d) => d.length === 0}
          onRetry={() => {
            catalogQuery.refetch();
            grantsQuery.refetch();
            teamsQuery.refetch();
          }}
          emptyDescription="暂无可用模型，点击右上角从全局模型池挑选"
        >
          {(data) => (
            <DataTable<CatalogView>
              rowKey="id"
              dataSource={data}
              pagination={false}
              columns={modelColumns((record) => {
                const ownGrant = teamGrantsByCatalogId.get(record.id);
                if (!ownGrant) {
                  return <Tag>{inheritedFrom ? `继承自 ${inheritedFrom.name}` : '租户全局池'}</Tag>;
                }
                return (
                  <Popconfirm
                    title="从团队模型池移除该模型？"
                    description="移除后若本团队池变空，成员将回到继承上一层模型池（个人独授不受影响）。"
                    okText="移除"
                    cancelText="取消"
                    onConfirm={() => handleRemove(record)}
                  >
                    <Button
                      size="small"
                      color="danger"
                      danger
                      icon={<Trash2 size={14} />}
                      loading={deleteGrant.isPending}
                    >
                      移除
                    </Button>
                  </Popconfirm>
                );
              })}
            />
          )}
        </QueryState>
      </Card>

      <Modal
        title="从全局模型池挑选模型"
        open={pickerOpen}
        onCancel={() => setPickerOpen(false)}
        footer={null}
        overlaySize="wide"
        destroyOnHidden
      >
        <QueryState
          isLoading={catalogQuery.isLoading}
          error={catalogQuery.error}
          data={candidateModels}
          isEmpty={(d) => d.length === 0}
          onRetry={() => catalogQuery.refetch()}
          emptyDescription="全局模型池中的模型已全部加入团队"
        >
          {(data) => (
            <DataTable<CatalogView>
              rowKey="id"
              dataSource={data}
              pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
              columns={modelColumns((record) => (
                <Button
                  size="small"
                  color="primary"
                  icon={<Plus size={14} />}
                  loading={createGrant.isPending}
                  onClick={() => handleAdd(record)}
                >
                  加入
                </Button>
              ))}
            />
          )}
        </QueryState>
      </Modal>
    </Space>
  );
}

function PriceColumnTitle({
  value,
  onChange
}: {
  value: ModelPriceDisplayUnit;
  onChange: (value: ModelPriceDisplayUnit) => void;
}) {
  return (
    <Space size={8}>
      <span>单价</span>
      <Segmented<ModelPriceDisplayUnit>
        size="small"
        value={value}
        options={MODEL_PRICE_DISPLAY_OPTIONS}
        onChange={(next) => onChange(next as ModelPriceDisplayUnit)}
      />
    </Space>
  );
}
