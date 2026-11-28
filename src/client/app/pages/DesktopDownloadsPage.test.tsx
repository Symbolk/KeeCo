import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DesktopDownloadsPage from './DesktopDownloadsPage';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  downloadPublisherPath,
  desktopDownloadRoot as rootFor
} from '@keeco/contracts/download-publisher';
import { parseDesktopDownloads as parse } from '../../shared/host/desktopDownloads';

const publisher = {
  origin: 'https://publisher.invalid',
  channel: 'beta' as const,
  mobilePlatforms: ['android', 'ios'] as ('android' | 'ios')[]
};
const desktopDownloadRoot = rootFor(publisher);
const parseDesktopDownloads = (value: unknown) => parse(value, publisher);
function stubCatalog(
  fetcher: (url: RequestInfo | URL, options?: RequestInit) => unknown,
  mobileLinks = {}
) {
  vi.stubGlobal('fetch', (url: RequestInfo | URL, options?: RequestInit) =>
    url === downloadPublisherPath
      ? Promise.resolve({
          ok: true,
          json: async () => ({ publisher: { ...publisher, ...mobileLinks } })
        })
      : fetcher(url, options)
  );
}
afterEach(() => vi.unstubAllGlobals());
it('keeps the download route and catalog available inside desktop', async () => {
  vi.stubGlobal('keecoHost', { version: 1, getStatus: vi.fn(), onStatus: vi.fn() });
  const fetcher = vi.fn(async () => ({ ok: true, text: async () => JSON.stringify(catalog) }));
  stubCatalog(fetcher);
  render(
    <MemoryRouter initialEntries={['/download']}>
      <Routes>
        <Route path="/download" element={<DesktopDownloadsPage />} />
        <Route path="/settings" element={<p>更新设置</p>} />
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByRole('button', { name: 'macOS 客户端' })).toBeTruthy();
  expect(screen.queryByText('更新设置')).toBeNull();
  expect(fetcher).toHaveBeenCalledOnce();
});
const catalog = {
  schemaVersion: 1,
  downloads: [
    {
      platform: 'darwin',
      arch: 'arm64',
      version: '0.1.0-beta.3',
      url: `${desktopDownloadRoot}v0.1.0-beta.3/KeeCo-0.1.0-beta.3-mac-arm64.dmg`,
      bytes: 2048,
      sha256: 'a'.repeat(64),
      acceptance: 'macOS 安装验收待完成'
    }
  ]
};

it('shows platform titles and direct installer links', async () => {
  vi.stubGlobal('keecoHost', undefined);
  const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true,
    text: async () => JSON.stringify(catalog)
  }));
  stubCatalog(fetcher);
  render(<DesktopDownloadsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'macOS 客户端' }));
  expect(screen.getByRole('link', { name: 'Apple 芯片' }).getAttribute('href')).toBe(
    catalog.downloads[0]!.url
  );
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', cache: 'no-store' });
});

it.each([
  {
    platform: 'iPhone',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15',
    maxTouchPoints: 5,
    isDesktopMac: false
  },
  {
    platform: 'iPad in desktop mode',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
    maxTouchPoints: 5,
    isDesktopMac: false
  },
  {
    platform: 'Mac',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
    maxTouchPoints: 0,
    isDesktopMac: true
  }
])('badges the current desktop platform on $platform', async (entry) => {
  vi.stubGlobal('navigator', {
    userAgent: entry.userAgent,
    maxTouchPoints: entry.maxTouchPoints
  });
  stubCatalog(vi.fn(async () => ({ ok: true, text: async () => JSON.stringify(catalog) })));
  render(<DesktopDownloadsPage />);

  await screen.findByRole('button', { name: 'macOS 客户端' });
  expect(Boolean(screen.queryByText('当前平台'))).toBe(entry.isDesktopMac);
});

