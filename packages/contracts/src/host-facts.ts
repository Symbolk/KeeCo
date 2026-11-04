import { z } from 'zod';

/**
 * 平台事实契约（2026-10-30 身份、设备与连接器的插件设计 §4.5、§2.1）。
 *
 * 业务代码不写 `identity.mode`、`isDesktop` 判断；平台差异只从
 * `ctx.hostFacts` 读取，由宿主在根作用域提供一次。
 */

export const hostProfileSchema = z.enum(['web', 'desktop', 'mobile', 'worker']);
export type HostProfile = z.infer<typeof hostProfileSchema>;

export const hostPlatformSchema = z.enum(['darwin', 'win32', 'linux', 'ios', 'android']);
export type HostPlatform = z.infer<typeof hostPlatformSchema>;

export const hostArchSchema = z.enum(['arm64', 'x64']);
export type HostArch = z.infer<typeof hostArchSchema>;

export const keystoreKindSchema = z.enum([
  'secure-enclave',
  'android-keystore',
  'tpm',
  'keychain',
  'server-kms',
  'none'
]);
export type KeystoreKind = z.infer<typeof keystoreKindSchema>;

export const hostFactsSchema = z.strictObject({
  profile: hostProfileSchema,
  platform: hostPlatformSchema,
  arch: hostArchSchema,
  /** 能否接收提供方 Webhook（仅云端为真）。 */
  publicIngress: z.boolean(),
  /** 能否监听回环地址接收 OAuth 回调。 */
  loopbackCallback: z.boolean(),
  keystore: keystoreKindSchema,
  /** Trusted assembly has a live host-keyring-backed credential store. Never inferred from OS. */
  confidentialAppStorage: z.boolean().optional(),
  clis: z.record(z.string(), z.strictObject({ version: z.string(), sha256: z.string() }))
});
export type HostFacts = z.infer<typeof hostFactsSchema>;

/** 宿主上可用的本机 CLI 事实；无记录即未安装。 */
export function hostCli(
  facts: HostFacts,
  name: string
): { version: string; sha256: string } | null {
  return facts.clis[name] ?? null;
}
