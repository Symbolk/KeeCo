import { cleanup, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrandingProvider,
  defaultBrandingAsset,
  defaultBrandingProfile,
  profileToUpdateRequest,
  resolveBrandingAsset
} from './branding';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
  document.documentElement.style.removeProperty('--tlaic-brand-theme-color');
});

describe('branding helpers', () => {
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
    expect(defaultBrandingAsset('favicon')).toBe('/favicon.ico');
    expect(resolveBrandingAsset(defaultBrandingProfile, 'login_background')).toBe('');
  });

  it('updates every favicon candidate and removes stale static type hints', async () => {
    document.head.innerHTML = `
      <link rel="icon" type="image/png" sizes="32x32" href="/first.png">
      <link rel="icon" type="image/png" sizes="192x192" href="/second.png">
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
        logoMark: {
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
    expect(icons).toHaveLength(2);
    expect(icons.every((icon) => icon.href === 'https://assets.example.com/favicon.ico')).toBe(
      true
    );
    expect(icons.every((icon) => !icon.hasAttribute('type') && !icon.hasAttribute('sizes'))).toBe(
      true
    );
    expect(document.documentElement.style.getPropertyValue('--tlaic-brand-theme-color')).toBe(
      '#123456'
    );
  });
});
