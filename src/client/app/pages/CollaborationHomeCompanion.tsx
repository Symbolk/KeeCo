import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { CompanionAvatar } from '../companion/CompanionAvatar';
export function CollaborationHomeCompanion() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span className="collaboration-home-companion" aria-hidden="true">
      <CompanionAvatar />
    </span>
  );
}

export function CollaborationSignature({ className = '' }: { className?: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span
      className={`collaboration-brand-signature ${className}`}
      role="img"
      aria-label={interfaceCopy('一起，共赴山海')}
    />
  );
}
