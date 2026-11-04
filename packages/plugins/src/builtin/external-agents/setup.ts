import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { userInfo } from 'node:os';
import { spawnProtocolProcess } from '@keeco/agent-runtime';
import type { SqliteDatabase } from '@keeco/storage/local';
import type { SecretsAccess } from '@keeco/secrets';
import type { ExternalAgentProvider, ExternalAgentSetup } from '@keeco/contracts';
import type { DesktopExternalAgentDiscovery } from './discovery.js';
import { AgentRpc, object } from './rpc.js';
import { runClaudeProcess } from './claude-process.js';
import { codexLaunchArgs, readCodexAccount } from './codex.js';
import { workbuddyBroker } from './workbuddy-native.js';
import { isNativeAcpProvider } from './native-acp-config.js';
import { isAi4sProvider, type Ai4sConnectionConfig } from './ai4s.js';
import type { CodexConnectionConfig } from './codex.js';
import type { ClaudeConnectionConfig } from './claude.js';
import type { OpenCodeConnectionConfig } from './opencode.js';
import type { DesktopAgentConnectionConfig } from './desktop-connection.js';
import { NativeAcpLibrary } from './native-acp-library.js';

type Provider = ExternalAgentProvider;
type Login = {
  view: ExternalAgentSetup['login'];
  close(): Promise<unknown>;
  submitCode?: (code: string) => void;
  timer: NodeJS.Timeout;
};
const ownerPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Only the authenticated human can start these official account ceremonies.
 * No credentials, logs, arbitrary commands or paths cross the HTTP boundary. */
export class DesktopExternalAgentSetup {
  private readonly logins = new Map<string, Login>();
  private readonly checks = new Map<string, ExternalAgentSetup>();
  private readonly busy = new Set<string>();
  private readonly shutdown = new AbortController();
  private readonly probeClients = new Set<AgentRpc | NativeAcpLibrary>();
  private readonly pendingChecks = new Map<string, Promise<ExternalAgentSetup>>();
  private readonly revisions = new Map<string, number>();
  constructor(
    private readonly db: SqliteDatabase,
    private readonly discovery: DesktopExternalAgentDiscovery,
    private readonly path: string,
    private readonly vault?: Pick<SecretsAccess, 'seal' | 'unseal'>
  ) {}

