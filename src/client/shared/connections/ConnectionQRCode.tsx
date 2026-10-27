import { QRCode } from '@keeco/components/basic';
import logoMarkUrl from '../assets/logo-mark.png';
import './ConnectionQRCode.css';

/** The connection payload stays intact; the mark only occupies a small corrected area. */
export function ConnectionQRCode({ value, size = 256 }: { value: string; size?: number }) {
  const bytes = new TextEncoder().encode(value).length;
  const errorLevel = bytes <= 512 ? 'H' : bytes <= 2300 ? 'M' : 'L';
  return (
    <QRCode
      className="connection-qr"
      value={value}
      size={size}
      type="svg"
      errorLevel={errorLevel}
      icon={errorLevel === 'L' ? undefined : logoMarkUrl}
      iconSize={Math.round(size * (bytes <= 512 ? 0.14 : 0.09))}
      marginSize={4}
      color="#171717"
      bgColor="#ffffff"
      bordered={false}
    />
  );
}
