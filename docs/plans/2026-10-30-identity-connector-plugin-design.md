# 身份、设备与连接器的插件设计

日期：2026-10-30。状态：实施中（2026-10-31），各项设计不代表均已接通或通过验收。

实施状态不由本文的设计条目代表。2026-10-31 核对：第 14 节第 3 步已接入桌面及移动受信宿主，本机账号入口已退出；历史域迁移、整仓检查和最终设备清理验收仍在进行。已验证部分与剩余接入项见[客户端本机所有者迁移记录](../reviews/2026-10-30-client-local-owner-migration.md)。

本文把以下两份设计落到 Cordis 插件机制上，与它们冲突时以本文为准：

- [人、企业、多端与多设备的身份与归属架构](2026-10-30-person-enterprise-multi-device-architecture.md)
- [连接器架构](2026-10-30-connector-architecture.md)

装配骨架沿用 [单一 Cordis 架构升级设计](2026-10-29-cordis-only-composition-design.md)：四级作用域（根、代次、会话、执行）、条目角色（`authority`、`required`、`optional`）、导出名单、组合声明、`hostFacts`、不可信插件代理。

## 1. 已定事项

| 事项                             | 决定                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 身份条目的位置                   | 留在 `packages/identity`，模块名 `@keeco/identity/<条目>`，与现有 `@keeco/identity/account-identity` 一致                                                                                                                                                                                               |
| 连接引擎的位置                   | 留在 `packages/plugins/src/builtin/connections/service`（包名 `@keeco/connections`），子入口 `@keeco/connections/<条目>`                                                                                                                                                                                |
| 提供方包的位置                   | 从 `builtin/connections/<提供方>` 移到 `packages/plugins/src/builtin/connectors/<提供方>/`，模块名 `@keeco/plugins/builtin/connectors/<提供方>/<入口>`；不建独立 workspace 包，沿用受信模块注册和发布封存                                                                                               |
| 契约放在哪里                     | 纯数据类型和 Zod 模式（主体、决定、提供方清单、操作清单、授权步骤）放 `@keeco/contracts`，前端可用；含函数的运行时接口放各自服务包（`@keeco/identity`、`@keeco/connections`）                                                                                                                           |
| `identity.mode`                  | 第 3 步上线后不再生效，启动时告警一个版本，下一个版本删除                                                                                                                                                                                                                                               |
| 服务名                           | `ctx.principal`、`ctx.authorization`、`ctx.credentials`、`ctx.connections`、`ctx.egress`、`ctx.hostFacts`、`ctx.accounts`、`ctx.memberships`、`ctx.managementSessions`、`ctx.deviceRegistry`、`ctx.device`、`ctx.deviceTrust`、`ctx.accountLinks`、`ctx.connectorEvents`；已核对 Context 上没有同名服务 |
| 现有 `ctx.identityAuthorization` | 保留为内部实现，以评估器接入 `ctx.authorization`；业务插件不再直接注入它                                                                                                                                                                                                                                |

## 2. 插件使用规则

1. **差异由装配决定。** 业务代码中不出现 `identity.mode`、`isDesktop` 等判断。平台差异只从 `ctx.hostFacts` 读取。
2. **一个权威事实一个提供方。** 同名服务只能有一个条目提供；`authority` 条目只能在根作用域，不能被部署 patch 或用户停用。
3. **扩展点 = 注册表服务 + `ctx.effect`。** 每个注册函数返回撤销函数；插件在 `apply` 中用 `ctx.effect(() => ctx.X.register(def))` 注册，Fiber 释放即撤回。同一 id 重复注册时抛错，后注册的条目加载失败，在插件状态中显示冲突。
4. **依赖只能经 `inject`。** 禁止 `ctx.get()`、`runtime.context.X`。子作用域只能读取导出名单中的服务。
5. **服务、存储和连接器实现在根作用域；工具在代次作用域。** 根作用域同一时刻只有一个连接器实现；代次中的工具可以新旧并存。
6. **数据比插件活得久。** 卸载连接器、认证方式或提供方条目，只让相关能力不可用，不删除连接、凭据和同步数据。
7. **缺失即拒绝。** 资源类型没有评估器时，授权返回 `unavailable`；连接器没有对应提供方时，状态为 `provider_missing`，不能调用。
8. **不可信代码不进树**，见第 10 节。

## 3. 条目清单

“W/D/M/K”表示 Web、桌面、移动、worker 四个配置文件是否装载。

### 3.1 身份与授权

| 条目（模块名）                          | 源码位置                                                                                       | 作用域 | 角色      | inject                                       | provide              | W   | D   | M   | K   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- | ------ | --------- | -------------------------------------------- | -------------------- | --- | --- | --- | --- |
| `@keeco/identity/authorization`         | `packages/identity/src/authorization-port.ts`（新）                                            | root   | authority | `storage`                                    | `authorization`      | ✓   | ✓   | ✓   | ✓   |
| `@keeco/identity/account-principal`     | `packages/identity/src/account-principal.ts`（新，包装 `apps/api/src/session-auth.ts` 的解析） | root   | authority | `storage`, `accounts`, `http`                | `principal`          | ✓   |     |     |     |
| `@keeco/identity/local-owner-principal` | `packages/identity/src/local-owner-principal.ts`（新）                                         | root   | authority | `storage`, `device`, `http`                  | `principal`          |     | ✓   | ✓   |     |
| `@keeco/identity/run-principal`         | `packages/identity/src/run-principal.ts`（新）                                                 | root   | authority | `storage`, `runLedger`                       | `principal`          |     |     |     | ✓   |
| `@keeco/identity/accounts`              | 由 `account-identity-plugin.ts` 演进                                                           | root   | authority | `storage`, `credentials`                     | `accounts`           | ✓   |     |     |     |
| `@keeco/identity/enterprise`            | 由 `team-spaces-plugin.ts`、`authorization-plugin.ts` 演进                                     | root   | required  | `storage`, `authorization`                   | `memberships`        | ✓   |     |     | ✓   |
| `@keeco/identity/management`            | `management-sessions.ts`                                                                       | root   | required  | `storage`, `accounts`, `http`                | `managementSessions` | ✓   |     |     |     |
| `@keeco/identity/device-registry`       | 由 `device-access-pg.ts`、`device-trust-pg.ts` 演进                                            | root   | required  | `storage`, `accounts`, `http`                | `deviceRegistry`     | ✓   |     |     |     |
| `@keeco/identity/relay`                 | 由 `connections/service/src/peer-relay.ts` 移入                                                | root   | optional  | `deviceRegistry`, `http`                     | `relay`              | ✓   |     |     |     |
| `@keeco/identity/device`                | `packages/identity/src/device-identity.ts`（新）                                               | root   | authority | `storage`, `hostFacts`                       | `device`             |     | ✓   | ✓   |     |
| `@keeco/identity/device-trust`          | 由 `device-trust-sqlite.ts`、`peer-trust-sqlite.ts`、`peer-authorization-sqlite.ts` 演进       | root   | required  | `storage`, `device`, `authorization`         | `deviceTrust`        |     | ✓   | ✓   |     |
| `@keeco/identity/account-link`          | 由 `account-connections-sqlite.ts` 演进                                                        | root   | required  | `storage`, `device`, `credentials`, `egress` | `accountLinks`       |     | ✓   | ✓   |     |

worker 装 `enterprise`，因为执行时的授权需要企业资源评估器；它不装登录、管理会话和 HTTP 路由。

### 3.2 连接

