import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import type { ProColumns } from '@keeco/components/advanced/ProControls';
import { useMemo, useState } from 'react';
import type {
  ObservabilityScope,
  SandboxDetail,
  SandboxDiagnosticBundle,
  SandboxFleetOperationPlan,
  SandboxRepairPreview
} from '@keeco/shared/api';
import {
  useSandboxDiagnose,
  useSandboxFleet,
  useSandboxFleetDryRun,
  useSandboxRepairPreview
} from '@keeco/shared/hooks';
import { DataProTable, ProPageContainer } from '@keeco/components/advanced';

interface SandboxPageProps {
  scope: ObservabilityScope;
}

type SandboxRow = {
  id: string;
  tenantId: string;
  ownerUserId: string;
  desiredPowerState: string;
  desiredGeneration: number;
  observedGeneration: number;
  activeOperationId?: string | null;
  conditionSummary: string;
};

function toRows(items: SandboxDetail[]): SandboxRow[] {
  return items.map((item) => ({
    id: item.sandbox.id,
    tenantId: item.sandbox.tenantId,
    ownerUserId: item.sandbox.ownerUserId,
    desiredPowerState: item.sandbox.desiredPowerState,
    desiredGeneration: item.sandbox.desiredGeneration,
    observedGeneration: item.sandbox.observedGeneration,
    activeOperationId: item.sandbox.activeOperationId,
    conditionSummary:
      item.conditions
        .slice(0, 3)
        .map((condition) => `${condition.type}:${condition.status}`)
        .join(' · ') || '—'
  }));
}