it('shows a retry and stable download directory on network failure', async () => {
  vi.stubGlobal('keecoHost', undefined);
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ok: true, text: async () => JSON.stringify(catalog) });
  stubCatalog(fetcher);
  render(<DesktopDownloadsPage />);
  expect((await screen.findByRole('link', { name: '下载目录' })).getAttribute('href')).toBe(
    desktopDownloadRoot
  );
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  fireEvent.click(await screen.findByRole('button', { name: 'macOS 客户端' }));
  await waitFor(() => expect(screen.getByRole('link', { name: 'Apple 芯片' })).toBeTruthy());
});

it('rejects executable links outside the public release host and duplicate targets', () => {
  const entry = catalog.downloads[0]!;
  expect(() =>
    parseDesktopDownloads({ ...catalog, downloads: [{ ...entry, url: 'javascript:alert(1)' }] })
  ).toThrow();
  expect(() =>
    parseDesktopDownloads({
      ...catalog,
      downloads: [{ ...entry, url: 'https://other.test/a.dmg' }]
    })
  ).toThrow();
  expect(() => parseDesktopDownloads({ ...catalog, downloads: [entry, entry] })).toThrow();
});

it('links mobile QR codes directly to the APK and TestFlight even when the desktop catalog fails', async () => {
  const androidApkPath = '/downloads/mobile/android/v1/KeeCo.apk';
  const iosTestFlightUrl = 'https://testflight.apple.com/join/AbC12d34';
  stubCatalog(vi.fn().mockRejectedValue(new Error('offline')), {
    androidApkPath,
    iosTestFlightUrl
  });
  render(<DesktopDownloadsPage />);
  await screen.findByRole('alert');
  for (const [label, url] of [
    ['扫码下载 APK', publisher.origin + androidApkPath],
    ['扫码加入 TestFlight', iosTestFlightUrl]
  ] as const) {
    const link = screen.getByRole('link', { name: label });
    expect(link.getAttribute('href')).toBe(url);
    expect(link.querySelector('svg, canvas')).toBeTruthy();
  }
});

it('keeps installation notes available without advertising a download QR when no direct target exists', async () => {
  stubCatalog(vi.fn(async () => ({ ok: true, text: async () => JSON.stringify(catalog) })));
  render(<DesktopDownloadsPage />);
  const links = await screen.findAllByRole('link', { name: '安装说明' });
  expect(links.map((link) => link.getAttribute('href'))).toEqual(
    publisher.mobilePlatforms.map((platform) => `${publisher.origin}/downloads/mobile/${platform}/`)
  );
  expect(screen.queryByRole('link', { name: /扫码/ })).toBeNull();
});

it('opens architecture choices with hover or keyboard and exposes unavailable platforms honestly', async () => {
  stubCatalog(vi.fn(async () => ({ ok: true, text: async () => JSON.stringify(catalog) })));
  render(<DesktopDownloadsPage />);
  const mac = await screen.findByRole('button', { name: 'macOS 客户端' });
  const card = mac.closest('.desktop-downloads-card')!;
  fireEvent.mouseEnter(card);
  expect(screen.getByRole('link', { name: 'Apple 芯片' })).toBeTruthy();
  fireEvent.mouseLeave(card);
  expect(screen.queryByRole('link', { name: 'Apple 芯片' })).toBeNull();
  fireEvent.focus(mac);
  expect(screen.getByRole('link', { name: 'Apple 芯片' })).toBeTruthy();
  fireEvent.keyDown(mac, { key: 'Escape' });
  expect(mac.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Linux 客户端' }));
  expect(
    screen.getByRole('button', { name: 'Linux 客户端' }).closest('.desktop-downloads-card')
      ?.textContent
  ).toContain('暂未提供');
});

it('shows an unavailable state without requesting a catalog or rendering links when unconfigured', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ publisher: null }) });
  vi.stubGlobal('fetch', fetcher);
  render(<DesktopDownloadsPage />);
  await screen.findByText('暂无可下载版本');
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[0]).toBe(downloadPublisherPath);
  expect(screen.queryByRole('link')).toBeNull();
});