| 条目（模块名）                         | 源码位置                                                                                                                | 作用域     | 角色      | inject                                                                                                        | provide           | W   | D   | M   | K   |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------- | --------- | ------------------------------------------------------------------------------------------------------------- | ----------------- | --- | --- | --- | --- |
| `@keeco/plugins/builtin/credentials`   | 现有                                                                                                                    | root       | authority | `storage`                                                                                                     | `credentials`     | ✓   | ✓   | ✓   | ✓   |
| `@keeco/connections`                   | `service/src/plugin.ts` 演进                                                                                            | root       | required  | `storage`, `credentials`, `authorization`, `egress`, `hostFacts`；可选 `http`、`accountLinks`、`interactions` | `connections`     | ✓   | ✓   | ✓   | ✓   |
| `@keeco/connections/egress`            | `service/src/egress.ts`（新，吸收 `http-request.ts` 的来源绑定）                                                        | root       | required  | `credentials`, `hostFacts`                                                                                    | `egress`          | ✓   | ✓   | ✓   | ✓   |
| `@keeco/connections/tools`             | 由 `packages/execution-plane/src/connector-target.ts` 移入                                                              | generation | required  | `connections`                                                                                                 | 向 `tools` 注册   | ✓   | ✓   | ✓   | ✓   |
| `@keeco/connections/auth-device-code`  | `service/src/auth/device-code.ts`（新）                                                                                 | root       | optional  | `connections`, `egress`                                                                                       | 注册认证方式      | ✓   | ✓   | ✓   |     |
| `@keeco/connections/auth-oauth-pkce`   | `service/src/auth/oauth-pkce.ts`（由飞书 `oauth.ts`、`web-auth.ts` 和 `apps/api/src/repository-authorization.ts` 合并） | root       | optional  | `connections`, `egress`, `http`                                                                               | 注册认证方式      | ✓   | ✓   |     |     |
| `@keeco/connections/auth-secret-input` | `service/src/auth/secret-input.ts`（新）                                                                                | root       | optional  | `connections`                                                                                                 | 注册认证方式      | ✓   | ✓   | ✓   |     |
| `@keeco/connections/auth-cli`          | `service/src/auth/cli.ts`（由腾讯 `tencent-cli-auth.ts`、`calendar-cli-auth.ts` 抽出）                                  | root       | optional  | `connections`, `hostFacts`                                                                                    | 注册认证方式      |     | ✓   |     |     |
| `@keeco/connections/auth-mcp`          | `service/src/auth/mcp.ts`（新）                                                                                         | root       | optional  | `connections`, `egress`, `http`                                                                               | 注册认证方式      | ✓   | ✓   | ✓   |     |
| `@keeco/connections/webhooks`          | `service/src/events/webhooks.ts`（新）                                                                                  | root       | optional  | `connections`, `http`                                                                                         | `connectorEvents` | ✓   |     |     |     |
| `@keeco/connections/polling`           | `service/src/events/polling.ts`（由会议日程 60 秒轮询抽出）                                                             | root       | optional  | `connections`                                                                                                 | `connectorEvents` |     | ✓   | ✓   |     |

worker 不装认证方式：授权流程只在面向用户的宿主上发起，worker 只调用已有连接。

### 3.3 提供方包

| 条目                                                | 作用域 | 角色     | inject                                          | W   | D   | M   | K   |
| --------------------------------------------------- | ------ | -------- | ----------------------------------------------- | --- | --- | --- | --- |
| `@keeco/plugins/builtin/connectors/feishu/provider` | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |
| `…/feishu/calendar`                                 | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |
| `…/feishu/events`                                   | root   | optional | `connectorEvents`                               | ✓   | ✓   | ✓   |     |
| `…/feishu/login`                                    | root   | optional | `accounts`, `connections`                       | ✓   |     |     |     |
| `…/feishu/channel`                                  | root   | optional | `connections`, `connectorEvents`, `credentials` | ✓   |     |     |     |
| `…/tencent-meeting/provider`                        | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |
| `…/tencent-meeting/cli`                             | root   | optional | `connections`, `hostFacts`                      |     | ✓   |     |     |
| `…/tencent-meeting/caldav`                          | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |
| `…/github/provider`                                 | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |
| `…/github/repository`                               | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |
| `…/gitee/provider`、`…/gitee/repository`            | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |
| `…/http-request/connector`                          | root   | optional | `connections`                                   | ✓   | ✓   | ✓   | ✓   |

浏览器端入口 `…/<提供方>/client` 不进服务端组合声明，由前端插件界面注册表加载（第 8 节）。

## 4. 服务接口

### 4.1 主体（`@keeco/contracts/principal`）

```ts
export interface OwnerScopeRef {
  readonly tenantId: string;
  readonly userId: string;
} // 数据库列不变

export type Principal =
  | { kind: 'account'; accountId: string; scope: OwnerScopeRef; proof: SessionProof }
  | {
      kind: 'local-owner';
      ownerId: string;
      deviceId: string;
      scope: OwnerScopeRef;
      proof: LoopbackProof;
    }
  | {
      kind: 'device';
      deviceId: string;
      onBehalfOf: { kind: 'account'; accountId: string } | { kind: 'local-owner'; ownerId: string };
      proof: DeviceProof;
    }
  | {
      kind: 'agent-run';
      runId: string;
      delegationId: string;
      initiator: Exclude<Principal, { kind: 'agent-run' }>;
      scope: OwnerScopeRef;
    }
  | { kind: 'service'; serviceAccountId: string; scope: OwnerScopeRef; proof: ServiceProof };

export type PrincipalView =
  | {
      kind: 'account';
      accountId: string;
      displayName: string;
      email: string | null;
      memberships: MembershipView[];
    }
  | {
      kind: 'local-owner';
      ownerId: string;
      deviceId: string;
      deviceName: string;
      accountLinks: AccountLinkView[];
    };
```

```ts
// @keeco/identity
export interface PrincipalService {
  /** 由 http 在每个请求上调用一次；返回 null 时路由返回 401。 */
  resolve(request: IncomingRequestFacts): Promise<Principal | null>;
  /** GET /api/v1/me */
  view(principal: Principal): Promise<PrincipalView>;
  readonly kinds: readonly Principal['kind'][];
}
```

- `http` 把解析结果挂在 `request.principal` 上；路由模块不再各自调用 `resolveActor`。
- 设备经对等通道或云端设备通道来的请求，`principal` 先交给 `deviceTrust`（设备端）或 `deviceRegistry`（Web）验证设备证明，得到 `device` 主体。
- `agent-run` 由 `run-principal` 从已封存的运行授权恢复；API 进程内的执行泵也用同一个函数（`runPrincipalOf(runId)`）。

### 4.2 授权（`@keeco/contracts/authorization` + `@keeco/identity`）

```ts
export interface AuthorizationRequest {
  principal: Principal;
  action: string; // 如 'connection.create'、'connector.invoke'、'session.read'
  resource: { type: string; id: string | null; scope: OwnerScopeRef };
  context?: {
    sessionId?: string;
    projectId?: string;
    dataClasses?: DataClass[];
    operation?: string;
  };
}

export type Decision =
  | {
      effect: 'allow';
      decisionId: string;
      policyVersion: string;
      expiresAt: string | null;
      obligations: Obligation[];
    }
  | { effect: 'deny'; decisionId: string; reason: string }
  | { effect: 'step_up'; decisionId: string; method: 'password' | 'device-presence' }
  | { effect: 'approval_required'; decisionId: string; approval: ApprovalKind }
  | {
      effect: 'unavailable';
      decisionId: string;
      reason: 'no_evaluator' | 'remote_authority' | 'authority_offline';
    };

export type Obligation =
  | { kind: 'audit' }
  | { kind: 'egress-check'; dataClasses: DataClass[] }
  | { kind: 'enterprise-cache'; tenantId: string } // 结果按企业来源缓存存放
  | { kind: 'budget'; fundingSourceId: string };

export interface AuthorizationService {
  authorize(request: AuthorizationRequest): Promise<Decision>;
  evaluator(resourceType: string, evaluator: ResourceEvaluator): () => void;
}

export interface ResourceEvaluator {
  /** 该资源类型的数据归哪个权威；与本宿主不符时，端口直接返回 remote_authority。 */
  readonly authority: 'device' | 'account';
  evaluate(request: AuthorizationRequest): Promise<Decision>;
}
```

