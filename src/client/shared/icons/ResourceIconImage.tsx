import { useState, type ReactNode } from 'react';

/** Keep the existing resource mark when a declared image is unavailable. */
export function ResourceIconImage({
  src,
  size,
  children,
  className
}: {
  src?: string | undefined;
  size: number;
  children?: ReactNode;
  className?: string;
}) {
  const [failed, setFailed] = useState<string>();
  return src && src !== failed ? (
    <img
      src={src}
      width={size}
      height={size}
      style={{ objectFit: 'contain' }}
      alt=""
      className={className}
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  ) : (
    children
  );
}
