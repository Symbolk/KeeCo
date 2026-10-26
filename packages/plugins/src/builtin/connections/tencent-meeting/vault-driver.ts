import { mkdir, readFile, writeFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { credentialKey, type CredentialStore } from '@keeco/credentials';
import { createTencentCliDriver, type TencentCliDriver } from './tencent-cli-driver.js';

const id = z.string().uuidv7();
const openId = z
  .string()
  .regex(/^[A-Za-z0-9_]{1,200}$/)
  .refine((value) => value !== 'master.key');
const bundle = z
  .object({
    version: z.literal(2),
    accountId: id,
    machineId: z.string().regex(/^[A-Za-z0-9]{48}$/),
    activeOpenId: openId,
    ciphertext: z.string().min(1).max(350000)
  })
  .strict();
type Actor = { accountId: string; tenantId: string };
const unavailable = (message = '腾讯会议凭据暂不可用，请重新授权。') =>
  Object.assign(new Error(message), { statusCode: 409, calendarCliPublicMessage: message });

/** Credentials owns persistence. Official CLI sees only a short-lived encrypted profile.
 * Its OS-keychain master key is neither extracted nor replaced by KeeCo.
 */
export function createVaultTencentCliDriver(
  root: string,
  options: {
    store: CredentialStore;
    actor: () => Promise<Actor | null>;
    /** Trusted process adapter for isolated storage tests, never config/HTTP input. */
    processDriver?: TencentCliDriver;
  }
): TencentCliDriver {
  const driver = options.processDriver ?? createTencentCliDriver(root);
  const owners = new Map<string, Actor>();
  const flights = new Map<string, Promise<unknown>>();
  async function exclusive<T>(profileId: string, work: () => Promise<T>): Promise<T> {
    const previous = flights.get(profileId);
    const next = (previous ?? Promise.resolve()).catch(() => {}).then(work);
    flights.set(profileId, next);
    try {
      return await next;
    } finally {
      if (flights.get(profileId) === next) flights.delete(profileId);
    }
  }
  const directory = (accountId: string, profileId: string) =>
    join(root, 'accounts', id.parse(accountId), id.parse(profileId));
  const keyFor = (profileId: string) => credentialKey('tencent-cli-profile', id.parse(profileId));
  async function actorFor(accountId: string) {
    const actor = await options.actor();
    if (!actor || actor.accountId !== accountId) throw unavailable();
    return actor;
  }
  async function readBounded(path: string, limit: number) {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw unavailable();
    return readFile(path);
  }
  async function capture(accountId: string, dir: string) {
    const meta = z
      .object({ active_open_id: openId })
      .parse(
        JSON.parse((await readBounded(join(dir, 'auth', 'config.json'), 4096)).toString('utf8'))
      );
    const bytes = await readBounded(join(dir, 'data', `${meta.active_open_id}.enc`), 256000);
    if (bytes.length < 28) throw unavailable();
    return bundle.parse({
      version: 2,
      accountId,
      machineId: (await readBounded(join(dir, 'auth', '.machine_id'), 128)).toString('utf8').trim(),
      activeOpenId: meta.active_open_id,
      ciphertext: bytes.toString('base64')
    });
  }
  async function use<T>(
    accountId: string,
    profileId: string,
    login: boolean,
    action: () => Promise<T>
  ) {
    const actor = await actorFor(accountId),
      dir = directory(accountId, profileId);
    owners.set(profileId, actor);
    let result!: T,
      actionError: unknown,
      committed = false;
    try {
      await options.store.modifyRecord(actor.tenantId, keyFor(profileId), async (raw) => {
        await actorFor(accountId);
        const saved = raw === undefined ? undefined : bundle.parse(raw);
        if ((saved && saved.accountId !== accountId) || (!login && !saved) || (login && saved))
          throw unavailable();
        // A leftover profile indicates an interrupted commit. Never replay stale refresh material.
        const exists = await lstat(dir).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return false;
            throw unavailable();
          }
        );
        if (exists) throw unavailable();
        await mkdir(join(dir, 'auth'), { recursive: true, mode: 0o700 });
        await mkdir(join(dir, 'data'), { recursive: true, mode: 0o700 });
        if (saved) {
          await writeFile(join(dir, 'auth', '.machine_id'), saved.machineId, {
            mode: 0o600,
            flag: 'wx'
          });
          await writeFile(
            join(dir, 'auth', 'config.json'),
            JSON.stringify({ active_open_id: saved.activeOpenId }),
            { mode: 0o600, flag: 'wx' }
          );
          await writeFile(
            join(dir, 'data', `${saved.activeOpenId}.enc`),
            Buffer.from(saved.ciphertext, 'base64'),
            { mode: 0o600, flag: 'wx' }
          );
        }
        try {
          result = await action();
        } catch (error) {
          actionError = error;
        }
        await actorFor(accountId);
        // Persist CLI refreshes even if the subsequent read failed. No token payload is parsed.
        try {
          return await capture(accountId, dir);
        } catch {
          if (!actionError)
            throw unavailable('腾讯会议已返回授权，但未能读取官方加密凭据，请重试。');
          throw actionError;
        }
      });
      committed = true;
    } catch (cause) {
      const classified = z
        .object({ calendarCliPublicMessage: z.string().max(200) })
        .safeParse(cause);
      if (classified.success) throw unavailable(classified.data.calendarCliPublicMessage);
      throw unavailable('腾讯会议凭据保存失败，请重新授权。');
    } finally {
      // On a failed vault write keep the encrypted profile for diagnosis/revocation;
      // subsequent use fails closed rather than replaying the previous refresh token.
      if (committed) await driver.remove(accountId, profileId);
    }
    if (actionError) throw actionError;
    return result;
  }
  return {
    available: driver.available,
    login: (accountId, profileId, signal, onUrl) =>
      exclusive(profileId, () =>
        use(accountId, profileId, true, () => driver.login(accountId, profileId, signal, onUrl))
      ),
    identity: (accountId, profileId, signal) =>
      exclusive(profileId, () =>
        use(accountId, profileId, false, () => driver.identity(accountId, profileId, signal))
      ),
    read: (accountId, profileId, from, to, signal) =>
      exclusive(profileId, () =>
        use(accountId, profileId, false, () => driver.read(accountId, profileId, from, to, signal))
      ),
    async remove(accountId, profileId) {
      // A previously verified owner may finish cleanup after a local account switch.
      const actor = owners.get(profileId) ?? (await actorFor(accountId));
      if (actor.accountId !== accountId) throw unavailable();
      await exclusive(profileId, async () => {
        await options.store.modifyRecord(actor.tenantId, keyFor(profileId), async (raw) => {
          if (raw !== undefined && z.object({ accountId: id }).parse(raw).accountId !== accountId)
            throw unavailable();
          await driver.remove(accountId, profileId);
          // Erase secret material atomically; queued reads cannot resurrect it.
          return { version: 1, accountId, revoked: true };
        });
        owners.delete(profileId);
      });
    }
  };
}