判断顺序固定：

1. 找资源类型的评估器；没有则 `unavailable/no_evaluator`。
2. 评估器的权威与本宿主不符（如设备上判断企业资源）：`unavailable/remote_authority`，调用方改走 `accountLinks.remote.call`。
3. 主体是 `agent-run`：先由委托评估器校验委托是否有效、是否覆盖此动作；再用 `initiator` 调资源评估器；两者取交集（任一拒绝即拒绝，义务合并）。
4. 其他主体直接调资源评估器。
5. 所有结果写审计；`allow` 的有效期不超过评估器给出的期限。

### 4.3 连接（`@keeco/connections`）

```ts
export interface ConnectionsService {
  // 注册表
  provider(def: ProviderDefinition): () => void;
  connector(def: ConnectorDefinition): () => void;
  authMethod(def: AuthMethodDefinition): () => void;

  // 提供方应用
  listApps(principal: Principal, providerId: string): Promise<ProviderAppView[]>;
  saveApp(principal: Principal, input: ProviderAppInput): Promise<ProviderAppView>; // 企业应用只在 Web，需企业管理员

  // 授权尝试
  beginAuth(
    principal: Principal,
    input: {
      providerId: string;
      appId?: string;
      method?: string;
      operations: string[];
      connectionId?: string;
      returnTo: ReturnTo;
    }
  ): Promise<AuthAttemptView>;
  continueAuth(
    principal: Principal | null,
    attemptId: string,
    input: AuthStepInput
  ): Promise<AuthAttemptView>; // OAuth 回调时 principal 为 null，靠 state 绑定
  cancelAuth(principal: Principal, attemptId: string): Promise<void>;

  // 连接
  list(
    principal: Principal,
    filter?: { providerId?: string; connectorId?: string }
  ): Promise<ConnectionView[]>;
  setOperations(
    principal: Principal,
    connectionId: string,
    operations: string[]
  ): Promise<ConnectionView | { kind: 'scope_required'; attempt: AuthAttemptView }>;
  disconnect(principal: Principal, connectionId: string): Promise<ConnectionView>;

  // 执行
  resolve(
    principal: Principal,
    input: {
      connectorId: string;
      operation: string;
      sessionId?: string;
      projectId?: string;
      connectionId?: string;
    }
  ): Promise<ResolveResult>;
  invoke(
    principal: Principal,
    input: {
      connectionId: string;
      connectorId: string;
      operation: string;
      input: unknown;
      call: SealedCallAuthority;
      signal: AbortSignal;
    }
  ): Promise<ConnectorReceipt>;
}

export type ResolveResult =
  | { kind: 'local'; connectionId: string }
  | { kind: 'remote'; connectionId: string; linkId: string } // 企业共享或云端个人连接，经账号关联调用
  | {
      kind: 'required';
      reason: 'none' | 'choose' | 'scope' | 'reauth' | 'provider_missing' | 'host_unsupported';
      candidates: ConnectionView[];
    };
```

连接解析顺序：显式 `connectionId` → 会话偏好 → 项目偏好 → 全局偏好 → 唯一可用的本机个人连接 → 唯一可见的远端连接 → `required`。

### 4.4 提供方、连接器、认证方式

```ts
// 数据部分（ProviderManifest、OperationManifest）在 @keeco/contracts，前端用于渲染
export interface ProviderDefinition {
  id: string; // 'feishu'、'github'
  title: string;
  appTypes: ('product' | 'enterprise' | 'personal')[];
  clientTypes: ('public' | 'confidential')[];
  authMethods: string[]; // 按优先级排列
  applicationRequired?: boolean; // 默认 true；仅 secret-input 可显式为 false
  secretInput?: { fields: { name: string; label: string; secret: boolean }[] };
  scopes: Record<string, { title: string; dataClasses: DataClass[] }>;
  endpoints: {
    authorize?: string;
    token?: string;
    deviceCode?: string;
    revoke?: string;
    origins: string[];
  };
  productApp?: { clientId: string; clientType: 'public' }; // 随客户端分发的公开客户端；机密客户端只能经 saveApp 写在云端
  hooks: {
    accountInfo(
      fetch: AuthorizedFetch
    ): Promise<{ subject: string; label: string; tenantKey?: string }>;
    revoke?(fetch: AuthorizedFetch): Promise<void>;
    injectCredential?(credential: unknown, request: Request): Request; // 默认 Bearer
  };
}

export interface OperationDefinition {
  id: string;
  title: string;
  version: string;
  effect: 'none' | 'idempotent' | 'external-unknown';
  requiredScopes: string[];
  dataClasses: DataClass[]; // 'personal-read' | 'enterprise-read' | 'external-write' | 'message-send'
  resourceType: string; // 如 'feishu.calendar'，企业按此写策略
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  timeoutMs: number;
}

export interface ConnectorDefinition {
  id: string;
  provider: string;
  version: string;
  hostRequirements?: {
    platform?: string[];
    arch?: string[];
    cli?: { name: string; versionRange: string };
  }[];
  operations: OperationDefinition[];
  needsSecret?: boolean; // 只允许受信内置包（如 CLI 托管）
  resultFailure?(operation: string, output: unknown): ConnectorFailure | null;
  invoke(operation: string, input: unknown, exec: ConnectorExec): Promise<unknown>;
}

export interface ConnectorExec {
  fetch: AuthorizedFetch; // 只能访问 provider.endpoints.origins
  signal: AbortSignal;
  markEffectStarted(): void; // 沿用现有写边界
  authority: SealedCallAuthority; // 运行、调用、幂等键
  secret?: () => Promise<unknown>; // 仅 needsSecret
}

export interface AuthMethodDefinition {
  id: string; // 'device-code' | 'oauth-pkce' | 'secret-input' | 'cli' | 'mcp'
  available(provider: ProviderDefinition, app: ProviderAppView | null, host: HostFacts): boolean;
  begin(attempt: AttemptHandle): Promise<AuthStep>;
  continue(attempt: AttemptHandle, input: AuthStepInput): Promise<AuthStep | AuthResult>;
  cancel?(attempt: AttemptHandle): Promise<void>;
}

export type AuthStep =
  | { kind: 'open-url'; url: string }
  | {
      kind: 'show-code';
      userCode: string;
      verificationUri: string;
      intervalSec: number;
      expiresAt: string;
    }
  | { kind: 'secret-form'; fields: { name: string; label: string; secret: boolean }[] }
  | { kind: 'run-cli'; command: string; status: 'waiting' }
  | { kind: 'waiting' };

export interface AuthResult {
  kind: 'completed';
  credential: unknown; // 由 connections 写入 credentials，认证方式不自行保存
  grantedScopes: string[];
  expiresAt: string | null;
}

export interface AttemptHandle {
  readonly id: string;
  readonly provider: ProviderDefinition;
  readonly app: ProviderAppView;
  readonly requestedScopes: string[];
  readonly fetch: AuthorizedFetch; // 只能访问提供方端点，未带用户凭据
  putSecret(key: string, value: unknown): Promise<void>; // 设备码、PKCE verifier；存于 credentials 的 connection-attempt/<id>
  getSecret(key: string): Promise<unknown>;
}
```

