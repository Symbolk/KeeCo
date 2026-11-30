import { QRCode } from '@keeco/components/basic';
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
    <div
      className="mobile-download-code"
      role="group"
      aria-label={interfaceCopy('{{v0}} 下载二维码', { v0: downloadPlatformNames[platform] })}
    >
      <QRCode value={url} size={size} />
    </div>
  );
}
