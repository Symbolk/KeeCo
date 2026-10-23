import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
/** Preserve the original mascot pixels; CSS masks the white canvas at render time. */
export function CollaborationHomeCompanion() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <span className="collaboration-home-companion" aria-hidden="true">
      <img
        src="/collaboration/keeco-companion-v2.png"
        width="160"
        height="160"
        alt=""
        draggable={false}
      />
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
