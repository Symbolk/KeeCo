import { ContentState } from '@keeco/components/basic';
import { Link } from 'react-router-dom';

export const enterpriseCapabilities = {
  'platform-audit': {
    name: '平台审计',
    status: '当前无法查询审计记录。'
  },
  'tenant-audit': {
    name: '操作审计',
    status: '当前无法查询审计记录。'
  },
  'default-password': {
    name: '默认初始密码',
    status: '当前无法查看或修改初始密码策略。'
  },
  'exchange-rates': {
    name: '汇率管理',
    status: '当前无法查询或同步汇率。'
  }
} as const;

// Retain required enterprise entry points without treating stub responses as business data.
export default function EnterpriseCapabilityPendingPage({
  capability
}: {
  capability: keyof typeof enterpriseCapabilities;
}) {
  return <PendingCapabilityContent {...enterpriseCapabilities[capability]} />;
}

export function PendingCapabilityContent({ name, status }: { name: string; status: string }) {
  return (
    <ContentState
      layout="fill"
      title={`${name}暂不可用`}
      description={status}
      actions={<Link to="/">返回首页</Link>}
    />
  );
}
