/** Stable public identity error identifiers. Values are immutable API contracts. */
export const IDENTITY_ERROR_CODES = {
  accountNotFound: 'E100001',
  invalidCredentials: 'E100002',
  accountInactive: 'E100003',
  tenantInactive: 'E100004',
  emailDomainNotAllowed: 'E100005',
  loginAccessUnavailable: 'E100006',
  loginLocked: 'E100007',
  authenticationFailed: 'E100008',
  authenticationGuardUnavailable: 'E100009',
  invalidLogin: 'E100010',
  activationInvalid: 'E100011',
  identityUnavailable: 'E100012',
  accountSessionConflict: 'E100013',
  emailOtpRateLimited: 'E100014',
  feishuOrgNotBound: 'E100015',
  feishuEmailScopeRequired: 'E100016'
} as const;

/** Stable public gateway / model-access error identifiers. */
export const GATEWAY_ERROR_CODES = {
  modelRequired: 'E200001',
  modelNotFound: 'E200002',
  modelNotAuthorized: 'E200003',
  defaultModelNotConfigured: 'E200004',
  protocolNotSupported: 'E200005',
  upstreamError: 'E200006',
  forbidden: 'E200007',
  quotaExceeded: 'E200008',
  rateLimited: 'E200009',
  invalidRequest: 'E200010',
  noAuthorizedRoute: 'E200011'
} as const;

export const GATEWAY_ERROR_CODE_HEADER = 'X-TL-Error-Code';