### 4.5 出站网关与平台事实

```ts
export interface EgressService {
  /** 只有 connections 调用；连接器拿到的是这里返回的 fetch。 */
  bind(input: {
    connectionId: string;
    provider: ProviderDefinition;
    operation: OperationDefinition;
    call: SealedCallAuthority;
    obligations: Obligation[];
  }): AuthorizedFetch;
}

export interface HostFacts {
  profile: 'web' | 'desktop' | 'mobile' | 'worker';
  platform: 'darwin' | 'win32' | 'linux' | 'ios' | 'android';
  arch: 'arm64' | 'x64';
  publicIngress: boolean; // 能否接收提供方 Webhook
  loopbackCallback: boolean; // 能否监听回环地址接收 OAuth 回调
  keystore: 'secure-enclave' | 'android-keystore' | 'tpm' | 'keychain' | 'server-kms' | 'none';
  clis: Record<string, { version: string; sha256: string }>;
}
```

出站网关每次请求：校验目标来源属于 `provider.endpoints.origins`；禁止跨来源重定向；读取凭据并用 `injectCredential` 注入；收到 401 时经刷新协调器刷新一次（跨进程租约、比较凭据版本）后重试一次；检查 `egress-check` 义务中的数据类别；记录审计。

HTTP 等逐连接指定服务的受信提供方可声明 `hooks.connectionOrigins(credential)`，来源从当前受权凭据推导，不向连接器暴露凭据。若同时声明静态来源，两者取交集。受信 `transport.prepare` 只进行 DNS/有界请求体准备；网关随后持久化 prepared 审计，重新核验当前主体授权、策略义务、凭据版本与动态来源，注入凭据后才标记副作用并同步调用 `send`。`send` 不再做异步准备。上述运行钩子和 transport 不进入浏览器清单，第三方连接器不得注册。

HTTP 原生 transport 仅 HTTPS，拒绝 URL 用户密码与 IP 字面量，全部 DNS 结果须为公网地址；按已核验 IP 拨号并固定 TLS servername、强制证书校验及 Host，使用独立请求连接。有界请求/响应与取消覆盖 DNS、发送和完整响应读取；HTTP 设置 `redirectPolicy: 'manual'`，返回重定向响应而不追随。操作 2.0.0 显式声明 `http.request` 范围与 `http.service` 资源，GET/POST 分别声明读取/外部写数据类；历史 1.0.0 绑定不能静默套用新权限语义。HTTP 提供方只注册原生操作，不同时注册不同语义的旧运行适配器；旧实现仍被其他待迁移提供方复用。历史密文和引用的可恢复迁移、所有桥接退役及真实提供方验收须另以代码与证据确认。

GitHub/Gitee 的原生 `github-repository` / `gitee-repository` 条目以 2.0.0 语义提供仓库列表、详情、分支及合并请求列表、详情、文件差异。只读协议复用原解析，通过 AuthorizedFetch 固定提供方来源，不接触令牌；提供方复用上述受信 HTTPS transport。文件差异在读取前后核验 head/base，保留不完整标记；每次请求重新通过网关授权与凭据核验。当前旧桥仍承载待迁移的宿主与写操作，不能将这些只读入口视为完整仓库迁移或第 14 节真实账号闭环已验收。

## 5. 存储

SQLite（设备）由 `@keeco/connections` 自己的存储类建表；PostgreSQL（Web、worker）经 `migrations/NNNN_connections_core.sql` 建在 `keeco` schema 中。两端表结构相同。

| 表                             | 主要列                                                                                                                                                                                                                                                                                                   | 约束                                                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `connection_provider_apps`     | `id`、`provider_id`、`app_type`、`client_type`、`tenant_id`（平台应用为空）、`client_id`、`secret_ref`（机密客户端，指向 `credentials`）、`redirect_uris`、`status`、时间戳                                                                                                                              | `UNIQUE(provider_id, tenant_id, client_id)`；`client_type='confidential'` 只允许在 PG |
| `connection_external_accounts` | `id`、`provider_id`、`provider_app_id`、`subject`、`tenant_key`、`label`、`first_seen_at`                                                                                                                                                                                                                | `UNIQUE(provider_app_id, subject)`                                                    |
| `connections`                  | `id`、`tenant_id`、`user_id`、`provider_id`、`provider_app_id`、`external_account_id`、`auth_method`、`granted_scopes`、`enabled_operations`、`status`（`active`、`reauth_required`、`revoke_pending`、`revoked`）、`credential_revision`、`expires_at`、时间戳                                          | 同一归属、同一应用、同一外部账号只能有一条 `active`                                   |
| `connection_auth_attempts`     | `id`、`tenant_id`、`user_id`、`initiator_kind`、`provider_app_id`、`auth_method`、`connection_id`（重新授权时）、`requested_scopes`、`state_hash`、`return_to`、`status`（`pending`、`completed`、`failed`、`cancelled`、`expired`）、`failure_code`、`lease_owner`、`lease_until`、`expires_at`、时间戳 | 过期由清理任务标记，不删除                                                            |
| `connection_preferences`       | `tenant_id`、`user_id`、`level`（`session`、`project`、`global`）、`ref_id`、`connector_id`、`connection_id`                                                                                                                                                                                             | `PRIMARY KEY(tenant_id, user_id, level, ref_id, connector_id)`                        |
| `connection_legacy_migrations` | `connection_id`、`migration_id`、原凭据分区及密文、原状态/版本/时间、归属映射、操作范围                                                                                                                                                                                                                  | 同一连接一份原始归档；与索引原子发布，无断开级联删除                                  |

- 凭据仍在现有 `credentials` 中：连接凭据键 `connection/<connectionId>`（沿用），尝试中的秘密键 `connection-attempt/<attemptId>`，机密客户端密钥键 `provider-app/<appId>`。
- 所有 `id` 由 `newEntityId()` 生成。
- 迁移现有连接：一次性读取 `connection/<id>` 密封记录，写出 `connections` 索引行；`ownerAccountId` 按归属映射回 `(tenant_id, user_id)`。原密封记录不删除。现有飞书连接中复制的应用密钥迁成一条个人提供方应用，连接改为引用它。

连接索引的 `display_label` 是非秘密展示元数据：认证完成时与凭据、连接索引和尝试状态在同一事务发布；HTTP 服务使用规范化来源地址，外部账号使用认证阶段确认的名称，历史迁移使用原 `account_label`。列表和调用准备只读取该索引，不为展示名称提前打开凭据。升级仅从同引用的外部账号或迁移回执回填已知名称；没有依据时保留缺失，不能伪造名称、秘密指纹或外部账号。

外部账号主体必须来自提供方可验证的稳定 ID；GitHub/Gitee 的登录名只作标签，缺少有效账号 ID 时认证失败，不用登录名替代。已绑定外部账号的连接重新授权时必须保持该绑定，认证流程与数据库原子提交均核验，防止新账号凭据继承原连接的操作授权和运行引用。账号改名可更新标签；更换外部账号应创建新连接。历史错误主体的纠正仍须受控迁移，不在重新授权时自动改写。

同租户的连接索引一旦接管某个 ID，旧服务不得继续按该 ID 管理或调用旧密封记录；目录过滤不构成旧执行权威退役。旧管理修改前后、身份复核后与进入提供方前均检查接管状态；已有数据库事务的检查复用同一连接。实际迁移须与旧凭据写入使用同一锁，在数据库事务中保留原密文、归属和权限映射的审计回执并发布索引。不能只插索引就把旧封装当作原生凭据，也不能为迁移静默扩大授权；新操作权限未经确认的记录须重新授权。这些约束不代表历史迁移已完成，实际状态以实现记录和隔离验收为准。

