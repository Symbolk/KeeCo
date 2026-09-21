/** Preserve the original mascot pixels; CSS masks the white canvas at render time. */
export function CollaborationHomeCompanion() {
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
  return (
    <span
      className={`collaboration-brand-signature ${className}`}
      role="img"
      aria-label="和 AI 一起，把工作做得更好"
    />
  );
}
