import { QRCode } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { downloadPlatformNames } from './DownloadPlatformIcon';

export function MobileDownloadCode({
  platform,
  url,
  size,
  menuItem = false
}: {
  platform: 'android' | 'ios';
  url: string;
  size: number;
  menuItem?: boolean;
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="mobile-download-code"
      role={menuItem ? 'menuitem' : undefined}
      aria-label={interfaceCopy('{{v0}} 下载二维码', { v0: downloadPlatformNames[platform] })}
    >
      <QRCode value={url} size={size} />
    </a>
  );
}
