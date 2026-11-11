import { newEntityId } from '@keeco/ids';
import type { LoginHostStore } from './storage/login-host-store.js';
/** Application bootstrap only. An existing installation's default is never replaced. */
export async function ensureApplicationLoginHost(store: LoginHostStore, origin: string) {
  const hostname = new URL(origin).hostname.toLowerCase();
  await store.within(async (tx) => {
    if (await tx.hasDefault()) return;
    const existing = await tx.findHostname(hostname);
    if (existing) {
      await tx.update(existing.id, { ...existing, is_default: true });
      return;
    }
    await tx.insert({
      id: newEntityId(),
      hostname,
      display_name: 'KeeCo',
      is_default: true,
      password_enabled: true,
      email_otp_enabled: false,
      feishu_enabled: false,
      dingtalk_enabled: false,
      wecom_enabled: false,
      smtp_host: '',
      smtp_port: 587,
      smtp_username: '',
      smtp_password_sealed: null,
      smtp_from_address: '',
      smtp_from_name: '',
      smtp_use_tls: true
    });
  });
  await store.resolveOAuthHostAlias('local');
}
