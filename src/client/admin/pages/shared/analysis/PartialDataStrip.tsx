import { Alert, Button } from '@keeco/components/basic';
import type { ApiError } from '@keeco/shared/api';

export function PartialDataStrip({
  usageError,
  observabilityError,
  onRetryUsage,
  onRetryObservability
}: {
  usageError: ApiError | null;
  observabilityError: ApiError | null;
  onRetryUsage: () => void;
  onRetryObservability: () => void;
}) {
  if (!usageError && !observabilityError) return null;

  const parts: string[] = [];
  if (observabilityError) {
    parts.push(
      observabilityError.status === 503
        ? '可观测/Prometheus 暂不可用，健康与容量指标已降级展示'
        : `可观测数据：${observabilityError.message}`
    );
  }
  if (usageError) {
    parts.push(
      usageError.status === 503
        ? '用量计量暂不可用，趋势与构成将为空'
        : `用量数据：${usageError.message}`
    );
  }

  return (
    <Alert
      showIcon
      type="warning"
      style={{ marginBottom: 16 }}
      title="部分聚合数据暂不可用"
      description={parts.join('；')}
      action={
        <Button
          size="small"
          onClick={() => {
            if (observabilityError) onRetryObservability();
            if (usageError) onRetryUsage();
          }}
        >
          重试
        </Button>
      }
    />
  );
}
