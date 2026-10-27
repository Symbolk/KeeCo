import './CompanionAvatar.css';

/** Shared cutout with the original brand artwork, never a generated approximation of the logo. */
export function CompanionAvatar() {
  return (
    <span className="companion-avatar" aria-hidden="true">
      <img
        className="companion-avatar-image"
        src="/companion/koala-v1.png"
        alt=""
        draggable={false}
      />
      <img className="companion-avatar-badge" src="/logo-mark.svg" alt="" draggable={false} />
    </span>
  );
}