迁移原子存储保持原 `connection/<id>` 密文不变，并在回执中保存同一密文及其 AAD 地址。后续明确重新授权可通过既有认证提交更新原键，原始归档继续保留；迁移重复执行不再解释已更新的原生凭据。仅允许初始导入为 `reauth_required` 或沿用 `revoked`，新范围为空、旧操作范围保留，不能导入为可直接执行的 `active`。成功迁移后的恢复必须核对后续授权、撤销及引用，不得直接用旧密文覆盖新状态。存储契约的隔离验证不等于提供方归属映射、宿主接线或历史数据迁移已经完成。

## 6. HTTP 路由

全部由 `@keeco/connections` 和身份条目经 `http` 登记，Fiber 释放即摘除。

| 路由                                             | 条目                    | 说明                                                                                                           |
| ------------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/me`                                 | 当前 `principal`        | 返回 `PrincipalView`                                                                                           |
| `POST /api/v1/auth/local-host`                   | `local-owner-principal` | 取代 `/auth/local-default`；只接受回环和受信宿主通道                                                           |
| `GET /api/v1/connections/providers`              | `connections`           | 已注册的提供方、连接器、可用认证方式，以及本宿主上的可用性和原因                                               |
| `GET /api/v1/connections`                        | `connections`           | 当前主体可见的连接（本机加远端）                                                                               |
| `POST /api/v1/connections/:id/migrate`           | `connections`           | 显式迁移历史连接；无请求体，当前人类主体通过统一授权及原密封记录所有者核验，返回同 ID 和待重新授权或已撤销状态 |
| `POST /api/v1/connections/attempts`              | `connections`           | 发起授权，返回第一个 `AuthStep`                                                                                |
| `GET /api/v1/connections/attempts/:id`           | `connections`           | 查询进度（前端轮询或订阅）                                                                                     |
| `POST /api/v1/connections/attempts/:id/continue` | `connections`           | 提交安全输入、确认 CLI 完成等                                                                                  |
| `DELETE /api/v1/connections/attempts/:id`        | `connections`           | 取消                                                                                                           |
| `GET /api/v1/connections/oauth/callback`         | `auth-oauth-pkce`       | 统一回调，按 `state` 找到尝试                                                                                  |
| `PATCH /api/v1/connections/:id/operations`       | `connections`           | 打开或关闭操作；范围不足时返回补充授权的尝试                                                                   |
| `DELETE /api/v1/connections/:id`                 | `connections`           | 断开：本地立即不可用，提供方撤销失败时进入 `revoke_pending` 并重试                                             |
| `GET/POST /api/v1/connections/apps`              | `connections`           | 提供方应用；企业应用仅 Web 且需企业管理员                                                                      |
| `POST /api/v1/connections/events/:providerId`    | `webhooks`              | 提供方 Webhook 入口，仅 Web                                                                                    |

历史迁移入口不随列表读取或宿主启动自动执行。当前主体身份在迁移前及凭据锁内核验，锁内身份读取复用持有的数据库连接；重复迁移同时核对回执上的所有者种类与 ID，不能只凭相同内部范围认领旧回执。具体提供方必须具备已验证的操作、应用和外部账号映射规则，缺少规则时明确拒绝并保留旧记录。HTTP 个人连接可保持原 get/post 子集、空新范围进入重新授权；这不代表组织共享记录、OAuth 提供方、成功迁移后的受控恢复及客户端入口已完成。

飞书个人旧 OAuth 连接已补后端显式迁移规则：仅受信 Web/worker 的 account 主体可使用，同时要求连接授权及个人应用管理授权；应用、应用秘密、外部账号、原密文归档和同 ID 连接索引在同一事务提交。原操作子集保留、新范围为空，状态为待重新授权或原已撤销。既有个人应用须匹配所有者、提供方、clientId、机密类型、状态及实际秘密，复用时保留原凭据分区；既有外部账号保持 subject/tenant，不覆盖秘密或认领他人应用。提交复核观察到的密文，竞争创建失败可显式重试。隔离 SQLite 与 PG 服务契约已覆盖回滚、秘密变化冲突与原身份重新授权，PG 使用真实账号身份和双连接池；共享页面与实际 Web/隔离 PG 浏览器已覆盖失败重试、取消重开、同 ID 授权和窄屏键盘。飞书 HTTP 为受控协议数据，真实飞书、组织映射及受控恢复仍未完成，不能据此宣称完整旧飞书迁移通过。

目录按连接器返回宿主上的 `legacyMigrationAvailable`；页面不按提供方名称推断能力，实际提交仍检查主体、权限、密文和映射声明。迁移需要审批时的 HTTP 202 不是成功，客户端保留原记录并呈现审批状态。Web/本机组合根仅把旧服务授权并入服务连接列表；设备库存由设备权威和设备页面保留，这不代表所有旧设备桥已退役。

## 7. 关键流程

### 7.1 桌面启动

1. 宿主创建根 Context，提供 `hostFacts`。
2. 按顺序挂载根作用域权威条目：`storage` → `credentials` → `device` → `principal` → `authorization`。任一失败，宿主拒绝启动并显示启动错误。
3. 挂载必需条目：`http`、`connections`、`egress`、`deviceTrust`、`accountLinks`。失败同样拒绝启动。
4. 挂载可选条目：认证方式、提供方、连接器、事件来源。失败只在插件状态中显示，不阻断启动。
5. 业务条目注册各自的资源评估器。
6. 创建代次作用域，`@keeco/connections/tools` 读取已注册的连接器并注册工具。
7. 启动校验输出每个条目的状态、缺失依赖、注册冲突。

### 7.2 一次 HTTP 请求

`http` 收到请求 → `principal.resolve()` → 为空则 401（桌面端前端随即调用 `/auth/local-host`）→ 路由读取 `request.principal` → 领域服务调用 `authorization.authorize()` → 按决定执行或返回 403、需要审批、需要验证。

### 7.3 在桌面连接 GitHub（设备码）

1. 用户在 GitHub 插件详情点“连接”，前端调用 `POST /connections/attempts { providerId: 'github', operations: ['repository.list', 'repository.read'] }`。
2. `connections`：
   - 授权 `connection.create`（本机所有者对本机个人范围默认允许）；
   - 选应用：个人应用 → 已关联账号可用的企业应用（需远端执行，设备端不选）→ 产品应用；
   - 选认证方式：按 `provider.authMethods` 顺序，取第一个已注册且 `available()` 为真的，此处为 `device-code`；
   - 计算所需范围：所选操作 `requiredScopes` 的并集；
   - 写入尝试记录，调用 `begin()`。
3. `auth-device-code` 经 `attempt.fetch` 请求设备码，`device_code` 存入 `attempt.putSecret`，返回 `show-code`。
4. 前端显示验证码和“打开 GitHub”链接，并按 `intervalSec` 查询进度。`connections` 用尝试记录上的租约保证同一时刻只有一个进程在轮询提供方。
5. 拿到令牌后 `continue()` 返回 `AuthResult`。`connections` 依次：用新令牌调 `hooks.accountInfo` 取得外部账号；同一归属、应用、外部账号已有连接时更新凭据（重新授权），否则新建连接；凭据写入 `connection/<id>`；索引行记录提供方实际授予的范围；尝试标记完成。
6. 前端显示账号名和已打开的操作。
7. 失败处理：用户拒绝或超时，尝试以 `failed`/`expired` 结束，前端显示原因和“重试”。进程重启后尝试记录仍在，轮询继续。

无需应用的秘密连接（2026-10-31 契约补充）：HTTP 服务等仅凭令牌的提供方须显式声明 `applicationRequired: false`，当前只允许 `secret-input`。共享表单读取提供方的 `secretInput.fields`；HTTP 服务收集 HTTPS 服务地址与秘密令牌，服务地址归一为来源，调用时仍须校验来源、DNS 公网地址和固定目标地址。未声明的提供方继续要求真实应用；OAuth 和设备码认证不接受空应用。

此类连接没有发行方应用或外部账号权威时，尝试的 `provider_app_id` 与连接的 `provider_app_id` / `external_account_id` 保持空值，不创建占位应用或按令牌散列合并账号。每次新连接由后端分配独立 UUID v7；重授权必须显式指向原连接，保留其 ID 与应用绑定。历史已绑定真实应用的 HTTP 连接仍沿用原应用。原子发布必须用空值安全的比较核验尝试、原连接绑定、租约、期限、撤销及凭据版本；空值不能作为忽略应用匹配的通配符。此补充不是 HTTP 原生出站迁移或真实提供方验收已完成的声明。

### 7.4 会话中智能体调用飞书日历

1. 本宿主装有 `feishu/calendar` 且满足宿主要求时，代次中的 `connector.feishu-calendar.read-events` 工具对会话可见；是否已有连接不影响可见性，这样模型可以触发“需要连接”。
2. 模型调用工具 → `@keeco/connections/tools` → `connections.resolve(agent-run 主体, …)`。
3. 解析结果为 `required` 时：经 `interactions` 创建 `connection-required` 交互，运行暂停；浏览器端由 `session.connection-required` 插槽渲染卡片，用户可在卡片中连接（走 7.3 的流程）或选择已有连接；交互完成后运行恢复，工具调用重新派发。
4. `authorize(agent-run, 'connector.invoke', { type: 'feishu.calendar', id: connectionId })`：委托与发起人权限取交集。
5. 检查范围：`requiredScopes ⊆ granted_scopes`，否则以 `required/scope` 回到第 3 步，走增量授权。
6. 有副作用的操作按现有 `ctx.approval` 审批。
7. `connections.invoke` → `egress.bind` → `connector.invoke(op, input, exec)` → 回执写入账本。结果不明的写操作沿用现有语义：停止运行，不自动重放。

### 7.5 设备使用企业共享连接

1. `resolve` 在设备上返回 `{ kind: 'remote', linkId }`。可见的远端连接来自 `accountLinks` 定期同步的目录，只含引用，不含凭据。
2. `connections.invoke` 改为调用 `accountLinks.remote.call('connections.invoke', …)`，请求用设备密钥签名，带持有证明。
3. 云端把请求解析为 `device` 主体（代表已关联账号），在云端授权、审批并执行。
4. 结果带 `enterprise-cache` 义务返回设备，设备存入该企业的来源缓存，断开连接或离开企业时清除。

## 8. 前端

- 设置中的“连接”和插件详情中的账号管理使用同一个通用连接对话框，按 `AuthStep.kind` 渲染，不再按提供方硬编码。
- 首页待处理连接与会话复用同一连接卡片、请求 ID、摘要和版本。首页聚合只从现有运行请求权威读取待处理项，支持只有连接请求而没有消息条目的会话及原生子任务；发现候选不授予可见性或操作权。会话成员／历史边界和当前账号／本机所有者证明复核后才返回，不复制授权账本，不由浏览器扫描全部会话。来源返回原会话，失败保留选择并允许重试。
- 提供方需要定制的界面经 `uiSurfaces` 插槽贡献：

| 插槽                                      | 用途                     | 例子                                       |
| ----------------------------------------- | ------------------------ | ------------------------------------------ |
| `connections.app-form.<providerId>`       | 填写个人或企业提供方应用 | 飞书自建应用的 App ID、App Secret 填写说明 |
| `connections.account-detail.<providerId>` | 连接详情中的提供方信息   | GitHub 组织列表                            |
| `session.connection-required`             | 会话中的连接卡片         | 所有提供方共用一个，由 `connections` 内置  |

- 浏览器端入口 `…/<提供方>/client` 只注册界面，不调用后端私有接口，只调用第 6 节的路由。
- 前端实施按 `product-first-frontend` 技能执行：连接入口在插件详情和会话卡片两处直达；授权等待可取消、失败可重试、返回后保留进度。

## 9. 一个提供方包：飞书

当前代码已提供 `feishu-calendar` 2.0 的两项原生读取：日历列表与日程，分别要求 `calendar:calendar:read`、`calendar:calendar.event:read`，经固定飞书来源的 AuthorizedFetch 调用；旧日历服务仅保留历史路径，未宣称完成旧连接迁移。旧 1.0 执行绑定不能沿用到 2.0。

OAuth 使用 `accounts.feishu.cn` 的授权页和 `/oauth/v3/token`，沿用共享 PKCE/attempt 权威；只发布实际返回的 scope 与有效期。应用秘密保存在提供方应用记录，连接仅保存已核验的用户令牌和身份。刷新沿用共享持久租约与原子提交，旋转 refresh token，不复制应用秘密、不扩大已授范围；撤销后不得发布迟到的刷新或只读结果。

已登记的个人或企业机密应用可在受信 Web/worker 宿主走共享 device-code：申请设备码使用 Basic，轮询 v3 使用应用秘密表单；公开客户端不读取秘密。验证地址限定提供方来源，设备码、期限和 slow_down 间隔沿用同一持久 attempt；正常停止只在原轮询已结束时释放自有租约，在途取消保留期限。桌面/移动机密应用仍拒绝，不借动态注册绕过。上述已有隔离协议和存储测试，个人旧连接另已通过实际 Web/隔离 PG 浏览器路径；真实飞书授权、桌面可用公开客户端或远端连接、登录/消息共用应用、事件来源及完整历史迁移仍待完成，下面目录中的未落地条目仍是目标设计。

飞书声明 `authorizationScopes: ['offline_access']` 作为认证生命周期范围。设置、迁移及共享会话连接入口将其与所需操作范围一并请求、在授权弹窗明确显示，用户仍须在提供方同意；操作的 `requiredScopes` 不因此增加，实际发布范围仍取提供方结果，不能把请求当作已授予。旧会话请求从当前提供方补齐认证范围，不改写持久请求指纹、原操作范围或已有选择；弹窗打开期间范围变化会取消旧尝试并按新范围重新发起，范围顺序变化不重启。此路径已有隔离宿主、存储及浏览器验证，不代表真实飞书或模型续行已验收。

```text
packages/plugins/src/builtin/connectors/feishu/
├─ provider.ts   提供方定义：端点、范围目录、应用类型、认证方式顺序 ['device-code', 'oauth-pkce']
├─ calendar.ts   日历连接器：list-calendars、read-events
├─ events.ts     Web 注册 Webhook 来源，设备注册轮询来源（按 connectorEvents 实际提供方决定）
├─ login.ts      仅 Web：向 accounts 注册飞书登录方式，使用企业提供方应用
├─ channel.ts    仅 Web：飞书消息通道，使用同一个企业提供方应用
└─ client/       浏览器：应用填写说明、账号详情
```

```ts
// provider.ts
export function feishuProviderPlugin(): Plugin.Object {
  return {
    name: 'keeco-connector-feishu-provider',
    inject: ['connections'],
    apply(ctx) {
      ctx.effect(() => ctx.connections.provider(feishuProvider), 'feishu-provider');
    }
  };
}

