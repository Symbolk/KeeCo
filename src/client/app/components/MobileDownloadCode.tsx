import { Button, QRCode } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { downloadPlatformNames } from './DownloadPlatformIcon';

export function MobileDownloadCode({
  platform,
  url,
  size
}: {
  platform: 'android' | 'ios';
  url: string;
  size: number;
}) {
  return (
    <Button
      inline
      href={url}
      target="_blank"
      rel="noreferrer"
      className="mobile-download-code"
      role="menuitem"
      aria-label={interfaceCopy('{{v0}} 下载二维码', { v0: downloadPlatformNames[platform] })}
    >
      <QRCode value={url} size={size} />
    </Button>
  );
}
