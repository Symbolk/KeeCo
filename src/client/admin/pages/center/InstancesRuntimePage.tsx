import { useState } from 'react';
import { usePlatformServiceMonitor } from '@keeco/shared/hooks';
import {
  Alert,
  ListItemButton,
  Button,
  Card,
  Descriptions,
  Skeleton,
  Typography
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import './PlatformResources.css';

export default function CenterInstancesRuntimePage() {
  const query = usePlatformServiceMonitor();
  const [selected, setSelected] = useState('host');
  const denied = query.error?.status === 401 || query.error?.status === 403;
  const data = denied ? undefined : query.data;
  const service = data?.services.find((s) => s.id === selected) ?? data?.services[0];
  const refresh = (
    <Button loading={query.isFetching} onClick={() => void query.refetch()}>
      刷新
    </Button>
  );
  return (
    <ProPageContainer surface="admin">
      <div className="keeco-resource-stack">
        {query.error && (
          <Alert
            type="error"
            showIcon
            title={denied ? '无权查看服务信息' : '服务信息读取失败'}
            description={query.error.message}
            action={!data && refresh}
          />
        )}
        {query.isPending && <Skeleton active />}
        {data && (
          <>
            <div className="keeco-resource-toolbar">
              <strong>节点 · {data.node.name}</strong>
              <div>
                更新于 {new Date(data.generatedAt).toLocaleString()} {refresh}
              </div>
            </div>
            <div className="keeco-resource-services">
              <Card size="small" title="服务清单">
                <div className="keeco-resource-stack">
                  {data.services.map((item) => (
                    <ListItemButton
                      key={item.id}
                      variant="card"
                      className="keeco-service-choice"
                      aria-pressed={service?.id === item.id}
                      onClick={() => setSelected(item.id)}
                    >
                      <strong>{item.name}</strong>
                      <span>
                        {item.type} · {item.status === 'healthy' ? '可达' : '异常'}
                      </span>
                    </ListItemButton>
                  ))}
                </div>
              </Card>
              {service && (
                <div className="keeco-resource-stack">
                  <Card title={service.name + ' · 元数据'} size="small">
                    <Descriptions
                      size="small"
                      column={{ xs: 1, md: 2 }}
                      items={Object.entries(service.fields).map(([label, value]) => ({
                        key: label,
                        label,
                        children: value
                      }))}
                    />
                  </Card>
                  <Card size="small" title="监控指标">
                    <Typography.Text type="secondary">{data.monitoring.reason}</Typography.Text>
                  </Card>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </ProPageContainer>
  );
}
