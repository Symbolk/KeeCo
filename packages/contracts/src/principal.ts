import { z } from 'zod';

/**
 * 统一主体契约（2026-10-30 身份、设备与连接器的插件设计 §4.1）。
 *
 * 一个 `Principal` 描述“本次请求由谁发起、如何证明”。它只在服务端
 * 构造和传递，永远不作为工具参数、目录条目或前端载荷出现；前端只
 * 读 `PrincipalView`。归属键沿用数据库列 `tenant_id`/`user_id`。
 */

/** 资源归属范围；列名不变，语义是“属于哪个权威的哪位成员”。 */
export interface OwnerScopeRef {
  readonly tenantId: string;
  readonly userId: string;
}

/** Web 会话证明：由账号身份权威签发的一次会话；时间事实在会话权威。 */
export interface SessionProof {
  readonly kind: 'session';
  readonly sessionId: string;
}

/** 本机会话证明：回环/受信宿主通道边界检查通过。 */
export interface LoopbackProof {
  readonly kind: 'loopback';
  readonly channel: 'loopback' | 'trusted-host';
  readonly verifiedAt: string;
}

/** Non-secret owner evidence sealed by a trusted host when admitting an execution. */
export interface LocalOwnerExecutionProof {
  readonly kind: 'local-owner';
  readonly ownerId: string;
  readonly deviceId: string;
  readonly proof: LoopbackProof;
}

/** Compare authority already authenticated at each boundary. Verification times
 * describe separate checks, not separate owners. Equality is not authentication;
 * a missing proof cannot establish a local owner authority. */
export function sameLocalOwnerExecutionAuthority(
  first: LocalOwnerExecutionProof | undefined,
  second: LocalOwnerExecutionProof | undefined
): boolean {
  if (!first || !second) return false;
  return (
    first.kind === 'local-owner' &&
    second.kind === 'local-owner' &&
    first.ownerId === second.ownerId &&
    first.deviceId === second.deviceId &&
    first.proof?.kind === 'loopback' &&
    second.proof?.kind === 'loopback' &&
    ['loopback', 'trusted-host'].includes(first.proof.channel) &&
    first.proof.channel === second.proof.channel &&
    Number.isFinite(Date.parse(first.proof.verifiedAt)) &&
    Number.isFinite(Date.parse(second.proof.verifiedAt))
  );
}

/** 设备证明：设备密钥签名或云端设备凭据核验通过。 */
export interface DeviceProof {
  readonly kind: 'device';
  readonly keyId: string;
  readonly verifiedBy: 'device-trust' | 'device-registry';
}

/** 工作负载证明：服务账号凭据核验通过。 */
export interface ServiceProof {
  readonly kind: 'service';
  readonly credentialId: string;
}

/** 发起请求的主体。`agent-run` 的发起人不能再是 `agent-run`。 */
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

export type PrincipalKind = Principal['kind'];

/** 主体可见的成员关系（账号主体专用）。 */
export interface MembershipView {
  readonly tenantId: string;
  readonly tenantName: string;
  readonly role: string;
  readonly state: 'active' | 'invited' | 'suspended' | 'left';
}

/** 主体可见的账号关联（本机所有者主体专用；只有引用，没有凭据）。 */
export interface AccountLinkView {
  readonly linkId: string;
  readonly accountId: string;
  readonly displayName: string;
  readonly authority: string;
  readonly state: 'active' | 'disconnected';
}

/** GET /api/v1/me 的载荷；按 `kind` 呈现，不暴露任何凭据事实。 */
export type PrincipalView =
  | {
      kind: 'account';
      accountId: string;
      displayName: string;
      email: string | null;
      memberships: readonly MembershipView[];
    }
  | {
      kind: 'local-owner';
      ownerId: string;
      deviceId: string;
      deviceName: string;
      accountLinks: readonly AccountLinkView[];
    };

export const membershipViewSchema = z.strictObject({
  tenantId: z.string().min(1),
  tenantName: z.string(),
  role: z.string(),
  state: z.enum(['active', 'invited', 'suspended', 'left'])
});

export const accountLinkViewSchema = z.strictObject({
  linkId: z.string().min(1),
  accountId: z.string().min(1),
  displayName: z.string(),
  authority: z.string(),
  state: z.enum(['active', 'disconnected'])
});

export const principalViewSchema: z.ZodType<PrincipalView> = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('account'),
    accountId: z.string().min(1),
    displayName: z.string(),
    email: z.string().nullable(),
    memberships: z.array(membershipViewSchema)
  }),
  z.strictObject({
    kind: z.literal('local-owner'),
    ownerId: z.string().min(1),
    deviceId: z.string().min(1),
    deviceName: z.string(),
    accountLinks: z.array(accountLinkViewSchema)
  })
]);

/**
 * `PrincipalService.resolve` 的输入事实。由 HTTP 层从请求中提取，
 * 不含凭据本体——令牌、cookie、签名都是宿主核对后的事实。
 */
export interface IncomingRequestFacts {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  /** 客户端地址已核实为回环时为真（本机所有者通道）。 */
  readonly loopback: boolean;
  /** 受信宿主通道（桌面壳、移动壳）标识；无则空。 */
  readonly trustedHostChannel: string | null;
  readonly remoteAddress: string | null;
}

/** 归属范围的相等比较；列语义相同即同一范围。 */
export function sameOwnerScope(a: OwnerScopeRef, b: OwnerScopeRef): boolean {
  return a.tenantId === b.tenantId && a.userId === b.userId;
}

/** 主体的归属范围；`device` 主体没有自己的范围，返回其代表的范围或 null。 */
export function principalScope(principal: Principal): OwnerScopeRef | null {
  switch (principal.kind) {
    case 'account':
    case 'local-owner':
    case 'agent-run':
    case 'service':
      return principal.scope;
    case 'device':
      return null;
  }
}
