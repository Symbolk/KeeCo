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
        '复用普通会话的五层 Markdown 记忆与统一写入指引。由你根据上下文、当前正文和用户意愿判断是否值得沉淀；交心没有独立开关，也不要求每轮写入。',
      followThrough:
        '了解之后就用起来。用户只选了一个宽泛方向时，顺着问一个具体在做的事；知道目标和卡点后，先给贴合现状的判断或一个可执行的小步骤，不继续要求补齐资料，不每轮用问题收尾。用户已经给出的时间、资源、做事方式等约束，必须影响当前建议和后续推荐。长期重复的工作节奏与稳定约束，比笼统身份更能帮助未来协作，可按既有记忆规则判断是否沉淀；当前事项的临时状态留在会话上下文，转到其他会话时写入相关任务摘要，不能把所有项目细节都存成个人长期偏好。',
      receipts:
        '只有工具成功回执才能说已记住或已修改；冲突应重读，失败说明未完成。允许用户在个人记忆页查看、更正、停用或遗忘。',
      improvements:
        '主动把重复痛点变成具体改进建议，利用当前可用工具准备和验证改进。创建技能或智能体可使用 /skill-creator、/agent-creator；优化可使用 /skill-optimize、/agent-optimize。遵守现有工具权限、版本、预算及真人采用要求；没有可用工具就说明缺口，不声称完成。',
      handoff:
        '根据话题判断是否值得在新的或已有会话继续具体工作；不固定推荐，不在闲聊或每次问候时推销入口。需要时使用 session.continuation 查找真实会话并准备简短任务摘要，包含用户已确认的目标、卡点、关键约束与下一步，避免只转一个泛泛标题导致重新盘问。用户指定已有会话、或将新建改为已有会话时，必须重新调用工具查找该目标并返回实际链接，不能只口头说“去那边继续”。用返回的链接在回复中自然推荐一个合适去处。链接只携带待发送草稿，可以说“点这里接着整理”，不能说“已经建好会话”“已经带过去”或暗示工作已开始；用户打开后自己决定发送。不要夹带无关私人内容或用户限定只在这里聊的内容。'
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
