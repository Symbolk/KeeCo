import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useId, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { Button, ContentState, QRCode } from '@keeco/components/basic';
import { desktopDownloadRoot } from '@keeco/contracts/download-publisher';
import { useApplicationDownloads } from '../../shared/host/useApplicationDownloads';
import { mobileReleaseUrl, type DesktopDownload } from '../../shared/host/desktopDownloads';
import {
  downloadArchLabel,
  DownloadPlatformIcon,
  downloadPlatformNames
} from '../components/DownloadPlatformIcon';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import './DesktopDownloadsPage.css';

export default function DesktopDownloadsPage() {
  const settingsLayout = useSettingsLayout();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { publisher, downloads, loading, failed, retry } = useApplicationDownloads(true);

  return (
    <section className="desktop-downloads" aria-label={interfaceCopy('下载应用')}>
      {!settingsLayout && (
        <header>
          <h1>{interfaceCopy('下载应用')}</h1>
        </header>
      )}
      {loading ? (
        <ContentState busy title={interfaceCopy('正在获取可用版本…')} />
      ) : failed ? (
        <ContentState
          tone="error"
          title={interfaceCopy('暂时无法获取下载链接。')}
          actions={
            <>
              <Button onClick={retry}>{interfaceCopy('重试')}</Button>
              {publisher && (
                <a href={desktopDownloadRoot(publisher)} target="_blank" rel="noreferrer">
                  {interfaceCopy('下载目录')}
                </a>
              )}
            </>
          }
        />
      ) : !publisher || downloads.length === 0 ? (
        <ContentState
          title={interfaceCopy('暂无可下载版本')}
          description={interfaceCopy('你可以继续使用当前应用，安装包发布后会显示在这里。')}
        />
      ) : (
        <div className="desktop-downloads-list">
          {(['win32', 'darwin', 'linux'] as const).map((platform) => (
            <PlatformDownloadCard
              key={platform}
              platform={platform}
              downloads={downloads.filter((item) => item.platform === platform)}
            />
          ))}
        </div>
      )}
      {publisher && publisher.mobilePlatforms.length > 0 && (
        <div className="mobile-downloads-list" aria-label={interfaceCopy('手机客户端下载')}>
          {publisher.mobilePlatforms.map((platform) => {
            const title = downloadPlatformNames[platform];
            const url = mobileReleaseUrl(publisher, platform);
            return (
              <article className="mobile-downloads-card" key={platform}>
                <DownloadPlatformIcon platform={platform} className="desktop-downloads-icon" />
                <h2>
                  {title}
                  {interfaceCopy(' 客户端')}
                </h2>
                <span className="desktop-downloads-unavailable">
                  {interfaceCopy('测试版与安装说明')}
                </span>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={interfaceCopy('{{v0}} 发布页', { v0: title })}
                >
                  <QRCode value={url} size={132} />
                </a>
                <p>{interfaceCopy('扫码查看发布状态')}</p>
                <a className="mobile-downloads-link" href={url} target="_blank" rel="noreferrer">
                  {interfaceCopy('在手机上查看')}
                </a>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function PlatformDownloadCard({
  platform,
  downloads
}: {
  platform: 'win32' | 'darwin' | 'linux';
  downloads: DesktopDownload[];
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const optionsId = useId();
  const title = downloadPlatformNames[platform];
  return (
    <div
      className={`desktop-downloads-card${open ? ' is-open' : ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) setOpen(false);
      }}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.currentTarget.querySelector('button')?.focus();
          setOpen(false);
        }
      }}
    >
      <Button
        className="desktop-downloads-face"
        htmlType="button"
        aria-expanded={open}
        aria-controls={optionsId}
        onClick={() => setOpen(true)}
      >
        <DownloadPlatformIcon platform={platform} className="desktop-downloads-icon" />
        <span>
          {title}
          {interfaceCopy(' 客户端')}
        </span>
      </Button>
      <div className="desktop-downloads-options" id={optionsId} hidden={!open}>
        <span className="desktop-downloads-platform">{title}</span>
        {downloads.length ? (
          downloads.map((item) => (
            <a
              key={item.arch}
              className="desktop-downloads-link"
              href={item.url}
              target="_blank"
              rel="noreferrer"
            >
              {platform === 'win32' ? `${title} ` : ''}
              {downloadArchLabel(item)}
              <ArrowDown size={14} aria-hidden />
            </a>
          ))
        ) : (
          <span className="desktop-downloads-unavailable">{interfaceCopy('暂未提供')}</span>
        )}
      </div>
    </div>
  );
}
