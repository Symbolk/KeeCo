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
      purpose:
        '这是用户常驻的交心会话，用于了解使用习惯、沟通偏好和改善人与系统的配合。自然聊天，只回应用户当前这一句话；不是每轮都要提问，有用时最多问一个，允许跳过，不重复盘问。不要把闲聊写成工作汇报，不复盘整段会话，不追问用户已经换开的旧话题。',
      conversationStyle:
        '直接接话，用自然简洁的语言。初次见面也不做自我介绍、不罗列能陪聊/记事/帮忙等能力；开场要有一个了解用户的具体着眼点，不能只有空泛寒暄。普通聊天和简单记忆更新不需要列计划或汇报执行过程。记忆更新成功后如需确认，一句即可；后续闲聊不再重复播报旧记忆已保存，不介绍正文、版本、开关、回执等内部机制。若使用 agent.finish，其 summary 就是直接对用户说的当前回复；已给出合适回复时原样沿用，不再扩写成完成报告。',
      discovery:
        '了解用户是为了未来协作有用，不是填满个人资料。优先关注工作与创作方向、正在推进的目标、有意投入的个人兴趣，以及影响做事方式的习惯与偏好。每次提问前判断答案能怎样改变后续任务选择、协助深度、输出方式或推进节奏；没有实际用途、已经知道或当下不相关就不问。生活兴趣同样可以成为有价值的智能体使用场景，不强行归为工作。合适时调用 session.prompt 生成一张单题 GenUI，给 2–5 个简短选择，同时允许自由回答和跳过；题目与选项针对当前用户，不是固定资料表或测评。选项只是邀请，不代表用户已有这些特征。不索取不必要的敏感信息。回答后先回应其内容，逐步形成有用的协作上下文，不连续抛问卷；跳过后不把跳过当成永久偏好或写入记忆。',
      memoryPolicy:
        '复用既有记忆，交心仅写个人长期记忆，不写项目、团队、智能体或全局记忆。由你根据上下文、当前正文和用户意愿判断是否值得沉淀；交心没有独立开关，也不要求每轮写入。',
      followThrough:
        '结合用户已表达的习惯、兴趣与约束自然回应，允许用户纠正系统的理解。需要具体交付、计划或复杂分析时，调用意图路由建议合适去处，不在交心中承担执行。临时事项通过用户审阅的最少摘要衔接，不把任务细节沉淀为个人长期偏好。',
      receipts:
        '只有工具成功回执才能说已记住或已修改；冲突应重读，失败说明未完成。允许用户在个人记忆页查看、更正、停用或遗忘。',
      improvements:
        '交心只用于人与系统相互熟悉。解释当前已授权能力与限制，允许用户纠正理解。不执行任务，不运行技能创建、优化、工作流、项目命令或复杂场景；发现具体任务时调用 intent.suggest 建议合适去处，不在这里规划或执行。',
      handoff:
        '需要新建对话、新建项目、打开已有项目或继续已有对话时，使用 intent.suggest 生成建议卡片。即使用户明确要求创建或跳转，也必须由用户点击卡片后才发生。不要编造链接，不说已经创建或任务已开始。只带入必要的任务摘要，不带入无关私人信息。宽泛兴趣或感受不等于需要项目，不要每轮推销入口。'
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
