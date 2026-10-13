import { ActionSurface } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
/**
 * 左面板：运行实例列表（小白友好精简行：状态点 + 实例 ID + 租户/所有人 + 资源迷你条）。
 */
import type { OpsInstanceRow, OpsRuntimeTab } from '@keeco/shared/api';
import { Empty, Segmented } from '@keeco/components/basic';
import { statusTag } from './textHelpers';

const STATUS_DOT: Record<string, string> = {
  running: '#52c41a',
  started: '#52c41a',
  queued: '#faad14',
  pending: '#faad14',
  failed: '#f5222d',
  unhealthy: '#f5222d',
  missing: '#f5222d',
  stopped: '#bfbfbf',
  suspended: '#bfbfbf'
};

function dotColor(state: string | undefined) {
  return STATUS_DOT[state ?? ''] ?? '#1677ff';
}

function shortId(id: string) {
  if (id.length <= 10) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

export function InstanceListPanel({
  rows,
  tabs,
  keyword,
  tab,
  onSearch,
  onTabChange,
  selectedId,
  onSelect
}: {
  rows: OpsInstanceRow[];
  tabs: OpsRuntimeTab[];
  keyword: string;
  tab: string;
  onSearch: (keyword: string) => void;
  onTabChange: (tab: string) => void;
  selectedId: string | null;
  onSelect: (row: OpsInstanceRow) => void;
}) {
  return (
    <div className="instances-left">
      <div className="instances-left-search">
        <UnifiedSearchInput
          allowClear
          size="small"

          placeholder="搜索实例 / 租户 / 镜像"
          value={keyword}
          onChange={(value) => onSearch(value)}
        />
        <Segmented
          size="small"
          value={tab}
          options={tabs.map((item) => ({
            label: `${item.label} ${item.count}`,
            value: item.key
          }))}
          onChange={(value) => onTabChange(String(value))}
        />
      </div>
      <div className="instances-left-list">
        {rows.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无匹配的实例" />
        ) : (
          rows.map((row) => {
            const selected = row.id === selectedId;
            return (
              <ActionSurface
                key={row.id}
                className="instances-left-item"
                selected={selected}
                onActivate={() => onSelect(row)}
              >
                <span
                  className="instances-left-item-dot"
                  style={{ background: dotColor(row.observedState) }}
                />
                <div className="instances-left-item-body">
                  <div className="instances-left-item-top">
                    <span className="instances-left-item-id" title={row.id}>
                      {shortId(row.id)}
                    </span>
                    {statusTag(row.observedState)}
                  </div>
                  <div className="instances-left-item-meta">
                    {row.tenantName || row.tenantId} · {row.ownerLabel || '—'}
                  </div>
                  <div
                    className="instances-left-item-resources"
                    title={`CPU ${row.cpuPercent.toFixed(0)}% · 内存 ${row.memoryPercent.toFixed(0)}%`}
                  >
                    <div className="instances-left-item-resourcebar">
                      <span
                        className="instances-left-item-resourcebar-fill"
                        style={{ width: `${Math.min(100, Math.max(2, row.memoryPercent))}%` }}
                      />
                    </div>
                  </div>
                </div>
              </ActionSurface>
            );
          })
        )}
      </div>
    </div>
  );
}
