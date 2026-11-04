import { QRCode } from '@keeco/components/basic';

/** The connection payload stays intact; the mark only occupies a small corrected area. */
export function ConnectionQRCode({ value, size = 256 }: { value: string; size?: number }) {
  return <QRCode value={value} size={size} />;
}
