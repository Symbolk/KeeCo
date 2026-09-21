import { z } from 'zod';

// ---- Identity / session wire contracts (legacy frontend auth contract) ----

export const roleCodeSchema = z.enum([
  'system_admin',
  'platform_operator',
  'license_admin',
  'platform_auditor',
  'tenant_admin',
  'api_admin',
  'model_admin',
  'usage_admin',
  'team_owner',
  'member'
]);
export type RoleCode = z.infer<typeof roleCodeSchema>;

export const loginSurfaceSchema = z.enum(['platform', 'admin', 'app']);
export type LoginSurface = z.infer<typeof loginSurfaceSchema>;

export const loginRequestSchema = z.strictObject({
  email: z.email(),
  password: z.string().min(1).max(256),
  rememberMe: z.boolean().optional()
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const loginCandidateSchema = z.strictObject({
  tenantId: z.string(),
  tenantName: z.string(),
  role: z.string(),
  surface: loginSurfaceSchema
});
export type LoginCandidate = z.infer<typeof loginCandidateSchema>;

/** Session token travels only in the HttpOnly Set-Cookie header, never here. */
export const loginResponseSchema = z.strictObject({
  passwordChangeRequired: z.boolean().optional(),
  tenantId: z.string().optional(),
  activeSurface: loginSurfaceSchema.optional(),
  requiresSelection: z.boolean().optional(),
  candidates: z.array(loginCandidateSchema).optional()
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const meResponseSchema = z.strictObject({
  id: z.string(),
  tenantId: z.string().optional(),
  email: z.email(),
  displayName: z.string(),
  status: z.string(),
  roles: z.array(roleCodeSchema),
  passwordChangeRequired: z.boolean().optional()
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const publicLoginConfigSchema = z.strictObject({
  hostId: z.string(),
  hostname: z.string(),
  displayName: z.string(),
  passwordEnabled: z.boolean(),
  emailOtpEnabled: z.boolean(),
  feishuEnabled: z.boolean(),
  feishuReady: z.boolean(),
  dingtalkEnabled: z.boolean(),
  dingtalkReady: z.boolean(),
  wecomEnabled: z.boolean(),
  wecomReady: z.boolean()
});
export type PublicLoginConfig = z.infer<typeof publicLoginConfigSchema>;

export const changePasswordRequestSchema = z.strictObject({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(8).max(256)
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

export const activateLoginRequestSchema = z.strictObject({
  tenantId: z.string().optional(),
  surface: loginSurfaceSchema
});
export type ActivateLoginRequest = z.infer<typeof activateLoginRequestSchema>;

/** Legacy flat error body for auth endpoints: {error, code?, loginAttempt?}. */
export const loginAttemptSchema = z.strictObject({
  remaining: z.number().int().nonnegative(),
  maximum: z.number().int().positive(),
  retryAfterSeconds: z.number().int().nonnegative()
});
export type LoginAttempt = z.infer<typeof loginAttemptSchema>;
