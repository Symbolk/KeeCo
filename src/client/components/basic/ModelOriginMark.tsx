import type { ModelOrigin } from '@keeco/contracts';
import { Building2, Cloud, Monitor, UserRound } from 'lucide-react';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ModelOriginMark.css';

/** Model configuration ownership. An unknown legacy personal origin stays unclassified. */
export function ModelOriginMark({
  origin,
  enterpriseProvided
}: {
  origin?: ModelOrigin;
  enterpriseProvided?: boolean;
}) {
  useInterfaceLanguage();
  const resolved = origin ?? (enterpriseProvided === true ? 'cloud-enterprise' : undefined);
  if (!resolved) return null;
  const label = interfaceCopy(
    {
      'local-personal': '本地个人模型',
      'cloud-enterprise': '云端企业模型',
      'cloud-personal': '云端个人模型'
    }[resolved]
  );
  return (
    <span
      className="model-origin-mark"
      data-model-origin={resolved}
      role="img"
      aria-label={label}
      title={label}
    >
      {resolved === 'local-personal' ? (
        <Monitor size={16} aria-hidden />
      ) : resolved === 'cloud-enterprise' ? (
        <Building2 size={16} aria-hidden />
      ) : (
        <>
          <Cloud size={16} aria-hidden />
          <UserRound className="model-origin-mark__person" size={9} aria-hidden />
        </>
      )}
    </span>
  );
}
