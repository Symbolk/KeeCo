import { Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RoleCode } from '../../shared/domain';

const roleColor: Partial<Record<RoleCode, string>> = {
  system_admin: 'red',
  platform_operator: 'geekblue',
  license_admin: 'gold',
  platform_auditor: 'default',
  tenant_admin: 'blue',
  api_admin: 'cyan',
  model_admin: 'purple',
  usage_admin: 'volcano',
  team_owner: 'green',
  member: 'default'
};

const fallbackRoleLabel: Record<string, string> = {
  system_admin: '系统管理员',
  platform_operator: '平台运营',
  license_admin: '授权管理员',
  platform_auditor: '平台审计员',
  tenant_admin: '租户管理员',
  api_admin: 'API 管理员',
  model_admin: '模型管理员',
  usage_admin: '用量管理员',
  team_owner: '团队负责人',
  member: '成员'
};

export function RoleTag({ value }: { value: RoleCode }) {
  const { t } = useTranslation();
  const key = `roles.${value}`;
  const label = t(key);
  return (
    <Tag color={roleColor[value] ?? 'default'}>
      {label === key ? (fallbackRoleLabel[value] ?? '未知角色') : label}
    </Tag>
  );
}
