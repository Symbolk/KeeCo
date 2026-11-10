import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
/**
 * 「实例与容器」页面 —— 双面板 Master-Detail 重设计版。
 * 左：实例列表（搜索/状态筛选）；右：选中实例的容器 + 监控（3 图，可放大）+ 事件/审计。
 * 中枢管理台（scope=platform）与租户视角（scope=tenant）共用，数据源仅前端。
 *
 * 数据：GET /api/{center|tenant}/v1/ops/instances-runtime（OpsInstancesRuntimePage）
 * 监控：直连同源 /prometheus/api/v1/query_range（node-exporter 整机维度）
 */
import { App, Checkbox, Form, Input, Modal } from '@keeco/components/basic';
import { useMemo, useState } from 'react';
import type {
  ObservabilityScope,
  OpsActionRequest,
  OpsInstanceRow,
  OpsPayload
} from '@keeco/shared/api';
import { useOpsInstancesRuntime, useRecordOpsRuntimeEventAction } from '@keeco/shared/hooks';
import { ProPageContainer } from '@keeco/components/advanced';
import { InstanceDetailPanel, type InstanceAction } from './InstanceDetailPanel';
import { InstanceListPanel } from './InstanceListPanel';
import './InstancesRuntimePage.css';

interface InstanceQueryForm {
  keyword: string;
  tab: string;
}

const DEFAULT_INSTANCE_FILTERS: InstanceQueryForm = { keyword: '', tab: '' };

function filterInstanceRows(instances: OpsInstanceRow[], filters: InstanceQueryForm) {
  const search = filters.keyword?.trim().toLowerCase();
  const tab = filters.tab ?? '';
  return instances.filter((item) => {
    if (tab === 'running' && item.observedState !== 'running') return false;
    if (tab === 'queued' && item.scheduleStatus !== 'queued') return false;
    if (
      tab === 'abnormal' &&
      !['failed', 'unhealthy', 'missing', 'degraded'].includes(item.observedState)
    ) {
      return false;
    }
    if (tab === 'alert' && !item.alertKey) return false;
    if (search) {
      const haystack = [
        item.id,
        item.agentName,
        item.tenantName,
        item.tenantId,
        item.ownerLabel,
        item.image
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

interface OpsActionState {
  title: string;
  action: string;
  resourceId?: string;
  dangerous?: boolean;
  payload?: OpsPayload;
}

/** 操作确认弹窗（终端/导出日志/强制停止，危险操作要求填写原因+确认）。 */
function OpsActionModal({
  state,
  loading,
  onCancel,
  onSubmit
}: {
  state: OpsActionState | null;
  loading: boolean;
  onCancel: () => void;
  onSubmit: (body: OpsActionRequest) => void;
}) {
  const pageDraft = useManagementFormDraft(Boolean(state), loading);
  const [form] = Form.useForm<{ reason?: string; acknowledged?: boolean }>();
  return (
    <Modal
      title={state?.title}
      open={Boolean(state)}
      okText="提交"
      cancelText="取消"
      confirmLoading={loading}
      okButtonProps={{ danger: state?.dangerous }}
      onCancel={onCancel}
      onOk={() => {
        form.validateFields().then((values) => {
          if (!state) return;
          onSubmit({
            action: state.action,
            resourceId: state.resourceId,
            reason: values.reason,
            acknowledged: values.acknowledged,
            payload: state.payload
          });
        });
      }}
      afterOpenChange={(open) => {
        if (open) form.resetFields();
      }}
    >
      <Form form={form} onValuesChange={pageDraft.changed} layout="vertical">
        <Form.Item
          name="reason"
          label="原因"
          rules={state?.dangerous ? [{ required: true, message: '请输入操作原因' }] : undefined}
        >
          <Input.TextArea rows={3} />
        </Form.Item>
        {state?.dangerous ? (
          <Form.Item
            name="acknowledged"
            valuePropName="checked"
            rules={[
              {
                validator: (_, value) =>
                  value === true ? Promise.resolve() : Promise.reject(new Error('请确认操作影响'))
              }
            ]}
          >
            <Checkbox>我已了解该操作的影响并确认继续</Checkbox>
          </Form.Item>
        ) : null}
      </Form>
    </Modal>
  );
}

export function InstancesRuntimePage({ scope }: { scope: ObservabilityScope }) {
  const { message } = App.useApp();
  const query = useOpsInstancesRuntime(scope);
  const action = useRecordOpsRuntimeEventAction(scope, {
    onSuccess: (result) => {
      message.success(result.expiresAt ? `已记录，权限到期 ${result.expiresAt}` : '操作已记录');
    }
  });

  const [filters, setFilters] = useState<InstanceQueryForm>(DEFAULT_INSTANCE_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionState, setActionState] = useState<OpsActionState | null>(null);

  const runtimeTabs = query.data?.runtimeTabs ?? [];
  const allInstances = query.data?.instances ?? [];
  const filteredRows = useMemo(
    () => filterInstanceRows(allInstances, filters),
    [allInstances, filters]
  );

  const selected = useMemo(
    () => allInstances.find((item) => item.id === selectedId) ?? null,
    [allInstances, selectedId]
  );

  const handleAction = (item: InstanceAction) => {
    const map: Record<InstanceAction['kind'], OpsActionState> = {
      terminal: {
        title: '申请终端访问',
        action: 'terminalAccess',
        resourceId: selected?.id,
        dangerous: true
      },
      logs: {
        title: '导出实例日志',
        action: 'exportLogs',
        resourceId: selected?.id
      },
      forceStop: {
        title: '强制停止实例',
        action: 'forceStop',
        resourceId: selected?.id,
        dangerous: true
      }
    };
    const next = map[item.kind];
    setActionState(next);
  };

  return (
    <ProPageContainer
      surface="admin"
      className="ops-instances-runtime-page ops-instances-runtime-page-master"
    >
      <div className="instances-master">
        <InstanceListPanel
          rows={filteredRows}
          tabs={runtimeTabs}
          keyword={filters.keyword}
          tab={filters.tab}
          onSearch={(keyword) => setFilters((prev) => ({ ...prev, keyword }))}
          onTabChange={(tab) => setFilters((prev) => ({ ...prev, tab }))}
          selectedId={selectedId}
          onSelect={(row) => setSelectedId(row.id)}
        />
        <InstanceDetailPanel
          instance={selected}
          events={query.data?.events ?? []}
          auditTrail={query.data?.auditTrail ?? []}
          onAction={handleAction}
        />
      </div>
      <OpsActionModal
        state={actionState}
        loading={action.isPending}
        onCancel={() => setActionState(null)}
        onSubmit={(body) => {
          action.mutate(body);
          setActionState(null);
        }}
      />
    </ProPageContainer>
  );
}