// calendar.ts
export function feishuCalendarPlugin(): Plugin.Object {
  return {
    name: 'keeco-connector-feishu-calendar',
    inject: ['connections'],
    apply(ctx) {
      ctx.effect(
        () =>
          ctx.connections.connector({
            id: 'feishu-calendar',
            provider: 'feishu',
            version: '2.0.0',
            operations: [listCalendars, readEvents],
            async invoke(operation, input, exec) {
              const response = await exec.fetch(eventsUrl(operation, input), {
                signal: exec.signal
              });
              return parseFeishu(response);
            }
          }),
        'feishu-calendar'
      );
    }
  };
}
```

- 连接器只注入 `connections`，不依赖提供方条目的挂载顺序；提供方未注册时，连接器状态为 `provider_missing`。
- 登录、消息通道、日历共用 `connection_provider_apps` 中的同一条企业应用，各自申请自己的范围，授权互不连带。
- 腾讯会议：`cli` 入口声明 `hostRequirements: [{ platform: ['darwin'], arch: ['arm64'], cli: { name: 'tmeet', versionRange: '…' } }]`，不满足时照常挂载，`/connections/providers` 返回“此设备不可用”及原因；`caldav` 用 `secret-input`。
- GitHub：认证方式顺序 `['device-code', 'oauth-pkce']`，桌面端用产品公开客户端走设备码，不再需要服务端密钥文件。

## 10. 不可信连接器

- 第三方连接器只能提交清单和操作实现，在沙箱子进程中执行。
- 树内代理条目 `@keeco/connections/sandbox-proxy`（代次作用域，`optional`）代为向 `connections` 注册清单中的操作；每次调用照常经授权、范围检查、审批和出站网关，子进程只收到出站网关转发的响应，看不到令牌。
- 第三方连接器不能注册提供方、认证方式、登录方式、评估器、HTTP 路由或界面。
- 沙箱目前只有 macOS 实现，其他平台拒绝执行。

## 11. 生命周期与版本

| 事件           | 行为                                                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 卸载连接器入口 | 操作从注册表撤回，代次中对应工具消失；进行中的调用经 `signal` 中止，已越过写边界的记为结果不明；连接和数据保留，显示“提供方插件不可用”                                                                                                     |
| 卸载认证方式   | 用它的进行中尝试以 `cancelled` 结束；已有连接不受影响，重新授权时只能选其他可用方式                                                                                                                                                        |
| 卸载提供方入口 | 该提供方的连接器状态变为 `provider_missing`，调用拒绝；连接保留                                                                                                                                                                            |
| 卸载评估器     | 该资源类型授权一律 `unavailable`                                                                                                                                                                                                           |
| 权威条目失败   | 启动时拒绝启动；运行中失效则停止接收请求                                                                                                                                                                                                   |
| 连接器升级     | 根作用域同一时刻只有一个实现。运行绑定记录连接 ID 和操作版本；新实现中操作版本不变的照常调用；版本变化的，已启动的运行调用时拒绝并说明“操作已更新，请重新发起”，不静默改用新语义。新运行按插件版本策略解析。新版本需要更大范围时走增量授权 |
| 提供方应用更换 | 引用旧应用的连接标记 `reauth_required`，不静默切换                                                                                                                                                                                         |

## 12. 组合声明

```yaml
# bundles/identity-web.yml
entries:
  - { id: authorization, name: '@keeco/identity/authorization', scope: root, role: authority }
  - { id: accounts, name: '@keeco/identity/accounts', scope: root, role: authority }
  - { id: principal, name: '@keeco/identity/account-principal', scope: root, role: authority }
  - { id: enterprise, name: '@keeco/identity/enterprise', scope: root, role: required }
  - { id: management, name: '@keeco/identity/management', scope: root, role: required }
  - { id: device-registry, name: '@keeco/identity/device-registry', scope: root, role: required }
  - { id: relay, name: '@keeco/identity/relay', scope: root }

