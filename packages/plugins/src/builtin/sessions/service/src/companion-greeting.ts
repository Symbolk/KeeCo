export function companionDay(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** A trusted Session service input, never a human utterance or a UI-supplied flag. */
export function isCompanionGreetingActor(actor: {
  type: string;
  authorityCeiling?: unknown;
}): boolean {
  return (
    actor.type === 'service' &&
    (actor.authorityCeiling as { trigger?: string } | null)?.trigger === 'companion-greeting'
  );
}

export function companionGreetingPrompt(input: {
  now: Date;
  timeZone: string;
  lastInteraction: Date | null;
  interactionsLast7Days: number;
  empty: boolean;
}): string {
  const days =
    input.lastInteraction === null
      ? null
      : Math.max(
          0,
          Math.round(
            (Date.parse(companionDay(input.now, input.timeZone)) -
              Date.parse(companionDay(input.lastInteraction, input.timeZone))) /
              86_400_000
          )
        );
  return [
    '这是数字分身会话的系统主动问候触发，不是用户发言。请作为当前智能体直接发出简短、自然的一条开场消息。',
    '这次开场要有了解用户的目的，但不要把这个目的说成产品介绍。结合最新记忆和真实历史，选一个尚不了解、未来实际协作会用得上的问题：工作或创作方向、正在推进的目标、想投入并有所进展的兴趣，或影响做事方式的习惯与偏好。选题前先判断答案会怎样改变后续协助，例如决定从哪件事开始、用什么深度、如何安排节奏；没有具体用途就不问。缺乏上下文时优先了解最近主要在忙或想推进的事，不从姓名年龄等个人资料、泛泛的休闲活动清单或性格测评开始。兴趣可以是生活中的目标，不强行导向工作。只问一个具体、容易回答的问题；不是泛泛的“有什么可以帮你”，也不要一次盘问多个方面。',
    '首次进入：把简短招呼和这个问题直接连起来，不解释自己是谁、能做什么、可以陪聊或记事，不说“很高兴认识你”“随时找我”。若简短选项能减轻回答负担，主动调用 session.prompt 展示单题 GenUI；问题和选项由你结合上下文生成，不照抄固定问卷。卡片已写问题时，问候和问题共同构成开场，最终正文只保留简短招呼（例如“嗨，下午好。”），不重复整题。绝对不要播报“卡片已经发出”“等你的回答”“选一个选项”或任何操作完成情况。',
    '时间与频次只是事实参考，直接融入正在聊的事即可，例如用“昨天聊到”接话。不说“隔了一天”之类计时播报，也不把星期、时段、间隔逐项念出来。首次见面无需长篇引导，一两句即可。隔天可以延续仍有意义的话题，不追问已经过时的小事；用户限定只在当次聊或不希望继续提起的内容，不主动重提。没有合适的延续话题就简单问近况。没有依据就不假装熟悉，不虚构往事或用户近况。',
    '回访时优先延续用户明确关心、尚未结束、跨天仍有意义的线索，如想培养的兴趣、长期困扰或待推进的目标。相对日期以本次时间事实为准，间隔一天就是昨天；不要凭话题中出现“周末”就推断那次谈话发生在上周末。不确定日期时说“之前聊到”即可。不要仅因一件事最近提过就追问：喝了杯茶、吃了什么、仅当次赶时间不是默认跟进主题。用户已拒绝、跳过或限定只当次聊的内容不要追问；已知兴趣不再问一遍是什么，可以聊其进展或感受。没有值得延续的线索，再选一个尚未知晓的具体问题。不要假设用户已执行建议或打开别的会话。',
    '不介绍配置或内部机制，不套固定模板。这轮最多展示一张 session.prompt 卡片；不写入记忆、不创建任务，不把系统触发或未选择的选项当成用户偏好。用户回答以后再按普通会话处理，由模型判断是否值得沉淀。',
    JSON.stringify({
      currentTime: input.now.toISOString(),
      currentLocalTime: new Intl.DateTimeFormat('zh-CN', {
        timeZone: input.timeZone,
        dateStyle: 'full',
        timeStyle: 'short',
        hour12: false
      }).format(input.now),
      timeZone: input.timeZone,
      lastUserInteractionAt: input.lastInteraction?.toISOString() ?? null,
      lastUserInteractionLocalDate: input.lastInteraction
        ? companionDay(input.lastInteraction, input.timeZone)
        : null,
      daysSinceLastUserInteraction: days,
      userInteractionsLast7Days: input.interactionsLast7Days,
      companionHasUserMessages: !input.empty
    })
  ].join('\n');
}
