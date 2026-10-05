/* Explicit UX sample, not a backend adapter. Human actions are sample playback.
 * Native stream names follow KeeCo StreamChunk; ui/* are proposed presentation
 * projections and MUST NOT be mistaken for existing backend wire contracts.
 * All conversation/call/input identities below are fixed fixture labels.
 */
const SAMPLE = {
  initial: '整理这两份会议资料，提炼结论和待办，生成一份会议纪要。',
  steer: '待办按负责人分组，不要按部门分。',
  share: '把纪要同步到产品团队资料库。',
  files: ['会议记录.md', '项目计划.xlsx']
};
function sequence() {
  const events = [];
  const add = (at, type, data = {}, origin = '系统') => events.push({ at, type, data, origin });
  const text = (at, key, value, kind = 'text') => {
    add(at, 'block-start', { key, index: 0, blockType: kind }, '流块');
    let cursor = at + 180;
    const chunks = value.match(/.{1,4}/gu) || [];
    chunks.forEach((part, i) => {
      add(
        cursor,
        kind === 'reasoning' ? 'reasoning-delta' : 'text-delta',
        { key, index: 0, text: part },
        '流块'
      );
      cursor += 120 + (i % 3) * 55;
    });
    add(cursor + 180, 'block-end', { key, index: 0, block: { kind, text: value } }, '流块');
    return cursor + 180;
  };
  const human = (at, id, value, files = [], mode = 'message') => {
    add(at, 'person/typing', { inputId: id, text: '', files, mode }, '人物');
    Array.from(value).forEach((_, i) =>
      add(
        at + 80 + i * 48,
        'person/typing',
        {
          inputId: id,
          text: Array.from(value)
            .slice(0, i + 1)
            .join(''),
          files,
          mode
        },
        '人物'
      )
    );
    const end = at + value.length * 48 + 400;
    add(end, 'person/send', { inputId: id, text: value, files, mode }, '人物');
    add(end + 220, 'ui/input-admitted', { inputId: id }, '回执');
    add(end + 440, 'user/message', { inputId: id, text: value, mode }, '会话');
    return end + 440;
  };
  const call = (at, id, label, name, args, source, extra = {}) =>
    add(
      at,
      'tool/call',
      { callId: id, label, name, arguments: JSON.stringify(args, null, 2), source, ...extra },
      '会话'
    );
  const started = (at, id) => add(at, 'ui/tool-dispatched', { callId: id }, '回执');
  const result = (at, id, output, extra = {}) =>
    add(at, 'tool/result', { callId: id, output, ...extra }, '回执');
  return { events, add, text, human, call, started, result };
}
function firstScene() {
  const s = sequence();
  const admitted = s.human(250, 'input-initial', SAMPLE.initial, SAMPLE.files);
  s.add(admitted - 100, 'turn/start', { turn: 1 }, '会话');
  s.add(admitted - 50, 'step/start', { step: 1 }, '会话');
  const end = s.text(admitted + 420, 'intro', '我先读会议记录和项目计划，核对结论、负责人和时间。');
  s.call(
    end + 180,
    'skill-read',
    '读取会议纪要技能',
    'skills.read',
    { name: 'meeting-notes' },
    '工作区技能'
  );
  s.started(end + 450, 'skill-read');
  s.result(end + 1000, 'skill-read', '已读取规则：结论、负责人、截止时间；冲突内容先确认。');
  const r = end + 1150;
  s.text(r, 'scope', '先检查两份资料中的日期和负责人；不一致的内容保留来源。', 'reasoning');
  s.call(
    r + 650,
    'read-notes',
    '读取 会议记录.md',
    'documents.read',
    { file: '会议记录.md' },
    '文档插件 · documents'
  );
  s.call(
    r + 950,
    'read-plan',
    '读取 项目计划.xlsx',
    'tables.read',
    { file: '项目计划.xlsx' },
    '表格插件 · tables'
  );
  s.started(r + 1000, 'read-notes');
  s.started(r + 1250, 'read-plan');
  s.add(
    r + 1750,
    'ui/tool-progress',
    { callId: 'read-notes', output: '已读取 3 段记录，正在提取决策与待办。' },
    '流块'
  );
  s.result(r + 3500, 'read-notes', '提取 3 项待办、3 位负责人。会议记录中的上线时间为周五。');
  s.result(r + 3800, 'read-plan', 'READ_TIMEOUT：读取超时。未写入任何内容。', { error: true });
  s.call(
    r + 4700,
    'read-plan-retry',
    '重新读取 项目计划.xlsx',
    'tables.read',
    { file: '项目计划.xlsx' },
    '表格插件 · tables',
    { retryOf: 'read-plan', attempt: 2 }
  );
  s.started(r + 5000, 'read-plan-retry');
  const steerEnd = s.human(r + 5100, 'input-steer', SAMPLE.steer, [], 'steer');
  s.result(r + 8000, 'read-plan-retry', '读取完成：项目计划中的上线时间为下周一，周五是内部验收。');
  s.add(
    Math.max(r + 8600, steerEnd + 650),
    'ui/input-applied',
    { inputId: 'input-steer', scope: '后续纪要按负责人组织' },
    '回执'
  );
  const clarify = s.text(
    r + 9100,
    'clarify',
    '待办会按负责人分组。两份资料的上线时间不一致：会议记录写周五，项目计划写下周一。'
  );
  s.add(
    clarify + 450,
    'ui/question-open',
    {
      requestId: 'date-question',
      text: '纪要里的上线时间采用哪一个？',
      note: '两份资料都保留为来源。',
      options: [
        { value: 'monday', label: '下周一上线' },
        { value: 'friday', label: '周五上线' }
      ]
    },
    '投影'
  );
  s.add(clarify + 6500, 'person/answer', { requestId: 'date-question', value: 'monday' }, '人物');
  return s.events;
}
function afterDateAnswer(value) {
  const s = sequence(),
    date = value === 'friday' ? '周五' : '下周一';
  s.add(140, 'ui/answer-admitted', { requestId: 'date-question' }, '回执');
  s.add(420, 'ui/question-resolved', { requestId: 'date-question', value }, '回执');
  const end = s.text(
    750,
    'continue',
    `按${date}上线整理。我会保留两份资料的日期差异，并将待办按负责人分组。`
  );
  s.add(
    end + 100,
    'ui/skill-applied',
    {
      id: 'skill-applied',
      name: 'meeting-notes',
      label: '应用会议纪要技能',
      output: '按负责人归组；冲突采用用户确认的日期；保留来源。',
      callId: 'write-minutes'
    },
    '投影'
  );
  s.call(
    end + 350,
    'write-minutes',
    '生成会议纪要',
    'documents.write',
    { name: '项目评审会议纪要.md', launchDate: date, groupBy: 'owner' },
    '文档插件 · documents'
  );
  s.started(end + 650, 'write-minutes');
  s.add(
    end + 1550,
    'ui/tool-progress',
    { callId: 'write-minutes', output: '已整理会议结论，正在写入负责人、截止时间和风险。' },
    '流块'
  );
  s.result(end + 3000, 'write-minutes', '会议纪要 v1 已保存到个人空间。');
  s.add(
    end + 3050,
    'ui/artifact-ready',
    { artifactId: 'minutes-v1', name: '项目评审会议纪要', version: 1, date },
    '回执'
  );
  const final = s.text(
    end + 3450,
    'final',
    `纪要已整理好。上线时间采用${date}，3 项待办已按负责人归组，日期差异和接口联调风险也保留在文档中。`
  );
  s.add(final + 650, 'turn/end', { turn: 1, reason: 'completed' }, '会话');
  s.add(final + 2400, 'person/preview', { artifactId: 'minutes-v1' }, '人物');
  s.add(final + 5500, 'person/close-preview', {}, '人物');
  const shareEnd = s.human(final + 6000, 'input-share', SAMPLE.share);
  s.add(shareEnd - 100, 'turn/start', { turn: 2 }, '会话');
  s.call(
    shareEnd + 550,
    'share-minutes',
    '同步纪要到产品团队资料库',
    'documents.share',
    { artifactId: 'minutes-v1', target: '产品团队资料库', scope: '仅此文档' },
    '文档插件 · documents'
  );
  s.add(
    shareEnd + 950,
    'ui/approval-open',
    {
      requestId: 'share-approval',
      callId: 'share-minutes',
      text: '将这份纪要共享给产品团队？',
      note: '仅共享纪要 v1；不包含本次对话、执行记录或个人记忆。',
      options: [
        { value: 'allow', label: '仅本次允许' },
        { value: 'deny', label: '不共享' }
      ]
    },
    '投影'
  );
  s.add(shareEnd + 6500, 'person/answer', { requestId: 'share-approval', value: 'allow' }, '人物');
  return s.events;
}
function afterShareAnswer(value, date) {
  const s = sequence();
  s.add(140, 'ui/answer-admitted', { requestId: 'share-approval' }, '回执');
  s.add(450, 'ui/question-resolved', { requestId: 'share-approval', value }, '回执');
  if (value === 'allow') {
    s.started(750, 'share-minutes');
    s.result(2450, 'share-minutes', '共享成功：产品团队资料库 / 项目评审会议纪要 v1');
    const end = s.text(
      2750,
      'shared',
      '已同步到产品团队资料库。共享的是纪要，对话和执行记录仍保留在当前会话。'
    );
    s.add(end + 550, 'turn/end', { turn: 2, reason: 'completed' }, '会话');
  } else {
    s.add(
      550,
      'ui/tool-cancelled',
      { callId: 'share-minutes', reason: '用户未授权；未派发共享操作。' },
      '回执'
    );
    const end = s.text(800, 'not-shared', '没有共享。纪要仍保留在你的个人空间。');
    s.add(end + 500, 'turn/end', { turn: 2, reason: 'completed' }, '会话');
  }
  const offset = s.events.at(-1).at + 1300;
  s.events.push(...reviewContinuation(date).map((e) => ({ ...e, at: e.at + offset })));
  return s.events;
}

