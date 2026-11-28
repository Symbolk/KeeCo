import { ContentState } from '@keeco/components/basic/ContentState';
import { useState } from 'react';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Grid,
  Space,
  Table
} from '@keeco/components/basic';
import { apiGet } from '../../../shared/api/client';
import { ApiError } from '../../../shared/api/errors';

const statusSchema = z.object({
  installations: z.array(
    z.object({
      installationId: z.string(),
      packageKey: z.string(),
      packageVersion: z.string(),
      observedState: z.string(),
      updatedAt: z.string(),
      pendingOperations: z.array(z.object({ kind: z.string() })),
      generation: z.object({ state: z.string() }).optional(),
      configuration: z
        .object({
          effective: z.boolean(),
          differs: z.boolean(),
          desiredAt: z.string().nullish(),
          effectiveAt: z.string().nullish()
        })
        .optional()
    })
  ),
  cleanupTasks: z.array(z.object({ installationId: z.string().nullish() })),
  restartRequired: z.array(z.object({ installationId: z.string() }))
});

type Installation = z.infer<typeof statusSchema>['installations'][number];
const observedLabels: Record<string, string> = {
  active: '运行中',
  installed_disabled: '已停用',
  activating: '启动中',
  releasing: '排空中',
  failed: '异常',
  tombstoned: '已卸载'
};
const operationLabels: Record<string, string> = {
  enable: '启用',
  disable: '停用',
  configure: '应用配置',
  upgrade: '升级',
  uninstall: '卸载',
  recover: '恢复'
};

export function HarnessLifecyclePanel({ tenantId }: { tenantId: string }) {
  const compact = Grid.useBreakpoint().md === false;
  const [selectedId, setSelectedId] = useState<string>();
  const query = useQuery({
    queryKey: ['pluginLifecycle', tenantId],
    queryFn: async ({ signal }) =>
      statusSchema.parse(
        await apiGet('/api/v1/plugin-harness/lifecycle-status', {
          signal,
          inheritTenantScope: false,
          query: { tenantId }
        })
      ),
    enabled: Boolean(tenantId),
    retry: false,
    refetchInterval: 10_000
  });
  if (!tenantId) return <Alert type="warning" title="请先进入企业管理" />;
  if (query.error) {
    const status = query.error instanceof ApiError ? query.error.status : undefined;
    const title =
      status === 404
        ? '当前服务未提供插件状态接口'
        : status === 403
          ? '当前管理授权无法读取插件运行状态'
          : '当前无法读取插件运行状态';
    return (
      <Alert
        type="error"
        showIcon
        title={title}
        action={<Button onClick={() => void query.refetch()}>重试</Button>}
      />
    );
  }
  if (!query.data) return <ContentState busy title="正在读取插件运行状态" />;
  const { installations, cleanupTasks, restartRequired } = query.data;
  const restarting = new Set(restartRequired.map((row) => row.installationId));
  const selected = installations.find((row) => row.installationId === selectedId);
  const runState = (row: Installation) => {
    if (row.generation?.state === 'draining' || row.generation?.state === 'releasing')
      return '排空中';
    if (restarting.has(row.installationId)) return '等待重启';
    return observedLabels[row.observedState] ?? '未知';
  };
  const configState = (row: Installation) =>
    row.configuration?.differs ? '已保存未生效' : row.configuration?.effective ? '已生效' : '—';
  const pending = (row: Installation) =>
    row.pendingOperations.map((op) => operationLabels[op.kind] ?? '处理中').join('、') || '—';
  return (
    <section>
      {cleanupTasks.length > 0 && (
        <Alert type="warning" showIcon title={`${cleanupTasks.length} 项插件资源释放失败`} />
      )}
      {restarting.size > 0 && (
        <Alert type="warning" showIcon title={`${restarting.size} 个插件等待重启后生效`} />
      )}
      <Button type="text" onClick={() => void query.refetch()} loading={query.isFetching}>
        刷新
      </Button>
      <Table<Installation>
        rowKey="installationId"
        onRow={(row) => ({ onClick: () => setSelectedId(row.installationId) })}
        pagination={false}
        showHeader={!compact}
        scroll={compact ? {} : { x: 'max-content' }}
        dataSource={installations}
        locale={{
          emptyText: (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前企业暂无插件安装记录" />
          )
        }}
        columns={
          compact
            ? [
                {
                  title: '插件',
                  render: (_, row) => (
                    <Space orientation="vertical" size="small">
                      <Button type="link" onClick={() => setSelectedId(row.installationId)}>
                        {row.packageKey} · <span>{row.packageVersion}</span>
                      </Button>
                      <span>{runState(row)}</span>
                      {row.configuration && <span>{configState(row)}</span>}
                      {row.pendingOperations.length > 0 && <span>等待操作：{pending(row)}</span>}
                    </Space>
                  )
                }
              ]
            : [
                {
                  title: '插件',
                  render: (_, row) => (
                    <Button type="link" onClick={() => setSelectedId(row.installationId)}>
                      {row.packageKey}
                    </Button>
                  )
                },
                { title: '版本', dataIndex: 'packageVersion' },
                { title: '运行状态', render: (_, row) => runState(row) },
                { title: '配置', render: (_, row) => configState(row) },
                { title: '等待操作', render: (_, row) => pending(row) }
              ]
        }
      />
      <Drawer
        open={Boolean(selected)}
        title={selected?.packageKey}
        overlaySize="standard"
        onClose={() => setSelectedId(undefined)}
      >
        {selected && (
          <Descriptions
            column={1}
            items={[
              { key: 'version', label: '版本', children: selected.packageVersion },
              { key: 'run', label: '运行状态', children: runState(selected) },
              { key: 'config', label: '配置', children: configState(selected) },
              { key: 'pending', label: '等待操作', children: pending(selected) },
              ...(selected.configuration?.desiredAt
                ? [
                    {
                      key: 'saved',
                      label: '配置保存时间',
                      children: formatFullDateTime(selected.configuration.desiredAt)
                    }
                  ]
                : []),
              ...(selected.configuration?.effectiveAt
                ? [
                    {
                      key: 'effective',
                      label: '配置生效时间',
                      children: formatFullDateTime(selected.configuration.effectiveAt)
                    }
                  ]
                : []),
              {
                key: 'updated',
                label: '状态更新时间',
                children: formatFullDateTime(selected.updatedAt)
              }
            ]}
          />
        )}
        {selected && cleanupTasks.some((task) => task.installationId === selectedId) && (
          <Alert type="warning" title="插件资源释放失败" showIcon />
        )}
      </Drawer>
    </section>
  );
}
