import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrandingProvider,
  brandingApi,
  defaultBrandingAsset,
  defaultBrandingProfile,
  profileToUpdateRequest,
  resolveBrandingAsset,
  useBranding,
  useManagedBrandingAsset
} from './branding';
import { setManagementCredentialActive } from './api/credentialAudience';

afterEach(() => {
  cleanup();
  setManagementCredentialActive(false);
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
  document.documentElement.style.removeProperty('--keeco-brand-theme-color');
});

describe('branding helpers', () => {
  it('uses the selected host and management credential for upload and preview; discards a stale read on switch', async () => {
    setManagementCredentialActive(true);
    const metadata = {
      slot: 'logo' as const,
      url: '/api/public/v1/branding/assets?slot=logo',
      revision: 1,
      contentType: 'image/png',
      byteSize: 3
    };
    const uploaded = new File(['png'], 'test.png', { type: 'image/png' });
    const previewResponse = () =>
      new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } });
    let finishDelayed!: (response: Response) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(metadata)))
      .mockResolvedValueOnce(previewResponse())
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishDelayed = resolve;
          })
      )
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(previewResponse());
    const createObjectURL = vi
      .fn()
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:last');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      }
    );
    vi.stubGlobal('fetch', fetchMock);
    await brandingApi.uploadAsset('logo', uploaded, 'first');
    expect(fetchMock.mock.calls[0]).toMatchObject([
      '/api/center/v1/branding/assets/upsert?hostId=first&slot=logo',
      {
        body: uploaded,
        credentials: 'include',
        headers: { 'X-KeeCo-Credential-Audience': 'management' }
      }
    ]);
    const { result, rerender, unmount } = renderHook(
      ({ hostId }) => useManagedBrandingAsset(hostId, 'logo', metadata),
      { initialProps: { hostId: 'first' } }
    );
    await waitFor(() => expect(result.current.src).toBe('blob:first'));
    expect(fetchMock.mock.calls[1]).toMatchObject([
      '/api/center/v1/branding/assets?hostId=first&slot=logo',
      { credentials: 'include', headers: { 'X-KeeCo-Credential-Audience': 'management' } }
    ]);
    rerender({ hostId: 'second' });
    expect(result.current).toMatchObject({ loading: true, src: '' });
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:first');
    await waitFor(() => expect(fetchMock.mock.calls[2]?.[0]).toContain('hostId=second'));
    rerender({ hostId: 'last' });
    await waitFor(() => expect(result.current.error).toBeTruthy());
    await act(async () => finishDelayed(previewResponse()));
    expect(result.current.src).toBe('');
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.src).toBe('blob:last'));
    expect(fetchMock.mock.calls[4]?.[0]).toContain('hostId=last');
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:last');
    expect(createObjectURL).toHaveBeenCalledTimes(2);
  });

  it('keeps persisted update fields separate from runtime metadata', () => {
    const request = profileToUpdateRequest({
      ...defaultBrandingProfile,
      productName: '企业产品',
      assets: {
        logo: {
          slot: 'logo',
          url: '/api/public/v1/branding/assets?slot=logo&v=2',
          contentType: 'image/png',
          byteSize: 12,
          revision: 2
        }
      }
    });

    expect(request.productName).toBe('企业产品');
    expect(request).not.toHaveProperty('assets');
    expect(request).not.toHaveProperty('revision');
    expect(request).not.toHaveProperty('profileKey');
  });

  it('uses compiled assets when an enterprise asset has not been uploaded', () => {
    expect(resolveBrandingAsset(defaultBrandingProfile, 'logo')).toBe(defaultBrandingAsset('logo'));
    expect(defaultBrandingAsset('logo_dark')).not.toBe(defaultBrandingAsset('logo'));
    expect(defaultBrandingAsset('logo_mark')).toContain('logo-mark');
    expect(defaultBrandingAsset('favicon')).toMatch(/^\/favicon\.ico\?v=[a-f0-9]{12}$/);
    expect(resolveBrandingAsset(defaultBrandingProfile, 'login_background')).toBe('');
  });

  it('keeps one favicon candidate and removes stale static type hints', async () => {
    document.head.innerHTML = `
      <link rel="icon" type="image/png" sizes="32x32" href="/first.png">
      <link rel="icon" type="image/png" sizes="192x192" href="/second.png">
      <link rel="shortcut icon" href="/legacy.ico">
      <link rel="apple-touch-icon" sizes="180x180" href="/touch.png">
    `;
    const profile = {
      ...defaultBrandingProfile,
      adminTitle: '企业管理台',
      themeColor: '#123456',
      assets: {
        favicon: {
          slot: 'favicon' as const,
          url: 'https://assets.example.com/favicon.ico',
          contentType: 'image/x-icon',
          byteSize: 24,
          revision: 2
        },
        logo_mark: {
          slot: 'logo_mark' as const,
          url: 'https://assets.example.com/touch.png',
          contentType: 'image/png',
          byteSize: 24,
          revision: 2
        }
      }
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(profile), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(BrandingProvider, { app: 'admin', children: createElement('div') }));

    await waitFor(() => expect(document.title).toBe('企业管理台'));
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/public/v1/branding'),
      expect.objectContaining({ cache: 'no-cache', method: 'GET' })
    );
    const icons = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]'));
    expect(icons).toHaveLength(1);
    expect(icons.every((icon) => icon.href === 'https://assets.example.com/favicon.ico')).toBe(
      true
    );
    expect(icons.every((icon) => !icon.hasAttribute('type') && !icon.hasAttribute('sizes'))).toBe(
      true
    );
    expect(document.querySelector('link[rel="shortcut icon"]')).toBeNull();
    expect(document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.href).toBe(
      'https://assets.example.com/touch.png'
    );
    expect(document.documentElement.style.getPropertyValue('--keeco-brand-theme-color')).toBe(
      '#123456'
    );
  });

  it('uses versioned metadata-only uploads and restores the same default URL after reset', async () => {
    const faviconUrl = defaultBrandingAsset('favicon');
    document.head.innerHTML = `<link rel="icon" href="${faviconUrl}">`;
    const initialIcon = document.querySelector('link[rel="icon"]');
    const profile = {
      ...defaultBrandingProfile,
      appTitle: '企业工作台',
      assets: {
        favicon: {
          slot: 'favicon' as const,
          contentType: 'image/png',
          byteSize: 24,
          revision: 7
        }
      }
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(profile), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(defaultBrandingProfile), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    let reload!: ReturnType<typeof useBranding>['reload'];
    function Probe() {
      reload = useBranding().reload;
      return null;
    }

    render(createElement(BrandingProvider, { app: 'app', children: createElement(Probe) }));

    await waitFor(() => expect(document.title).toBe('企业工作台'));
    expect(document.querySelector('link[rel="icon"]')).toBe(initialIcon);
    expect(initialIcon?.getAttribute('href')).toBe(
      '/api/public/v1/branding/assets?slot=favicon&v=7'
    );

    await act(async () => {
      await reload();
    });
    expect(document.title).toBe('KeeCo');
    expect(document.querySelectorAll('link[rel~="icon"]')).toHaveLength(1);
    expect(initialIcon?.getAttribute('href')).toBe(faviconUrl);
  });

  it('changes the asset URL when deletion and re-upload reuse a slot revision', () => {
    const profile = {
      ...defaultBrandingProfile,
      assets: {
        favicon: {
          slot: 'favicon' as const,
          contentType: 'image/png',
          byteSize: 24,
          revision: 1,
          updatedAt: '2026-09-29T00:00:00.000Z'
        }
      }
    };
    const originalUrl = resolveBrandingAsset(profile, 'favicon');
    const replacementUrl = resolveBrandingAsset(
      {
        ...profile,
        assets: { favicon: { ...profile.assets.favicon, updatedAt: '2026-09-30T00:00:00.000Z' } }
      },
      'favicon'
    );

    expect(replacementUrl).not.toBe(originalUrl);
    expect(new URL(replacementUrl, 'http://localhost').searchParams.get('v')).toBe(
      '1-2026-09-30T00:00:00.000Z'
    );
  });
});
