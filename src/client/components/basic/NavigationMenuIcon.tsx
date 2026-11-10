/** Three left-aligned strokes taper into a slanted triangular menu. */
export function NavigationMenuIcon({
  size = 22,
  mirrored = false
}: {
  size?: number;
  mirrored?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M4 6h16M4 12h10M4 18h4"
        transform={mirrored ? 'translate(24 0) scale(-1 1)' : undefined}
      />
    </svg>
  );
}
