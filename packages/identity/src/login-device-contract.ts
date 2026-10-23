/**
 * Neutral login-device contract (mobile shared-portability slice,
 * 2026-10-22).
 *
 * The device-row error vocabulary, the list view and the user-agent
 * description helper — all pure string/shape logic with no Node or PG
 * dependency. `login-devices.ts` re-exports these SAME declarations for its
 * Node consumers (class identity preserved); the SQLite account store
 * imports them from HERE so its module closure stays closable over a
 * non-Node runtime.
 */

export interface LoginDeviceMetadata {
  deviceKey?: string | undefined;
  ip: string | null;
  userAgent: string | null;
}
export class LoginDeviceError extends Error {
  constructor(
    readonly code:
      'DEVICE_BLOCKED' | 'DEVICE_NOT_FOUND' | 'PRIMARY_DEVICE_REQUIRED' | 'DEVICE_AUTH_REQUIRED',
    readonly statusCode = 403
  ) {
    super(
      {
        DEVICE_BLOCKED: '此设备已被禁止访问，请在其他设备中恢复访问权限。',
        DEVICE_NOT_FOUND: '未找到此登录设备。',
        PRIMARY_DEVICE_REQUIRED: '请先将其他设备设为主设备。',
        DEVICE_AUTH_REQUIRED: '请重新登录后管理设备。'
      }[code]
    );
  }
}

export interface LoginDeviceView {
  id: string;
  name: string;
  platform: string;
  browser: string;
  kind: 'desktop' | 'phone' | 'tablet' | 'unknown';
  firstIp: string | null;
  lastIp: string | null;
  firstLoginAt: string;
  lastLoginAt: string;
  lastSeenAt: string;
  primary: boolean;
  blocked: boolean;
  current: boolean;
  online: boolean;
}
export function describeLoginDevice(
  ua: string | null
): Pick<LoginDeviceView, 'name' | 'platform' | 'browser' | 'kind'> {
  const value = ua ?? '';
  const platform = /iPad/i.test(value)
    ? 'iPadOS'
    : /iPhone|iPod/i.test(value)
      ? 'iOS'
      : /Android/i.test(value)
        ? 'Android'
        : /Windows/i.test(value)
          ? 'Windows'
          : /Macintosh|Mac OS/i.test(value)
            ? 'macOS'
            : /Linux/i.test(value)
              ? 'Linux'
              : '未知系统';
  const browser = /Edg[A/]/i.test(value)
    ? 'Edge'
    : /Firefox|FxiOS/i.test(value)
      ? 'Firefox'
      : /Chrome|CriOS/i.test(value)
        ? 'Chrome'
        : /Safari/i.test(value)
          ? 'Safari'
          : '其他客户端';
  const kind =
    platform === 'iPadOS' || (/Android/i.test(value) && !/Mobile/i.test(value))
      ? 'tablet'
      : /iPhone|iPod|Mobile/i.test(value)
        ? 'phone'
        : ['Windows', 'macOS', 'Linux'].includes(platform)
          ? 'desktop'
          : 'unknown';
  return {
    platform,
    browser,
    kind,
    name: platform === '未知系统' ? browser : `${platform} · ${browser}`
  };
}
