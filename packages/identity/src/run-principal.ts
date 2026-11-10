import type { Context, Plugin } from '@keeco/cordis';
import type { IncomingRequestFacts, Principal, PrincipalView } from '@keeco/contracts';
import { PrincipalHost, type PrincipalFacet } from './principal-service.js';

/**
 * 条目 `@keeco/identity/run-principal`（根作用域，authority，worker）。
 *
 * `agent-run` 主体从已封存的运行授权恢复（§4.1）：`runPrincipalOf`
 * 是唯一入口，API 进程内的执行泵与 worker 用同一个函数。委托的
 * 有效性、覆盖范围与撤销由授权端口的委托评估器逐次校验，这里只
 * 恢复主体事实，不判定权限。
 */

/** 已封存的运行授权事实；来源是运行账本，不是请求参数。 */
export interface SealedRunAuthorization {
  readonly runId: string;
  readonly delegationId: string;
  readonly initiator: Exclude<Principal, { kind: 'agent-run' }>;
  readonly scope: { readonly tenantId: string; readonly userId: string };
}

export type RunAuthorizationSource = (runId: string) => Promise<SealedRunAuthorization | null>;

/** 从已封存运行授权恢复 `agent-run` 主体；两端共用的同一个函数。 */
export function runPrincipalOf(
  source: RunAuthorizationSource
): (runId: string) => Promise<Principal | null> {
  return async (runId: string) => {
    const sealed = await source(runId);
    if (!sealed || sealed.runId !== runId) return null;
    return {
      kind: 'agent-run',
      runId: sealed.runId,
      delegationId: sealed.delegationId,
      initiator: sealed.initiator,
      scope: { tenantId: sealed.scope.tenantId, userId: sealed.scope.userId }
    };
  };
}

export class RunPrincipalFacet implements PrincipalFacet {
  readonly kinds = ['agent-run'] as const;
  readonly principalOf: (runId: string) => Promise<Principal | null>;

  constructor(
    source: RunAuthorizationSource,
    private readonly describe?: (
      principal: Principal & { kind: 'agent-run' }
    ) => Promise<PrincipalView>
  ) {
    this.principalOf = runPrincipalOf(source);
  }

  /** 执行泵入口：按 runId 恢复主体，供授权端口与账本回执使用。 */
  principalForRun(runId: string): Promise<Principal | null> {
    return this.principalOf(runId);
  }

  async resolve(request: IncomingRequestFacts): Promise<Principal | null> {
    // worker 没有用户 HTTP 面；run 主体只经 principalForRun 恢复。
    void request;
    return null;
  }

  async view(principal: Principal): Promise<PrincipalView> {
    if (principal.kind !== 'agent-run')
      throw new Error('run principal facet can only describe agent-run principals');
    // 运行主体没有面向人的 /me 视图；需要展示时由宿主提供描述器。
    if (!this.describe) throw new Error('run principal has no user-facing view');
    return this.describe(principal);
  }
}

export function createRunPrincipalPlugin(options: {
  source: RunAuthorizationSource;
  describe?: (principal: Principal & { kind: 'agent-run' }) => Promise<PrincipalView>;
}): Plugin.Object {
  return {
    name: 'keeco-identity-run-principal',
    apply(ctx: Context) {
      new PrincipalHost(ctx, [new RunPrincipalFacet(options.source, options.describe)]);
    }
  };
}
