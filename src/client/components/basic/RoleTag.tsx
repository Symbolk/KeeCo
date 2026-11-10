import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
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
  get system_admin() {
    return interfaceCopy('系统管理员');
  },
  get platform_operator() {
    return interfaceCopy('平台运营');
  },
  get license_admin() {
    return interfaceCopy('授权管理员');
  },
  get platform_auditor() {
    return interfaceCopy('平台审计员');
  },
  get tenant_admin() {
    return interfaceCopy('租户管理员');
  },
  get api_admin() {
    return interfaceCopy('API 管理员');
  },
  get model_admin() {
    return interfaceCopy('模型管理员');
  },
  get usage_admin() {
    return interfaceCopy('用量管理员');
  },
  get team_owner() {
    return interfaceCopy('团队负责人');
  },
  get member() {
    return interfaceCopy('成员');
  }
};

export function RoleTag({ value, plain = false }: { value: RoleCode; plain?: boolean }) {
  useInterfaceLanguage();
  const { t } = useTranslation();
  const key = `roles.${value}`;
  const label = t(key, { defaultValue: fallbackRoleLabel[value] ?? interfaceCopy('未知角色') });
  return plain ? <>{label}</> : <Tag color={roleColor[value] ?? 'default'}>{label}</Tag>;
}