// Longer continuation: an independent edit proceeds while a missing input waits.
function reviewContinuation(date) {
  const s = sequence();
  const admitted = s.human(
    1100,
    'input-review',
    '再核对一下预算，超支项标出来。预算表稍后补给你，先把纪要里的风险和下一步写清楚。'
  );
  s.add(admitted - 100, 'turn/start', { turn: 3 }, '会话');
  const intro = s.text(
    admitted + 300,
    'review-intro',
    '我先补齐纪要的风险和下一步；预算核对等你补充表格。这两部分可以分别交付。'
  );
  s.call(
    intro + 200,
    'revise-minutes',
    '补充风险与下一步',
    'documents.revise',
    { artifactId: 'minutes-v1', targetVersion: 2 },
    '文档插件 · documents'
  );
  s.started(intro + 500, 'revise-minutes');
  const steer = s.human(
    intro + 1600,
    'input-budget-scope',
    '原表不要改，只生成核对结果。',
    [],
    'steer'
  );
  s.add(
    steer + 350,
    'ui/input-applied',
    { inputId: 'input-budget-scope', scope: '只读核对，单独生成报告' },
    '回执'
  );
  s.add(
    steer + 550,
    'ui/question-open',
    {
      requestId: 'budget-source',
      text: '预算核对还缺少费用表',
      note: '纪要正在继续整理。你可以补充演示预算表，或暂时跳过核对。',
      options: [
        { value: 'attach', label: '补充演示预算表' },
        { value: 'skip', label: '暂时跳过预算' }
      ]
    },
    '投影'
  );
  s.add(
    intro + 4000,
    'ui/tool-progress',
    { callId: 'revise-minutes', output: '已补充接口依赖风险，正在整理验收、发布和回滚检查。' },
    '流块'
  );
  s.result(
    intro + 6800,
    'revise-minutes',
    '纪要 v2 已保存：新增风险核验与下一步。原 v1 保留；新版尚未共享。'
  );
  s.add(
    intro + 6900,
    'ui/artifact-ready',
    {
      artifactId: 'minutes-v2',
      name: '项目评审会议纪要',
      version: 2,
      date,
      kind: 'minutes',
      note: '风险与下一步已补充 · 尚未共享'
    },
    '回执'
  );
  const revisionReady = s.text(
    intro + 7300,
    'partial-delivery',
    '纪要 v2 已可查看。预算核对单独处理，新版也没有自动共享。'
  );
  s.add(revisionReady + 250, 'sample/revision-ready', {}, '投影');
  s.add(intro + 12500, 'person/answer', { requestId: 'budget-source', value: 'attach' }, '人物');
  return s.events;
}
function afterBudgetAnswer(value, date) {
  const s = sequence();
  s.add(140, 'ui/answer-admitted', { requestId: 'budget-source' }, '回执');
  s.add(420, 'ui/question-resolved', { requestId: 'budget-source', value }, '回执');
  // A manual early answer must not race the independent document write.
  if (value === 'skip') {
    s.add(500, 'ui/work-deferred', { text: '预算核对已暂缓，未读取费用表。' }, '回执');
    s.add(750, 'sample/review-ready', { outcome: 'deferred', date }, '演示');
    return s.events;
  }
  const uploaded = s.human(
    650,
    'input-budget-file',
    '用这份费用表核对。',
    ['费用预算.csv'],
    'steer'
  );
  s.add(
    uploaded + 300,
    'ui/input-applied',
    { inputId: 'input-budget-file', scope: '费用预算.csv 已用于本轮核对' },
    '回执'
  );
  const intro = uploaded + 500;
  s.call(
    intro + 100,
    'budget-read',
    '读取费用预算.csv',
    'tables.read',
    { file: '费用预算.csv', readOnly: true },
    '表格插件 · tables'
  );
  s.started(intro + 350, 'budget-read');
  s.result(
    intro + 1900,
    'budget-read',
    '研发：预算 80,000，预计 90,000；测试：20,000 / 24,000；部署：20,000 / 20,000。'
  );
  s.call(
    intro + 300,
    'quote-check',
    '核对供应商报价依据',
    'documents.verifyReferences',
    { source: '费用预算.csv', references: 2 },
    '文档插件 · documents'
  );
  s.started(intro + 650, 'quote-check');
  s.call(
    intro + 2200,
    'budget-calc',
    '计算差额与超支比例',
    'code.execute',
    {
      language: 'python',
      source:
        'budget = [80000, 20000, 20000]\nforecast = [90000, 24000, 20000]\ndeltas = [f - b for b, f in zip(budget, forecast)]\nprint(sum(budget), sum(forecast), deltas)\nprint(sum(deltas), round(sum(deltas) / sum(budget) * 100, 1))'
    },
    '代码执行 · sandbox'
  );
  s.started(intro + 2500, 'budget-calc');
  s.add(
    intro + 4700,
    'ui/tool-progress',
    { callId: 'budget-calc', output: '已校验三项金额，正在汇总差额。原表保持只读。' },
    '流块'
  );
  s.result(
    intro + 6000,
    'quote-check',
    'MISSING_REFERENCE：两份供应商报价未随资料提供，无法核实真实性。',
    { error: true }
  );
  s.result(
    intro + 7300,
    'budget-calc',
    '预算合计 120,000；预计合计 134,000；差额 +14,000（+11.7%）。研发 +10,000；测试 +4,000；部署 0。'
  );
  const explain = s.text(
    intro + 7600,
    'budget-findings',
    '预计支出比预算多 14,000 元，主要来自研发和测试。两份报价依据缺失，金额可以核算，但报价真实性还不能确认。'
  );
  s.call(
    explain + 200,
    'budget-report',
    '生成预算核对报告',
    'documents.write',
    { name: '预算核对报告.md', status: '待核实报价', modifySource: false },
    '文档插件 · documents'
  );
  s.started(explain + 500, 'budget-report');
  s.result(explain + 2200, 'budget-report', '预算核对报告 v1 已保存，包含 2 项待核实事项。');
  s.add(
    explain + 2300,
    'ui/artifact-ready',
    {
      artifactId: 'budget-v1',
      name: '预算核对报告',
      version: 1,
      kind: 'budget',
      date,
      note: '差额 +14,000 元 · 2 项待核实'
    },
    '回执'
  );
  s.add(explain + 2700, 'sample/review-ready', { outcome: 'partial', date }, '演示');
  return s.events;
}
function closeReview(outcome) {
  const s = sequence();
  const text =
    outcome === 'deferred'
      ? '纪要 v2 已补齐风险和下一步。预算核对已暂缓，后续补齐资料后可以继续；本轮没有共享新版。'
      : '纪要 v2 和预算核对报告都已生成。费用原表未修改；两份报价仍待核实，新产物尚未共享。';
  const end = s.text(250, 'review-final', text);
  s.add(end + 600, 'turn/end', { turn: 3, reason: 'completed', outcome }, '会话');
  s.add(end + 2500, 'sample/end', {}, '演示');
  return s.events;
}
