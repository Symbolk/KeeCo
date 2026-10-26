/**
 * Branding domain types (P21a), ported from the legacy Go
 * `branding/domain/branding.go`. Branding is host-scoped, not a single
 * tenant-global row: every profile row and asset row belongs to a login host.
 */

export type AssetSlot = 'logo' | 'logo_dark' | 'logo_mark' | 'favicon' | 'login_background';

export const ASSET_SLOTS: readonly AssetSlot[] = [
  'logo',
  'logo_dark',
  'logo_mark',
  'favicon',
  'login_background'
];

export function parseAssetSlot(raw: string): AssetSlot | null {
  return (ASSET_SLOTS as readonly string[]).includes(raw) ? (raw as AssetSlot) : null;
}

export interface AssetMetadata {
  slot: AssetSlot;
  contentType: string;
  byteSize: number;
  revision: number;
  updatedAt: Date;
}

export interface Asset extends AssetMetadata {
  /** Published image bytes; stored atomically with the row (single-row bytea). */
  content: Uint8Array;
  sha256: string;
}

export interface Profile {
  profileKey: string;
  companyName: string;
  companyShortName: string;
  productName: string;
  productShortName: string;
  loginCardSubtitle: string;
  loginStoryLines: string[];
  adminTitle: string;
  appTitle: string;
  defaultLocale: string;
  themeColor: string;
  copyrightText: string;
  supportEmail: string;
  supportUrl: string;
  privacyUrl: string;
  termsUrl: string;
  icpNumber: string;
  revision: number;
  assets: Partial<Record<AssetSlot, AssetMetadata>>;
  updatedAt: Date;
}

/** In-memory default used when no host profile is stored or persistence fails. */
export function defaultProfile(now: Date = new Date()): Profile {
  return {
    profileKey: 'platform-default',
    companyName: 'KeeCo',
    companyShortName: 'KeeCo',
    productName: 'KeeCo',
    productShortName: 'KeeCo',
    loginCardSubtitle: '使用你的账号继续',
    loginStoryLines: [
      '每一程，都从一束微光启航',
      '我们循光相遇，在彼此眼中认出方向',
      '从一句回应开始，到一路并肩守望',
      '智能记住每次选择，也听见未说的愿望',
      '散落的经验，在一次次同行中汇成回响',
      '一个人的灵感，渐渐点亮众人的星芒',
      '记忆开始沉淀，智慧由此生长',
      '我们一步步向前，终将抵达更远的地方',
      '当今天终于成为曾经向往的模样',
      '新的故事，又从下一束微光启航'
    ],
    adminTitle: 'KeeCo 管理台',
    appTitle: 'KeeCo',
    defaultLocale: 'zh-CN',
    themeColor: '#3264D6',
    copyrightText: '© 2026 KeeCo',
    supportEmail: '',
    supportUrl: '',
    privacyUrl: '',
    termsUrl: '',
    icpNumber: '',
    revision: 1,
    assets: {},
    updatedAt: now
  };
}

export type BrandingErrorKind =
  | 'invalid'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'payload_too_large'
  | 'rate_limited'
  | 'unavailable'
  | 'internal';

/** HTTP status for each error kind (legacy problemStatus mapping). */
export const BRANDING_ERROR_STATUS: Record<BrandingErrorKind, number> = {
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  unavailable: 503,
  internal: 500
};

export type BrandingErrorCode =
  | 'authentication_required'
  | 'branding_forbidden'
  | 'branding_profile_invalid'
  | 'branding_asset_invalid'
  | 'branding_asset_slot_invalid'
  | 'branding_asset_too_large'
  | 'branding_upload_rate_limited'
  | 'branding_asset_not_found'
  | 'branding_profile_not_found'
  | 'branding_host_unavailable'
  | 'branding_unavailable';

/**
 * Application error mirroring the legacy apperr envelope: a stable code plus
 * a kind the HTTP layer maps to a status. Details of internal failures are
 * never part of the public contract.
 */
export class BrandingError extends Error {
  constructor(
    readonly kind: BrandingErrorKind,
    readonly code: BrandingErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'BrandingError';
  }
}