# bundles/identity-device.yml（桌面、移动）
entries:
  - { id: device, name: '@keeco/identity/device', scope: root, role: authority }
  - { id: authorization, name: '@keeco/identity/authorization', scope: root, role: authority }
  - { id: principal, name: '@keeco/identity/local-owner-principal', scope: root, role: authority }
  - { id: device-trust, name: '@keeco/identity/device-trust', scope: root, role: required }
  - { id: account-link, name: '@keeco/identity/account-link', scope: root, role: required }

# bundles/identity-worker.yml
entries:
  - { id: authorization, name: '@keeco/identity/authorization', scope: root, role: authority }
  - { id: principal, name: '@keeco/identity/run-principal', scope: root, role: authority }
  - { id: enterprise, name: '@keeco/identity/enterprise', scope: root, role: required }

# bundles/connections.yml（全部配置共用）
scopes:
  generation:
    exports: [connections]
entries:
  - { id: egress, name: '@keeco/connections/egress', scope: root, role: required }
  - { id: connections, name: '@keeco/connections', scope: root, role: required }
  - { id: connector-tools, name: '@keeco/connections/tools', scope: generation, role: required }

# bundles/connection-auth-web.yml
entries:
  - { id: auth-device-code, name: '@keeco/connections/auth-device-code', scope: root }
  - { id: auth-oauth-pkce, name: '@keeco/connections/auth-oauth-pkce', scope: root }
  - { id: auth-secret-input, name: '@keeco/connections/auth-secret-input', scope: root }
  - { id: auth-mcp, name: '@keeco/connections/auth-mcp', scope: root }
  - { id: webhooks, name: '@keeco/connections/webhooks', scope: root }

# bundles/connection-auth-desktop.yml
entries:
  - { id: auth-device-code, name: '@keeco/connections/auth-device-code', scope: root }
  - { id: auth-oauth-pkce, name: '@keeco/connections/auth-oauth-pkce', scope: root }
  - { id: auth-secret-input, name: '@keeco/connections/auth-secret-input', scope: root }
  - { id: auth-cli, name: '@keeco/connections/auth-cli', scope: root }
  - { id: auth-mcp, name: '@keeco/connections/auth-mcp', scope: root }
  - { id: polling, name: '@keeco/connections/polling', scope: root }

# bundles/connection-auth-mobile.yml
entries:
  - { id: auth-device-code, name: '@keeco/connections/auth-device-code', scope: root }
  - { id: auth-secret-input, name: '@keeco/connections/auth-secret-input', scope: root }
  - { id: auth-mcp, name: '@keeco/connections/auth-mcp', scope: root }
  - { id: polling, name: '@keeco/connections/polling', scope: root }

# bundles/connectors-common.yml（全部配置共用）
entries:
  - { id: feishu, name: '@keeco/plugins/builtin/connectors/feishu/provider', scope: root }
  - { id: feishu-calendar, name: '@keeco/plugins/builtin/connectors/feishu/calendar', scope: root }
  - {
      id: tencent-meeting,
      name: '@keeco/plugins/builtin/connectors/tencent-meeting/provider',
      scope: root
    }
  - {
      id: tencent-meeting-caldav,
      name: '@keeco/plugins/builtin/connectors/tencent-meeting/caldav',
      scope: root
    }
  - { id: github, name: '@keeco/plugins/builtin/connectors/github/provider', scope: root }
  - {
      id: github-repository,
      name: '@keeco/plugins/builtin/connectors/github/repository',
      scope: root
    }
  - { id: gitee, name: '@keeco/plugins/builtin/connectors/gitee/provider', scope: root }
  - {
      id: gitee-repository,
      name: '@keeco/plugins/builtin/connectors/gitee/repository',
      scope: root
    }
  - {
      id: http-request,
      name: '@keeco/plugins/builtin/connectors/http-request/connector',
      scope: root
    }

