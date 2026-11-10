import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import { PersonalFilesBrowser } from './PersonalFilesBrowser';
import './CompactFilesBrowser.css';

export function CompactFilesBrowser({
  signedIn,
  section,
  scopeContent,
  navigation,
  onLocationChange
}: {
  signedIn: boolean;
  section: 'self' | 'tenant' | 'results';
  scopeContent?: ReactNode;
  navigation: ReactNode;
  onLocationChange?: (href: string) => void;
}) {
  useInterfaceLanguage();
  return (
    <div className="os-files-body">
      {navigation}
      <div className="os-files-section-content compact-files-content">
        {!signedIn ? (
          <p>{interfaceCopy('登录后查看你的文件与资料')}</p>
        ) : section === 'self' ? (
          <PersonalFilesBrowser compact onLocationChange={onLocationChange} />
        ) : (
          scopeContent
        )}
      </div>
    </div>
  );
}
