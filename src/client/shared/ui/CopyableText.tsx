import { Typography } from 'antd';
import type { CSSProperties, ReactNode } from 'react';

const { Text } = Typography;

export interface CopyableTextProps {
  value?: string | number | null;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  code?: boolean;
  ellipsis?: boolean;
  strong?: boolean;
  type?: 'secondary' | 'success' | 'warning' | 'danger';
  fallback?: ReactNode;
}

export function CopyableText({
  value,
  children,
  className,
  style,
  code,
  ellipsis,
  strong,
  type,
  fallback = '-'
}: CopyableTextProps) {
  const copyText = value === null || value === undefined ? '' : String(value);
  if (!copyText) return <>{fallback}</>;

  return (
    <Text
      className={['tm-copyable-text', className].filter(Boolean).join(' ')}
      code={code}
      copyable={{ text: copyText }}
      ellipsis={ellipsis}
      strong={strong}
      style={style}
      title={copyText}
      type={type}
    >
      {children ?? copyText}
    </Text>
  );
}
