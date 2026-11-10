import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Building2, ShieldCheck } from 'lucide-react';
import './EnterpriseResourceMark.css';

/** Provenance and configured security rules are independent facts, never implied by each other. */
export function EnterpriseResourceMark({
  enterprise = true,
  securityConfigured = false
}: {
  enterprise?: boolean;
  securityConfigured?: boolean;
}) {
  useInterfaceLanguage();
  if (!enterprise && !securityConfigured) return null;
  const label = [
    enterprise && interfaceCopy('企业资源'),
    securityConfigured && interfaceCopy('已设置安全规则')
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span className="enterprise-resource-mark" role="img" aria-label={label} title={label}>
      {enterprise && <Building2 size={14} aria-hidden />}
      {securityConfigured && <ShieldCheck size={14} aria-hidden />}
    </span>
  );
}