export function SandboxFleetGovernancePage({ scope }: SandboxPageProps) {
  const { message } = App.useApp();
  const query = useSandboxFleet(scope);
  const diagnose = useSandboxDiagnose(scope);
  const repairPreview = useSandboxRepairPreview(scope);
  const fleetDryRun = useSandboxFleetDryRun(scope);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<SandboxDiagnosticBundle | null>(null);
  const [preview, setPreview] = useState<SandboxRepairPreview | null>(null);
  const [fleetPlan, setFleetPlan] = useState<SandboxFleetOperationPlan | null>(null);
  const rows = useMemo(() => toRows(query.data?.items ?? []), [query.data?.items]);
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const tenantActionsEnabled = scope === 'tenant';

  const columns = useMemo<ProColumns<SandboxRow>[]>(
    () => [
      { title: 'Sandbox', dataIndex: 'id', copyable: true, ellipsis: true },
      { title: '租户', dataIndex: 'tenantId', ellipsis: true, hideInTable: scope === 'tenant' },
      { title: '所有者', dataIndex: 'ownerUserId', ellipsis: true },
      {
        title: '电源态',
        dataIndex: 'desiredPowerState',
        render: (_, record) => <Tag>{record.desiredPowerState}</Tag>
      },
      {
        title: 'Desired / Observed',
        key: 'generation',
        render: (_, record) => `${record.desiredGeneration} / ${record.observedGeneration}`
      },
      {
        title: '活动操作',
        dataIndex: 'activeOperationId',
        render: (_, record) => record.activeOperationId || '—'
      },
      { title: '条件', dataIndex: 'conditionSummary', ellipsis: true, search: false },
      {
        title: '操作',
        valueType: 'option',
        render: (_, record) => [
          <Button
            key="detail"
            onClick={() => {
              setSelectedId(record.id);
              setDiagnostic(null);
              setPreview(null);
            }}
          >
            详情
          </Button>
        ]
      }
    ],
    [scope]
  );

  return (
    <ProPageContainer surface="admin" className={`sandbox-fleet-page sandbox-fleet-page-${scope}`}>
      <Space orientation="vertical" size="middle" className="w-full">
        {tenantActionsEnabled ? (
          <Space wrap>
            <Button
              type="primary"
              loading={fleetDryRun.isPending}
              onClick={() => {
                fleetDryRun.mutate(undefined, {
                  onSuccess: (plan) => {
                    setFleetPlan(plan);
                    message.success('Fleet dry-run 已生成（未变更运行时）');
                  },
                  onError: (error) => message.error(error.message)
                });
              }}
            >
              Fleet Dry-Run
            </Button>
          </Space>
        ) : (
          <Alert type="info" showIcon title="平台侧当前仅提供 Sandbox 列表只读视图。" />
        )}

        {fleetPlan ? (
          <Alert
            type="warning"
            showIcon
            title={`Fleet 计划 ${fleetPlan.id} · 影响 ${fleetPlan.affectedCount} · mode=${fleetPlan.mode}`}
            description={fleetPlan.impactSummary || fleetPlan.reasonCode}
            closable={{ onClose: () => setFleetPlan(null) }}
          />
        ) : null}

        <DataProTable<SandboxRow>
          rowKey="id"
          className="sandbox-fleet-table"
          columns={columns}
          dataSource={query.error ? [] : rows}
          loading={query.isLoading}
          listTitle="Sandbox 舰队"
          total={rows.length}
          totalUnit="个"
          columnsStateKey={`${scope}-sandbox-fleet-protable-v1`}
          search={false}
          loadError={
            query.error
              ? {
                  message: 'Sandbox 列表加载失败',
                  onRetry: () => {
                    void query.refetch();
                  }
                }
              : null
          }
          options={{
            reload: () => {
              void query.refetch();
            }
          }}
          locale={{ emptyText: '暂无 Sandbox' }}
        />
      </Space>

      <Drawer
        overlaySize="standard"
        title="Sandbox 详情"
        open={Boolean(selected)}
        onClose={() => {
          setSelectedId(null);
          setDiagnostic(null);
          setPreview(null);
        }}
      >
        {selected ? (
          <Space orientation="vertical" size="large" className="w-full">
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="ID">{selected.id}</Descriptions.Item>
              <Descriptions.Item label="所有者">{selected.ownerUserId}</Descriptions.Item>
              <Descriptions.Item label="电源态">{selected.desiredPowerState}</Descriptions.Item>
              <Descriptions.Item label="Desired generation">
                {selected.desiredGeneration}
              </Descriptions.Item>
              <Descriptions.Item label="Observed generation">
                {selected.observedGeneration}
              </Descriptions.Item>
              <Descriptions.Item label="活动操作">
                {selected.activeOperationId || '—'}
              </Descriptions.Item>
              <Descriptions.Item label="条件">{selected.conditionSummary}</Descriptions.Item>
            </Descriptions>

            {tenantActionsEnabled ? (
              <Space wrap>
                <Button
                  variant="outlined"
                  loading={diagnose.isPending}
                  onClick={() => {
                    diagnose.mutate(selected.id, {
                      onSuccess: (bundle) => {
                        setDiagnostic(bundle);
                        message.success('Diagnose 完成（只读）');
                      },
                      onError: (error) => message.error(error.message)
                    });
                  }}
                >
                  Diagnose
                </Button>
                <Button
                  variant="outlined"
                  loading={repairPreview.isPending}
                  onClick={() => {
                    repairPreview.mutate(selected.id, {
                      onSuccess: (result) => {
                        setPreview(result);
                        message.success(
                          result.allowed
                            ? 'Repair preview 允许执行（需复核）'
                            : 'Repair preview 未放行'
                        );
                      },
                      onError: (error) => message.error(error.message)
                    });
                  }}
                >
                  Repair Preview
                </Button>
              </Space>
            ) : null}

            {diagnostic ? (
              <Space orientation="vertical" size="small" className="w-full">
                <Typography.Text strong>
                  诊断包 {diagnostic.id}
                  {diagnostic.redacted ? ' · 已脱敏' : ''}
                </Typography.Text>
                {diagnostic.findings.length === 0 ? (
                  <Alert type="success" showIcon title="未发现可报告异常。" />
                ) : (
                  diagnostic.findings.map((finding) => (
                    <Alert
                      key={finding.id}
                      type={finding.severity === 'critical' ? 'error' : 'warning'}
                      showIcon
                      title={`${finding.severity} · ${finding.reasonCode}`}
                      description={`${finding.summary} · 建议：${finding.recommendedAction}`}
                    />
                  ))
                )}
              </Space>
            ) : null}

            {preview ? (
              <Alert
                type={preview.allowed ? 'info' : 'error'}
                showIcon
                title={`Repair preview ${preview.planId}`}
                description={`allowed=${preview.allowed} · review=${preview.requiresReview} · dataImpact=${preview.dataImpact} · ${preview.reasonCode}`}
              />
            ) : null}
          </Space>
        ) : null}
      </Drawer>
    </ProPageContainer>
  );
}