  async initialize() {
    const version = Number(
      (
        await this.db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
          'external-agent-settings'
        ])
      ).rows[0]?.version ?? 0
    );
    if (version < 2)
      await this.db.migrate('external-agent-settings', 1, [
        {
          sql: `CREATE TABLE external_agent_settings (
        account_id TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        PRIMARY KEY (account_id, provider))`
        }
      ]);
    if (version < 3)
      await this.db.migrate('external-agent-settings', 2, [
        {
          sql: "ALTER TABLE external_agent_settings ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'oauth'"
        },
        { sql: "ALTER TABLE external_agent_settings ADD COLUMN base_url TEXT NOT NULL DEFAULT ''" },
        { sql: 'ALTER TABLE external_agent_settings ADD COLUMN sealed_key TEXT' }
      ]);
    const preserveModel =
      "UPDATE external_agent_settings SET auth_mode='local' WHERE provider IN ('codex','claude-code') AND auth_mode='oauth'";
    if (version <= 3) {
      // Two V3 forms reached development hosts. Verify the exact historical
      // statement against its recorded checksum; never edit that record or
      // replay the earlier model-clearing statement on an unmigrated host.
      const recorded = (
        await this.db.query(
          'SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=3',
          ['external-agent-settings']
        )
      ).rows[0]?.checksum;
      const legacy =
        recorded === '9b8dd3bf4994ebcdebbde439fe4090548b13a034ef7ad994016271d3fc95913b';
      await this.db.migrate('external-agent-settings', 3, [
        {
          sql: legacy
            ? "UPDATE external_agent_settings SET auth_mode='local',model='' WHERE provider IN ('codex','claude-code') AND auth_mode='oauth'"
            : preserveModel
        }
      ]);
    }
    if (version <= 4) {
      const recorded = (
        await this.db.query(
          'SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=4',
          ['external-agent-settings']
        )
      ).rows[0]?.checksum;
      // Verify the briefly issued V4 exactly on hosts that already applied
      // it. New upgrades only checkpoint: a user may have explicitly saved
      // an isolated OAuth connection after V3; do not reinterpret it.
      await this.db.migrate('external-agent-settings', 4, [
        {
          sql:
            recorded === '5b50e253bfe642801c8e2157ade812b161082129db8a519ec4509b832f2b84ab'
              ? preserveModel
              : 'SELECT 1'
        }
      ]);
    }
    await this.db.migrate('external-agent-settings', 5, [{ sql: 'SELECT 1' }]);
    await this.db.migrate('external-agent-owner-context', 1, [
      { sql: 'ALTER TABLE external_agent_settings ADD COLUMN legacy_owner_ref TEXT' },
      { sql: 'ALTER TABLE external_agent_settings ADD COLUMN sealed_key_owner_ref TEXT' },
      {
        sql: 'UPDATE external_agent_settings SET legacy_owner_ref=account_id,sealed_key_owner_ref=CASE WHEN sealed_key IS NOT NULL THEN account_id ELSE NULL END'
      }
    ]);
    await migrateLocalOwnerTables(this.db, 'external_settings', [
      { table: 'external_agent_settings', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
  }

  private key(ownerId: string, provider: ExternalAgentProvider) {
    if (!ownerPattern.test(ownerId)) throw new Error('external_agent_invalid_owner');
    return `${ownerId}:${provider}`;
  }
  private invalidate(key: string) {
    this.revisions.set(key, (this.revisions.get(key) ?? 0) + 1);
    this.checks.delete(key);
  }

  private async settings(ownerId: string, provider: ExternalAgentProvider) {
    this.key(ownerId, provider);
    if (!(await this.db.query('SELECT 1 FROM host_owners WHERE owner_id=?', [ownerId])).rows.length)
      throw new Error('external_agent_owner_required');
    return (
      await this.db.query(
        'SELECT model,auth_mode,base_url,sealed_key,legacy_owner_ref,sealed_key_owner_ref FROM external_agent_settings WHERE owner_id=? AND provider=?',
        [ownerId, provider]
      )
    ).rows[0];
  }

  async configuration(ownerId: string, provider: ExternalAgentProvider, credentials = true) {
    this.key(ownerId, provider);
    const config = await this.discovery.configuration(provider);
    if (!config) throw new Error('external_agent_not_installed');
    const saved = await this.settings(ownerId, provider);
    if (provider === 'cursor' && saved?.auth_mode === 'keeco')
      throw new Error('external_agent_model_source_unsupported');
    if (isAi4sProvider(provider)) {
      // HTTP/A2A service: base_url is required at run time; the discovery default
      // loopback port stands in until the user overrides it. A sealed access token
      // is attached as Bearer when present; zero-auth services omit it entirely.
      if (saved?.auth_mode === 'keeco')
        throw new Error('external_agent_model_source_unsupported');
      const ai4sConfig = config as Ai4sConnectionConfig;
      const resolvedBaseUrl =
        (saved?.base_url ? String(saved.base_url) : '').replace(/\/+$/, '') ||
        ai4sConfig.baseUrl;
      if (!resolvedBaseUrl) throw new Error('external_agent_unavailable');
      const token =
        credentials && saved?.auth_mode === 'api-key' && saved.sealed_key && this.vault
          ? await this.vault.unseal(String(saved.sealed_key), Buffer.from(this.key(ownerId, provider)))
          : undefined;
      return {
        provider,
        baseUrl: resolvedBaseUrl,
        timeoutMs: ai4sConfig.timeoutMs,
        modelSource: 'external-private' as const,
        ...(token ? { tokenRef: token } : {})
      };
    }
    if (isNativeAcpProvider(provider))
      return {
        ...config,
        nativeConfiguration: true,
        modelSource: saved?.auth_mode === 'keeco' ? ('keeco' as const) : ('local' as const),
        ...(saved?.auth_mode === 'keeco' ? { model: String(saved.model) } : {}),
        egressHosts: 'egressHosts' in config ? config.egressHosts : []
      };
    const c = config as CodexConnectionConfig | ClaudeConnectionConfig | OpenCodeConnectionConfig | DesktopAgentConnectionConfig;
    if (credentials && saved?.auth_mode === 'api-key' && (!saved.sealed_key || !this.vault))
      throw new Error('external_agent_key_required');
    // The desktop backend has a contained HOME. Native profiles belong to the
    // OS account, not the backend data directory; never infer them from HOME.
    const local =
      (!saved || saved.auth_mode === 'local') &&
      ['codex', 'claude-code', 'workbuddy'].includes(provider);
    const credentialOwner = saved?.sealed_key_owner_ref
      ? String(saved.sealed_key_owner_ref)
      : ownerId;
    const verifyReference = async (reference: string) => {
      if (reference === ownerId) return;
      if (
        !(
          await this.db.query(
            'SELECT 1 FROM host_owner_legacy_accounts WHERE account_id=? AND owner_id=?',
            [reference, ownerId]
          )
        ).rows.length
      )
        throw new Error('external_agent_owner_reference_invalid');
    };
    await verifyReference(credentialOwner);
    const legacyProfile =
      saved?.legacy_owner_ref ??
      (
        await this.db.query(
          'SELECT m.account_id FROM host_owner_legacy_accounts m JOIN host_owners h ON h.owner_id=m.owner_id JOIN identity_accounts a ON a.id=m.account_id AND a.owner_user_id=h.owner_user_id WHERE h.owner_id=?',
          [ownerId]
        )
      ).rows[0]?.account_id;
    if (legacyProfile) await verifyReference(String(legacyProfile));
    const profileDirectoryKey = legacyProfile ? String(legacyProfile) : ownerId;
    const aad = Buffer.from(this.key(credentialOwner, provider));
    const apiCredentials =
      credentials && saved?.auth_mode === 'api-key' && saved.sealed_key
        ? {
            apiKey: await this.vault!.unseal(String(saved.sealed_key), aad),
            baseUrl: String(saved.base_url)
          }
        : undefined;
    return {
      ...c,
      ...(provider === 'codex' && !local ? { credentialStore: 'keyring' as const } : {}),
      // OpenCode already owns an account subdirectory in its protocol adapter.
      nativeConfiguration: local,
      profileDirectoryKey,
      home:
        local && provider !== 'workbuddy'
          ? join(userInfo().homedir, provider === 'codex' ? '.codex' : '.claude')
          : ['opencode', 'zcode', 'workbuddy'].includes(provider)
            ? c.home
            : join(c.home, legacyProfile ? 'accounts' : 'owners', profileDirectoryKey),
      model: saved ? String(saved.model) || undefined : c.model,
      ...(['opencode', 'zcode', 'workbuddy'].includes(provider) && saved?.auth_mode === 'api-key'
        ? { egressHosts: [new URL(String(saved.base_url)).origin] }
        : {}),
      ...(apiCredentials ? { apiCredentials } : {})
    };
  }

  async saveConnection(
    ownerId: string,
    provider: Provider,
    input: {
      authMode: 'local' | 'oauth' | 'api-key' | 'keeco';
      model: string;
      baseUrl?: string | undefined;
      apiKey?: string | undefined;
    }
  ) {
    if (provider === 'cursor' && input.authMode !== 'local')
      throw new Error('external_agent_model_source_unsupported');
    if (isNativeAcpProvider(provider) && !['local', 'keeco'].includes(input.authMode))
      throw new Error('external_agent_native_login_managed_by_runtime');
    if (
      input.authMode === 'keeco' &&
      (!isNativeAcpProvider(provider) || !input.model || input.apiKey || input.baseUrl)
    )
      throw new Error('external_agent_model_source_invalid');
    if (
      ['opencode', 'zcode', 'workbuddy'].includes(provider) &&
      !['api-key', 'local'].includes(input.authMode)
    )
      throw new Error('external_agent_auth_mode_unsupported');
    if (!/^(?:[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159})?$/.test(input.model))
      throw new Error('external_agent_invalid_model');
    if (isAi4sProvider(provider)) {
      // AI4S HTTP/A2A services: only api-key mode is meaningful (Bearer token is
      // optional for zero-auth services). model stays empty; no OAuth/local/keeco.
      if (input.authMode !== 'api-key') throw new Error('external_agent_auth_mode_unsupported');
      await this.configuration(ownerId, provider, false);
      const prior = await this.settings(ownerId, provider);
      const url = new URL(input.baseUrl ?? '');
      if (
        !(
          url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
        ) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new Error('external_agent_invalid_endpoint');
      const ai4sBaseUrl = url.href.replace(/\/+$/, '');
      let sealedKey: string | null = null;
      if (input.apiKey) {
        if (input.apiKey.length > 16_384 || /[\r\n\0]/.test(input.apiKey))
          throw new Error('external_agent_invalid_key');
        if (!this.vault) throw new Error('external_agent_vault_unavailable');
        sealedKey = await this.vault.seal(input.apiKey, Buffer.from(this.key(ownerId, provider)));
      } else if (prior?.auth_mode === 'api-key' && prior.base_url === ai4sBaseUrl && prior.sealed_key) {
        sealedKey = String(prior.sealed_key);
      }
      await this.cancel(ownerId, provider);
      await this.db.query(
        `INSERT INTO external_agent_settings (owner_id,provider,model,auth_mode,base_url,sealed_key) VALUES (?,?,?,?,?,?)
       ON CONFLICT(owner_id,provider) DO UPDATE SET model=excluded.model,auth_mode=excluded.auth_mode,base_url=excluded.base_url,sealed_key=excluded.sealed_key`,
        [ownerId, provider, '', 'api-key', ai4sBaseUrl, sealedKey]
      );
      this.invalidate(this.key(ownerId, provider));
      return this.check(ownerId, provider);
    }
    await this.configuration(ownerId, provider, false);
    const prior = await this.settings(ownerId, provider);
    let baseUrl = '';
    let sealedKey: string | null = null;
    let sealedKeyOwner: string | null = null;
    if (input.authMode === 'api-key') {
      if (!input.model) throw new Error('external_agent_invalid_model');
      if (!this.vault) throw new Error('external_agent_vault_unavailable');
      const url = new URL(input.baseUrl ?? '');
      if (
        !(
          url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
        ) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new Error('external_agent_invalid_endpoint');
      baseUrl = url.href.replace(/\/+$/, '');
      if (input.apiKey) {
        if (input.apiKey.length > 16_384 || /[\r\n\0]/.test(input.apiKey))
          throw new Error('external_agent_invalid_key');
        sealedKey = await this.vault.seal(input.apiKey, Buffer.from(this.key(ownerId, provider)));
        sealedKeyOwner = ownerId;
      } else if (prior?.auth_mode === 'api-key' && prior.base_url === baseUrl && prior.sealed_key) {
        sealedKey = String(prior.sealed_key);
        sealedKeyOwner = prior.sealed_key_owner_ref ? String(prior.sealed_key_owner_ref) : ownerId;
      } else throw new Error('external_agent_key_required');
    }
    await this.cancel(ownerId, provider);
    await this.db.query(
      `INSERT INTO external_agent_settings (owner_id,provider,model,auth_mode,base_url,sealed_key,sealed_key_owner_ref) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(owner_id,provider) DO UPDATE SET model=excluded.model,auth_mode=excluded.auth_mode,base_url=excluded.base_url,sealed_key=excluded.sealed_key,sealed_key_owner_ref=excluded.sealed_key_owner_ref`,
      [
        ownerId,
        provider,
        isNativeAcpProvider(provider) && input.authMode === 'local' ? '' : input.model,
        input.authMode,
        baseUrl,
        sealedKey,
        sealedKeyOwner
      ]
    );
    this.invalidate(this.key(ownerId, provider));
    return this.check(ownerId, provider);
  }

  async save(ownerId: string, provider: Provider, model: string) {
    if (isNativeAcpProvider(provider))
      throw new Error('external_agent_native_login_managed_by_runtime');
    if (model.length > 160 || (model && !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(model)))
      throw new Error('external_agent_invalid_model');
    const config = (await this.configuration(ownerId, provider)) as { nativeConfiguration?: boolean };
    if (
      !model &&
      ((!config.nativeConfiguration && ['opencode', 'zcode', 'workbuddy'].includes(provider)) ||
        (await this.settings(ownerId, provider))?.auth_mode === 'api-key')
    )
      throw new Error('external_agent_invalid_model');
    await this.db.query(
      `INSERT INTO external_agent_settings (owner_id,provider,model,auth_mode) VALUES (?,?,?,?)
       ON CONFLICT(owner_id,provider) DO UPDATE SET model=excluded.model`,
      [ownerId, provider, model, config.nativeConfiguration ? 'local' : 'oauth']
    );
    this.invalidate(this.key(ownerId, provider));
    return this.check(ownerId, provider);
  }

  async view(ownerId: string, provider: Provider): Promise<ExternalAgentSetup> {
    const key = this.key(ownerId, provider);
    const config = (await this.configuration(ownerId, provider, false)) as { model?: string };
    const saved = await this.settings(ownerId, provider);
    const cached = this.checks.get(key);
    return {
      model: config.model ?? '',
      authMode:
        saved?.auth_mode === 'keeco'
          ? 'keeco'
          : saved?.auth_mode === 'api-key'
            ? 'api-key'
            : saved?.auth_mode === 'oauth'
              ? 'oauth'
              : 'local',
      baseUrl: saved ? String(saved.base_url) : '',
      hasApiKey: Boolean(saved?.sealed_key),
      models:
        cached?.models ??
        (provider === 'claude-code'
          ? ['sonnet', 'opus', 'haiku'].map((id) => ({ id, name: id }))
          : []),
      authentication: cached?.authentication ?? 'not-checked',
      login: this.logins.get(key)?.view ?? { state: 'idle' },
      ...(cached?.message ? { message: cached.message } : {})
    };
  }

  private async launch(ownerId: string, provider: Provider) {
    const config = (await this.configuration(ownerId, provider)) as { home: string; executable: string; nativeConfiguration: boolean; apiCredentials?: { apiKey: string; baseUrl: string } };
    await mkdir(config.home, { recursive: true, mode: 0o700 });
    if ((await realpath(config.home)) !== config.home)
      throw new Error('external_agent_profile_symlink_refused');
    return {
      command: await realpath(config.executable),
      cwd: config.home,
      env: {
        PATH: this.path,
        HOME: config.nativeConfiguration ? userInfo().homedir : config.home,
        ...(provider === 'codex'
          ? {
              CODEX_HOME: config.home,
              ...(config.apiCredentials
                ? { KEECO_CODEX_API_KEY: config.apiCredentials.apiKey }
                : {})
            }
          : {
              CLAUDE_CONFIG_DIR: config.home,
              ...(config.apiCredentials
                ? {
                    ANTHROPIC_API_KEY: config.apiCredentials.apiKey,
                    ANTHROPIC_BASE_URL: config.apiCredentials.baseUrl
                  }
                : {})
            })
      }
    };
  }

  private async codex(ownerId: string, probe = false) {
    const launch = await this.launch(ownerId, 'codex');
    const args = codexLaunchArgs(await this.configuration(ownerId, 'codex') as CodexConnectionConfig);
    this.shutdown.signal.throwIfAborted();
    const rpc = new AgentRpc({ ...launch, args }, 30_000);
    if (probe) this.probeClients.add(rpc);
    try {
      await rpc.request('initialize', {
        clientInfo: { name: 'keeco', title: 'KeeCo', version: '0.1.0' },
        capabilities: { experimentalApi: false }
      });
      rpc.notify('initialized');
      return rpc;
    } catch (error) {
      this.probeClients.delete(rpc);
      await rpc.close();
      throw error;
    }
  }

  async check(ownerId: string, provider: Provider): Promise<ExternalAgentSetup> {
    this.shutdown.signal.throwIfAborted();
    if (isNativeAcpProvider(provider) && provider !== 'cursor')
      return {
        ...(await this.view(ownerId, provider)),
        message:
          (await this.view(ownerId, provider)).authMode === 'keeco'
            ? '使用 KeeCo 选定模型；实际授权在任务执行时校验'
            : '登录与模型由本机智能体管理，实际访问在委托任务时验证'
      };
    const key = this.key(ownerId, provider);
    const pending = this.pendingChecks.get(key);
    if (pending) return pending;
    const work = this.checkOnce(ownerId, provider);
    this.pendingChecks.set(key, work);
    try {
      return await work;
    } finally {
      if (this.pendingChecks.get(key) === work) this.pendingChecks.delete(key);
    }
  }

  private async checkOnce(ownerId: string, provider: Provider): Promise<ExternalAgentSetup> {
    const key = this.key(ownerId, provider);
    if (this.busy.has(key)) throw new Error('external_agent_setup_busy');
    this.busy.add(key);
    const revision = this.revisions.get(key) ?? 0;
    try {
      const view = await this.view(ownerId, provider);
      if (isAi4sProvider(provider)) {
        // No native process to inspect. Authentication is configured only when a
        // sealed Bearer token exists; zero-auth services report not-checked.
        view.authentication = view.hasApiKey ? 'configured' : 'not-checked';
        delete view.message;
        if ((this.revisions.get(key) ?? 0) !== revision) return this.view(ownerId, provider);
        this.checks.set(key, view);
        return view;
      }
      if (provider === 'cursor') {
        const config = await this.discovery.configuration(provider);
        if (!config || !('nativeAcp' in config)) throw new Error('external_agent_not_installed');
        this.shutdown.signal.throwIfAborted();
        const native = new NativeAcpLibrary('cursor', undefined, config);
        this.probeClients.add(native);
        try {
          view.authentication = await native.authentication();
        } finally {
          this.probeClients.delete(native);
          await native.close();
        }
        if (view.authentication !== 'signed-in')
          view.message =
            view.authentication === 'signed-out'
              ? 'Cursor 原生连接尚未认证。请运行 cursor-agent login 后重新检查。'
              : 'Cursor 原生连接检查失败，请确认安装版本和网络后重试。';
        else delete view.message;
        if ((this.revisions.get(key) ?? 0) !== revision) return this.view(ownerId, provider);
        this.checks.set(key, view);
        return view;
      }
      if (['opencode', 'zcode', 'workbuddy'].includes(provider)) {
        // ACP authentication is not a browser OAuth ceremony. Validate that the
        // host can decrypt this account's configured connection without launching it.
        if (view.hasApiKey) await this.configuration(ownerId, provider);
        view.authentication = view.hasApiKey && view.model ? 'configured' : 'not-checked';
        if (view.authMode === 'local') {
          if (provider === 'workbuddy') {
            let running = false;
            try {
              const broker = await workbuddyBroker();
              broker.close();
              running = true;
            } catch (error) {
              if (
                !(error instanceof Error) ||
                error.message !== 'external_agent_native_broker_unavailable'
              )
                throw error;
            }
            // "configured" confirms a usable native bridge, not a successful
            // model request or a claim that the original account cannot expire.
            view.authentication = 'configured';
            view.message = running
              ? '已连接本机 WorkBuddy；任务使用原程序已有的登录和模型，文件修改由 KeeCo 审批。'
              : '任务开始时将打开本机 WorkBuddy，使用原程序的登录和模型。文件修改由 KeeCo 审批。';
          } else
            view.message =
              '已发现本机安装；当前协议适配尚未接通原应用的登录和模型配置。不需要重新配置 KeeCo 默认模型。';
        }
      } else if (provider === 'codex') {
        const rpc = await this.codex(ownerId, true);
        try {
          const account = view.hasApiKey ? null : await readCodexAccount(rpc);
          view.authentication = view.hasApiKey
            ? 'configured'
            : account?.account
              ? 'signed-in'
              : account?.requiresOpenaiAuth === false
                ? 'configured'
                : 'signed-out';
          // A returned catalog is advisory; only a task confirms actual model access.
          if (view.authentication === 'signed-in' && view.authMode !== 'api-key') {
            const models = await rpc
              .request('model/list', { limit: 100, includeHidden: false })
              .catch(() => ({ data: [] }));
            // Catalog discovery is advisory. A failed model-list request must
            // not erase an account/read authentication result.
            view.models = Array.isArray(models.data)
              ? models.data.flatMap((raw) => {
                  const item = object(raw);
                  return typeof item.model === 'string'
                    ? [
                        {
                          id: item.model,
                          name: typeof item.displayName === 'string' ? item.displayName : item.model
                        }
                      ]
                    : [];
                })
              : [];
          }
        } finally {
          this.probeClients.delete(rpc);
          await rpc.close();
        }
      } else {
        const config = (await this.configuration(ownerId, provider)) as { nativeConfiguration: boolean; home: string };
        const result = await runClaudeProcess({
          ...(await this.launch(ownerId, provider)),
          args: [
            ...(config.nativeConfiguration
              ? ['--safe-mode', '--setting-sources', 'user']
              : ['--safe-mode', '--restricted', '--setting-sources', '']),
            'auth',
            'status'
          ],
          signal: AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(15_000)])
        });
        const status = object(JSON.parse(result.stdout));
        if (!config.nativeConfiguration && status.configDirectory !== config.home)
          throw new Error('external_agent_profile_mismatch');
        view.authentication =
          result.code === 0 && status.loggedIn === true
            ? view.authMode === 'api-key'
              ? 'configured'
              : 'signed-in'
            : 'signed-out';
      }
      if (!(view.authMode === 'local' && ['opencode', 'zcode', 'workbuddy'].includes(provider)))
        delete view.message;
      if ((this.revisions.get(key) ?? 0) !== revision) return this.view(ownerId, provider);
      this.checks.set(key, view);
      return view;
    } catch {
      this.shutdown.signal.throwIfAborted();
      const view = await this.view(ownerId, provider);
      view.authentication = 'error';
      view.message =
        provider === 'workbuddy' && view.authMode === 'local'
          ? '本机 WorkBuddy 连接检查失败，请确认应用版本并重试。此状态不代表原应用未登录。'
          : '登录状态检查失败，请确认安装版本和网络后重试。';
      if ((this.revisions.get(key) ?? 0) !== revision) return this.view(ownerId, provider);
      this.checks.set(key, view);
      return view;
    } finally {
      this.busy.delete(key);
    }
  }

  async start(ownerId: string, provider: Provider) {
    if (isAi4sProvider(provider)) throw new Error('external_agent_auth_mode_unsupported');
    if (isNativeAcpProvider(provider))
      throw new Error('external_agent_native_login_managed_by_runtime');
    if (['opencode', 'zcode', 'workbuddy'].includes(provider))
      throw new Error('external_agent_auth_mode_unsupported');
    const key = this.key(ownerId, provider);
    if (this.busy.has(key)) throw new Error('external_agent_setup_busy');
    if (this.logins.get(key)?.view.state === 'pending') return this.view(ownerId, provider);
    this.busy.add(key);
    try {
      if ((await this.view(ownerId, provider)).authMode === 'local')
        throw new Error('external_agent_native_login_managed_by_runtime');
      if ((await this.view(ownerId, provider)).authMode === 'api-key')
        throw new Error('external_agent_api_key_mode');
      await this.cancel(ownerId, provider);
      this.invalidate(key);
      const view: Login['view'] = { state: 'pending' };
      let close: Login['close'];
      let submitCode: Login['submitCode'];
      if (provider === 'codex') {
        const rpc = await this.codex(ownerId);
        close = () => rpc.close();
        rpc.subscribe((method, params) => {
          if (method !== 'account/login/completed' || view.state !== 'pending') return;
          view.state = params.success === true ? 'completed' : 'failed';
          delete view.url;
          void close();
        });
        rpc.onFailure(() => {
          if (view.state === 'pending') {
            view.state = 'failed';
            delete view.url;
          }
        });
        try {
          const result = await rpc.request('account/login/start', { type: 'chatgpt' });
          view.url = officialLoginUrl(provider, result.authUrl);
        } catch (error) {
          await close();
          throw error;
        }
      } else {
        const owned = spawnProtocolProcess({
          ...(await this.launch(ownerId, provider)),
          args: [
            '--safe-mode',
            '--restricted',
            '--setting-sources',
            '',
            'auth',
            'login',
            '--claudeai'
          ]
        });
        close = () => owned.close();
        submitCode = (code) => {
          owned.child.stdin.write(`${code}\n`);
        };
        let buffer = '';
        let bytes = 0;
        const consume = (chunk: Buffer) => {
          if (view.state !== 'pending') return;
          bytes += chunk.length;
          if (bytes > 64 * 1024) {
            view.state = 'failed';
            delete view.url;
            void close();
            return;
          }
          buffer = (buffer + chunk.toString('utf8')).slice(-8192);
          // Only an official authorization URL is exposed, never raw process output.
          for (const match of buffer.replaceAll('\u001b', ' ').matchAll(/https:\/\/[^\s<>"]+/g)) {
            try {
              view.url = officialLoginUrl(provider, match[0]);
            } catch {
              /* discard diagnostics */
            }
          }
        };
        owned.child.stdout.on('data', consume);
        owned.child.stderr.on('data', consume);
        owned.child.stdin.on('error', () => {});
        owned.child.on('error', () => {
          view.state = 'failed';
          delete view.url;
        });
        owned.child.on('close', (code) => {
          if (view.state === 'pending') view.state = code === 0 ? 'completed' : 'failed';
          delete view.url;
          buffer = '';
          void close();
        });
      }
      const timer = setTimeout(() => {
        if (view.state === 'pending') {
          view.state = 'failed';
          delete view.url;
          void close();
        }
      }, 10 * 60_000);
      timer.unref();
      this.logins.set(key, { view, close, timer, ...(submitCode ? { submitCode } : {}) });
      return this.view(ownerId, provider);
    } finally {
      this.busy.delete(key);
    }
  }

  async submitCode(ownerId: string, provider: Provider, code: string) {
    const login = this.logins.get(this.key(ownerId, provider));
    if (
      !login?.submitCode ||
      login.view.state !== 'pending' ||
      !code ||
      code.length > 4096 ||
      [...code].some(
        (character) => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127
      )
    )
      throw new Error('external_agent_invalid_login_code');
    login.submitCode(code);
    return this.view(ownerId, provider);
  }

  async cancel(ownerId: string, provider: Provider) {
    const login = this.logins.get(this.key(ownerId, provider));
    if (login) {
      clearTimeout(login.timer);
      login.view = { state: 'cancelled' };
      await login.close();
      this.logins.delete(this.key(ownerId, provider));
    }
    return this.view(ownerId, provider);
  }

  async logout(ownerId: string, provider: Provider) {
    if ((await this.view(ownerId, provider)).authMode === 'local')
      throw new Error('external_agent_native_login_managed_by_runtime');
    await this.cancel(ownerId, provider);
    if ((await this.view(ownerId, provider)).authMode === 'api-key') {
      await this.db.query(
        'UPDATE external_agent_settings SET sealed_key=NULL WHERE owner_id=? AND provider=?',
        [ownerId, provider]
      );
      this.invalidate(this.key(ownerId, provider));
      return this.view(ownerId, provider);
    }
    if (provider === 'codex') {
      const rpc = await this.codex(ownerId);
      try {
        await rpc.request('account/logout', {});
      } finally {
        await rpc.close();
      }
    } else {
      const result = await runClaudeProcess({
        ...(await this.launch(ownerId, provider)),
        args: ['--safe-mode', '--restricted', '--setting-sources', '', 'auth', 'logout'],
        signal: AbortSignal.timeout(15_000)
      });
      if (result.code !== 0) throw new Error('external_agent_logout_failed');
    }
    this.invalidate(this.key(ownerId, provider));
    return this.check(ownerId, provider);
  }

  async close() {
    this.shutdown.abort(new Error('external_agent_setup_closed'));
    // A capability check can still be waiting on account/read when the host quits.
    // Release its owned process before draining the pending check and closing SQLite.
    await Promise.all([...this.probeClients].map((client) => client.close()));
    await Promise.allSettled(this.pendingChecks.values());
    await Promise.all(
      [...this.logins.values()].map(async (login) => {
        clearTimeout(login.timer);
        login.view = { state: 'cancelled' };
        await login.close();
      })
    );
    this.logins.clear();
  }
}

export function officialLoginUrl(provider: Provider, value: unknown): string {
  if (['opencode', 'zcode', 'workbuddy'].includes(provider)) throw new Error('invalid_login_url');
  if (typeof value !== 'string' || value.length > 8192) throw new Error('invalid_login_url');
  const url = new URL(value);
  const domains =
    provider === 'codex'
      ? ['auth.openai.com', 'auth0.openai.com', 'chatgpt.com']
      : ['claude.ai', 'claude.com', 'platform.claude.com', 'console.anthropic.com'];
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !domains.includes(url.hostname) ||
    !url.pathname.includes('oauth')
  )
    throw new Error('invalid_login_url');
  return url.href;
}
