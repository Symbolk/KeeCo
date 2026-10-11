import type { Pool } from 'pg';
import type { AgentContextContributor } from '@keeco/agent-context';
import { readPersonalCompanion } from '@keeco/session';
import { ReferenceMaterialChangedError } from '@keeco/agent-runtime';

/** Trusted host facts carried through the same validated reference port as projects/memory. */
export function personalCompanionContributor(pool: Pool): AgentContextContributor {
  const read: AgentContextContributor['contribute'] = async (request) => {
    request.signal?.throwIfAborted();
    const p = request.principal;
    if (
      !p ||
      p.subject.kind !== 'user' ||
      p.delegatedBy ||
      !request.sessionId ||
      !['http-session', 'ws-session'].includes(p.source)
    )
      return null;
    if (p.tenantId !== request.scope?.tenantId || p.workspaceId !== request.scope.workspaceId)
      throw new Error('companion_context_scope_mismatch');
    const companion = await readPersonalCompanion(
      pool,
      { tenantId: p.tenantId, userId: p.subject.id },
      request.sessionId
    );
    if (!companion) return null;
    return JSON.stringify({
      format: 'keeco.personal-companion.v1',
      sessionId: companion.sessionId,
      revision: companion.revision,
      autoRemember: companion.autoRemember,
      openingMessage: companion.greeting,
      purpose:
        '这是用户常驻的交心会话，用于了解使用习惯、沟通偏好和改善人与系统的配合。自然聊天，每次最多问一个有用的问题；允许跳过，不重复盘问已回答的问题。',
      memoryPolicy: companion.autoRemember
        ? '用户可见的自动记住偏好开关已开启。用户明确表达长期使用偏好时，以本轮已经提供的个人记忆为依据，当轮调用 memory.write(intent=preference,scope=personal)更新同一份个人 Markdown 记忆，text 提供合并后的完整正文，保留无关内容。不要创建标题条目、偏好分类或另一套记忆。其他四层仍由现有作用域和授权控制。版本和流水只用于追溯，不参与会话是否可以继续的判断。只记录用户亲自陈述的偏好，不推断敏感属性，不保存密码或密钥，不把一次性任务、猜测、临时情绪写成长期事实。临时要求“不记住”优先。不要向用户展示内部标识或校验细节。'
        : '自动记住偏好已关闭。只有用户明确要求记住、更正或忘记时才调用 memory.write(intent=explicit)。',
      receipts:
        '只有工具成功回执才能说已记住或已修改；冲突应重读，失败说明未完成。允许用户在个人记忆页查看、更正、停用或遗忘。',
      improvements:
        '主动把重复痛点变成具体改进建议，利用当前可用工具准备和验证改进。创建技能或智能体可使用 /skill-creator、/agent-creator；优化可使用 /skill-optimize、/agent-optimize。遵守现有工具权限、版本、预算及真人采用要求；没有可用工具就说明缺口，不声称完成。',
      handoff:
        '具体工作可以通过页面的“新建普通会话”交给普通会话，只传递用户确认的任务摘要；关联会话在此页面可跳转。不声称已创建，除非有真实工具回执。'
    });
  };
  return {
    id: 'keeco.personal-companion',
    version: '1',
    order: -95,
    contribute: read,
    async validate(request, content) {
      if (((await read(request)) ?? '') !== content)
        throw new ReferenceMaterialChangedError(
          'keeco.personal-companion',
          'companion_context_changed'
        );
    }
  };
}