# bundles/connectors-web.yml
entries:
  - { id: feishu-events, name: '@keeco/plugins/builtin/connectors/feishu/events', scope: root }
  - { id: feishu-login, name: '@keeco/plugins/builtin/connectors/feishu/login', scope: root }
  - { id: feishu-channel, name: '@keeco/plugins/builtin/connectors/feishu/channel', scope: root }

# bundles/connectors-device.yml（桌面、移动）
entries:
  - { id: feishu-events, name: '@keeco/plugins/builtin/connectors/feishu/events', scope: root }
  - {
      id: tencent-meeting-cli,
      name: '@keeco/plugins/builtin/connectors/tencent-meeting/cli',
      scope: root
    }
```

| 配置文件 | bundle（按顺序）                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------- |
| web      | root、identity-web、connections、connection-auth-web、connectors-common、connectors-web、harness、业务           |
| desktop  | root、identity-device、connections、connection-auth-desktop、connectors-common、connectors-device、harness、业务 |
| mobile   | root、identity-device、connections、connection-auth-mobile、connectors-common、connectors-device、harness、业务  |
| worker   | root、identity-worker、connections、connectors-common、harness、业务                                             |

- `credentials`、`storage`、`http`、`hostFacts` 在 `root` bundle 中。
- 移动端装了 `tencent-meeting/cli`，但 `hostFacts.clis` 中没有 `tmeet`，所以状态是“此设备不可用”。保留它是为了让同一份界面说明原因，而不是让入口消失。
- 在单树改造完成之前，这些条目以 `PluginRegistration` 的形式挂在现有组合根（`apps/api/src/app.ts`、`apps/api/src/local-entry.ts`、`packages/execution-plane/src/worker.ts`）上，模块名与上表一致；单树完成后改为由声明装载，接口不变。

## 13. 现有代码去向

| 现有                                                                                                    | 去向                                                     | 处理                                                             |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| `apps/api/src/local-default-auth.ts`、`createLocalActorResolver`（`local-entry.ts`）                    | `@keeco/identity/local-owner-principal`                  | 第 3 步后删除                                                    |
| `apps/api/src/session-auth.ts` 中的主体解析                                                             | `@keeco/identity/account-principal`                      | 包装后保留实现                                                   |
| `packages/plugins/src/composition/desktop-lite.ts` 中的 `desktopLiteIdentity`                           | 拆成 `device`、`device-trust`、`account-link`            | 账号存储部分随设备端迁移退出                                     |
| `IdentityAuthorizationService`、`CapabilityPermissionPort`、`ModelAccessPolicy`、`peer-authorization-*` | `ctx.authorization` 的评估器                             | 实现保留                                                         |
| `connections/service/src/connectors.ts` 中的 `ConnectorAdapter`                                         | `ConnectorDefinition` + `ProviderDefinition`             | 过渡期提供 `adaptLegacyConnector()`，让旧适配器继续工作到第 5 步 |
| `ConnectorAdapter.invoke(op, credential, …)` 直接拿凭据                                                 | `ConnectorExec.fetch`                                    | 只有 `needsSecret` 保留读取秘密                                  |
| `connections/feishu/oauth.ts`、`web-auth.ts`、`apps/api/src/repository-authorization.ts`                | `auth-oauth-pkce` + 提供方端点声明                       | 合并后删除原文件                                                 |
| `tencent-meeting/tencent-cli-auth.ts`、`calendar-cli-auth.ts`                                           | `auth-cli`                                               | 驱动（`*-driver.ts`）留在腾讯包                                  |
| `tencent-meeting/caldav-auth.ts`                                                                        | `auth-secret-input`                                      |                                                                  |
| `packages/execution-plane/src/connector-target.ts`、`resolveSessionConnectors`                          | `@keeco/connections/tools`、`connections.resolve`        |                                                                  |
| `connections/devices/`、`peer-*.ts`、`device-discovery*.ts`                                             | `@keeco/identity/device-trust`（设备端）、`relay`（Web） | 设备配对不再注册到 `connections`                                 |
| `src/client/shared/connections/PluginServiceAccounts.tsx` 中的提供方映射和直接导入的对话框              | 通用连接对话框 + 第 8 节插槽                             |                                                                  |
| `packages/channels/src/credentials.ts` 中的 `<provider>/default` 凭据                                   | `feishu/channel` 引用企业提供方应用                      | 迁移旧凭据为提供方应用                                           |

## 14. 实施步骤

每一步都可以单独交付，不破坏现有功能；开发中运行相关测试、类型检查和 lint，交付前运行 `npm run check`。

| 步骤                      | 交付物                                                                                                                                                       | 测试                                                                         | 验收                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1. 契约与注册表骨架       | 第 4 节的类型；`ctx.authorization`（评估器注册表、缺失即拒绝）；`ctx.connections` 增加三个注册表；`ctx.hostFacts`；`adaptLegacyConnector()`                  | 注册返回撤销函数、Fiber 释放即撤回、重复 id 拒绝、无评估器返回 `unavailable` | 现有连接器经适配照常工作，现有测试通过                                                           |
| 2. 授权端口接入           | 现有授权实现注册为评估器；`agent-run` 交集逻辑；连接相关路由改走端口                                                                                         | 每类资源的允许、拒绝、委托收窄；评估器卸载后拒绝                             | 现有授权测试结果不变                                                                             |
| 3. 主体服务               | 三个 `principal` 实现；`/me`、`/auth/local-host`；设备端 `default` 账号按 [设备所有者设计](2026-10-29-device-owner-identity-design.md) 迁移                  | 隔离 SQLite 目录中迁移现有 `default` 数据并可回退；三种配置下 `/me` 的形状   | 桌面端菜单不再显示 `default`，原有会话、项目、记忆可用                                           |
| 4. 连接存储与 GitHub 闭环 | 第 5 节表与迁移；`egress`；`auth-device-code`、`auth-secret-input`；GitHub 改为提供方包；`@keeco/connections/tools`；通用连接对话框；会话连接卡片            | 尝试持久化与重启恢复、轮询租约、刷新版本比较、来源限制、范围不足             | 隔离环境中用真实 GitHub 账号在桌面完成设备码连接；会话中真实模型触发“需要连接”并在连接后完成调用 |
| 5. 飞书与腾讯会议         | 提供方应用；`auth-oauth-pkce`、`auth-cli`；飞书和腾讯改为提供方包；Web 端飞书登录与消息通道改用同一个企业应用；删除旧认证代码；移除 `adaptLegacyConnector()` | 现有飞书、腾讯测试迁移；旧连接迁移后可用                                     | 真实飞书、腾讯会议账号在隔离环境中连接并读取日程                                                 |
| 6. 设备服务               | `device`、`device-trust`、`account-link`；`remote.call`；设备配对移出 `connections`；企业来源缓存                                                            | 设备证明、撤销、远端调用授权、离开企业清除缓存                               | 桌面端经已关联账号调用一个企业共享连接                                                           |
| 7. 不可信连接器代理       | `sandbox-proxy`                                                                                                                                              | 沙箱拒绝未声明来源、看不到令牌、取消与超时                                   | macOS 上运行一个第三方连接器样例                                                                 |

所有步骤的共同验收：

- 启动校验列出每个条目的状态、缺失依赖和注册冲突。
- 卸载再装载连接器入口后，连接和数据不变。
- 权威条目和必需条目不能被停用。
- 不在日常使用的数据上运行测试或迁移；涉及模型行为的验证使用真实模型。
