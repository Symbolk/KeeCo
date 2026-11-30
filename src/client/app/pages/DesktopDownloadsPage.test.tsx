import { fireEvent, render, screen, within } from '@testing-library/react';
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
  androidApkPath: '/downloads/mobile/android/v1.2.3/KeeCo-1.2.3-android.apk',
  iosTestFlightUrl: 'https://testflight.apple.com/join/Test1234',
  mobilePlatforms: ['android', 'ios'] as ('android' | 'ios')[]
};
const desktopDownloadRoot = rootFor(publisher);
const parseDesktopDownloads = (value: unknown) => parse(value, publisher);
function stubCatalog(fetcher: (url: RequestInfo | URL, options?: RequestInit) => unknown) {
  vi.stubGlobal('fetch', (url: RequestInfo | URL, options?: RequestInit) =>
    url === downloadPublisherPath
      ? Promise.resolve({ ok: true, json: async () => ({ publisher }) })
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
  expect(await screen.findByRole('heading', { name: 'macOS 客户端' })).toBeTruthy();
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
  expect(
    (await screen.findByRole('link', { name: '下载 macOS Apple 芯片' })).getAttribute('href')
  ).toBe(catalog.downloads[0]!.url);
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

  await screen.findByRole('heading', { name: 'macOS 客户端' });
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
  expect(await screen.findByRole('link', { name: '下载 macOS Apple 芯片' })).toBeTruthy();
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

it('keeps direct APK and TestFlight QR links available when the desktop catalog fails', async () => {
  vi.stubGlobal('keecoHost', undefined);
  stubCatalog(vi.fn().mockRejectedValue(new Error('offline')));
  render(<DesktopDownloadsPage />);
  await screen.findByRole('alert');
  for (const platform of ['Android', 'iOS']) {
    const code = screen.getByRole('group', { name: platform + ' 下载二维码' });
    expect(code.querySelector('.keeco-qr')).toBeTruthy();
    expect(code.closest('a')).toBeNull();
    expect(code.textContent).toBe('');
  }
  expect(within(screen.getByLabelText('手机客户端下载')).queryByRole('link')).toBeNull();
});

it('shows unavailable platforms without a QR code when a publisher only lists release pages', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      url === downloadPublisherPath
        ? Response.json({
            publisher: {
              origin: publisher.origin,
              channel: 'beta',
              mobilePlatforms: ['android', 'ios']
            }
          })
        : Response.json(catalog)
    )
  );
  render(<DesktopDownloadsPage />);
  const mobile = within(await screen.findByLabelText('手机客户端下载'));
  expect(mobile.getAllByText('暂未提供')).toHaveLength(2);
  expect(mobile.queryByRole('link')).toBeNull();
  expect(screen.getByRole('heading', { name: 'macOS 客户端' })).toBeTruthy();
});

it('shows unavailable desktop platforms without a download action', async () => {
  stubCatalog(vi.fn(async () => ({ ok: true, text: async () => JSON.stringify(catalog) })));
  render(<DesktopDownloadsPage />);
  const linux = (await screen.findByRole('heading', { name: 'Linux 客户端' })).closest('article')!;
  expect(within(linux).getByText('暂未提供')).toBeTruthy();
  expect(within(linux).queryByRole('link')).toBeNull();
  expect(within(linux).queryByRole('button')).toBeNull();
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
