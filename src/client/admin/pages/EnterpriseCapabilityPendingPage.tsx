import { ContentState } from '@keeco/components/basic';
import { Link } from 'react-router-dom';
import './EnterpriseCapabilityPendingPage.css';

export const enterpriseCapabilities = {
  'platform-audit': {
    name: '平台审计',
    requirement: '追溯平台管理操作、操作者、影响范围与执行结果。',
    status: '审计记录查询尚未接通，当前无法判断是否存在记录。'
  },
  'tenant-audit': {
    name: '操作审计',
    requirement: '查询当前租户的管理操作，按时间、操作者和资源追溯变更。',
    status: '审计记录查询尚未接通，当前无法判断是否存在记录。'
  },
  'default-password': {
    name: '默认初始密码',
    requirement: '管理企业账号开户和初始凭据交付策略。',
    status: '策略读取、保存与账号创建流程尚未接通，当前无法查看或修改实际生效的策略。'
  },
  'exchange-rates': {
    name: '汇率管理',
    requirement: '管理多币种成本换算所需的汇率来源、生效时间与历史版本。',
    status: '汇率查询与同步尚未接通，当前无法查看或修改实际采用的汇率。'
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

export function PendingCapabilityContent({
  name,
  requirement,
  status
}: {
  name: string;
  requirement: string;
  status: string;
}) {
  return (
    <ContentState
      layout="fill"
      title={`${name} · 尚未接通`}
      description={
        <>
          <p>{requirement}</p>
          <p>{status}</p>
        </>
      }
      actions={<Link to="/">返回首页</Link>}
    />
  );
}
