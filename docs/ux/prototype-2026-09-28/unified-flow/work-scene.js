/* Causal fixture scenario, not model execution. A gate's accepted value selects
   the next sequence. All child tools, DSL and transport receipts are simulated. */
function script() {
  const events = [];
  const e = (at, type, data = {}, actor = '系统') => events.push({ at, type, data, actor });
  const text = (at, id, value, kind = 'text', actor = '智能体') => {
    e(at, 'message/start', { id, kind }, actor);
    let t = at + 100;
    (value.match(/.{1,5}/gu) || []).forEach((chunk) => {
      e(t, 'message/delta', { id, text: chunk }, actor);
      t += 105;
    });
    e(t + 100, 'message/end', { id, text: value }, actor);
    return t + 100;
  };
  const human = (at, id, text, files = [], mode = 'message') => {
    e(at, 'input/draft', { id, text, files, mode }, '用户');
    e(at + 950, 'input/sent', { id, text, files, mode }, '用户');
    e(at + 1150, 'input/accepted', { id }, '回执');
    e(at + 1550, 'input/applied', { id, mode }, '回执');
    return at + 1550;
  };
  const tool = (at, id, title, name, args, source, duration, output, extra = {}) => {
    e(
      at,
      'tool/preparing',
      { id, title, name, source, parent: extra.parent, actor: extra.actor || '智能体', args },
      extra.actor || '智能体'
    );
    e(at + 280, 'tool/call', { id, args }, extra.actor || '智能体');
    e(at + 550, 'tool/dispatched', { id }, '回执');
    e(
      at + duration,
      'tool/result',
      { id, output, status: extra.status || 'completed', attempt: extra.attempt || 1 },
      '回执'
    );
    return at + duration;
  };
  const phase = (at, index, note) => e(at, 'plan/update', { index, note }, '智能体');
  const next = (at, name) => e(at, 'scene/next', { name }, '演示编排');
  return { events, e, text, human, tool, phase, next };
}
function sceneStart() {
  const s = script(),
    a = s.human(150, 'initial', WORK.prompt, WORK.files);
  s.e(a, 'run/start', {});
  s.phase(a + 80, 0, '确认约束与资料来源');
  let t = s.text(
    a + 200,
    'intro',
    '先确认报价版本和数据口径，再并行核算成本与实施风险。方案、预算和测算面板会共用一份参数，交付前一起校验。'
  );
  s.text(
    t + 100,
    'approach-summary',
    '把报价版本、预算和验收约束作为共享输入；独立分析并行运行，交付只引用已确认快照。',
    'reasoning'
  );
  s.e(t + 100, 'context/add', {
    title: '工作区约束',
    source: '项目规则',
    text: '原文件只读 · 预算 12 万 · 现场验收不提前标记通过'
  });
  s.tool(
    t + 250,
    'inventory',
    '确认本次可用能力',
    'capabilities.resolve',
    { profile: 'office', scope: '当前会话' },
    'Cordis 能力目录',
    1300,
    'documents / tables / crm / sandbox / canvas 已绑定；发布能力需本次确认。'
  );
  s.tool(
    t + 700,
    'skill-review',
    '读取交付评审技能',
    'skills.read',
    { name: 'review-package' },
    '工作区技能',
    1400,
    WORK.sources['交付评审技能']
  );
  s.tool(
    t + 850,
    'skill-cost',
    '读取成本测算技能',
    'skills.read',
    { name: 'cost-analysis' },
    '工作区技能',
    1400,
    WORK.sources['成本测算技能']
  );
  s.e(t + 2300, 'skill/applied', {
    name: '交付评审技能',
    ref: '交付评审技能',
    detail: '来源版本、预算约束与交付验收规则已应用'
  });
  s.tool(
    t + 2500,
    'read-needs',
    '读取客户需求',
    'documents.read',
    { file: '客户需求.md' },
    '文档插件 · Cordis',
    3000,
    '预算上限 120,000；拟覆盖 30 家门店；订单同步 P95 < 200ms。'
  );
  s.tool(
    t + 2700,
    'read-stores',
    '读取门店清单',
    'tables.read',
    { file: '门店清单.csv', readOnly: true },
    '表格插件 · Cordis',
    3700,
    '486 条数据，涉及 30 家门店；发现 6 条重复。'
  );
  s.tool(
    t + 2850,
    'crm-1',
    '检索最新报价',
    'crm.search',
    { customer: '青禾零售', kind: 'quote' },
    '客户资料插件 · Cordis',
    2600,
    '429 RATE_LIMIT：请求未完成；允许延迟后重试。',
    { status: 'failed' }
  );
  s.tool(
    t + 3400,
    'history',
    '读取历史验收依据',
    'documents.search',
    { query: '青禾零售 P95 验收' },
    '文档插件 · Cordis',
    3900,
    '找到历史验收.md；试点 P95 180ms，全量预估 210ms。'
  );
  s.tool(
    t + 5800,
    'crm-2',
    '重试检索报价',
    'crm.search',
    { customer: '青禾零售', retryOf: 'crm-1', attempt: 2 },
    '客户资料插件 · Cordis',
    3000,
    '报价 rev1：1,800/店，已过期；rev2：2,000/店，含税。',
    { attempt: 2 }
  );
  s.tool(
    t + 7000,
    'normalize',
    '去重并排除联系信息',
    'tables.normalize',
    { source: 'read-stores', dedupeBy: 'record_id', exclude: ['phone'] },
    '表格插件 · Cordis',
    2700,
    '480 条有效记录，移除 6 条重复；联系信息未进入分析结果。'
  );
  t = s.text(
    t + 10000,
    'source-conflict',
    '找到了两版部署报价，旧版已过期。最新报价为每店 2,000 元。按 30 家和 10% 预备费计算，预计 132,000 元，会超过预算。'
  );
  s.e(t + 200, 'gate/open', {
    id: 'quote',
    kind: 'choice',
    title: '本次测算采用哪一版报价？',
    note: '原始记录均保留。选择会影响后续计算和产物来源。',
    options: [
      { value: 'latest', label: '采用最新报价 · 2,000 / 店' },
      { value: 'historical', label: '用旧报价做敏感性对比' }
    ],
    auto: 'latest'
  });
  return s.events;
}
function sceneAnalysis() {
  const s = script();
  s.phase(0, 1, '编排成本与实施分析');
  s.e(50, 'context/add', {
    title: '报价口径已确认',
    source: '用户确认',
    text:
      R.rate === 2000
        ? '采用 rev2，含税 2,000 元 / 店。'
        : '旧价仅用于敏感性对比；正式交付仍必须回到最新有效报价。'
  });
  s.e(250, 'dsl/update', { version: 1, status: '校验中', source: workflowSource(1) });
  s.tool(
    450,
    'compile-1',
    '校验执行脚本',
    'workflow.validate',
    { revision: 1 },
    '工作流插件 · Cordis',
    1800,
    'E_REF / steps.analysis.cost.stores：input.store_count 未定义。尚未派发任何执行节点。',
    { status: 'invalid' }
  );
  s.e(2400, 'dsl/update', {
    version: 1,
    status: '未通过 · 没有执行',
    diagnostic: 'steps.analysis.cost.stores → 未定义 input.store_count',
    source: workflowSource(1)
  });
  s.text(2700, 'repair-dsl', '脚本中的门店数引用不一致，已定位到成本分支。修正后再开始执行。');
  s.e(4100, 'dsl/update', { version: 2, status: '已修订', source: workflowSource(2) });
  s.tool(
    4400,
    'compile-2',
    '重新校验执行脚本',
    'workflow.validate',
    { revision: 2 },
    '工作流插件 · Cordis',
    1300,
    '输入字段、依赖和批准检查点校验通过。'
  );
  s.e(5850, 'dsl/update', { version: 2, status: '校验通过 · 待派发', source: workflowSource(2) });
  s.e(6100, 'dsl/update', { version: 2, status: '执行中', source: workflowSource(2) });
  s.e(6150, 'workflow/start', {
    id: 'review-flow',
    name: '试点评审工作流',
    revision: 2,
    lanes: [
      { id: 'cost', name: '成本分析' },
      { id: 'delivery', name: '实施分析' },
      { id: 'compose', name: '产物汇合' }
    ]
  });
  s.e(6200, 'branch/status', { id: 'cost', status: 'running', note: '清洗结果 → 金额核算' });
  s.e(6300, 'branch/status', { id: 'delivery', status: 'running', note: '资料依据 → 风险核验' });
  s.e(6500, 'branch/status', { id: 'compose', status: 'waiting', note: '等待参数确认与分析结果' });
  s.e(6600, 'skill/applied', {
    name: '成本测算技能',
    ref: '成本测算技能',
    detail: '含税单价、预备费与原表只读规则已应用',
    parent: 'cost'
  });
  s.tool(
    6700,
    'cost-source',
    '读取归一化成本输入',
    'tables.select',
    { source: 'normalize', quoteRevision: R.rate === 2000 ? 2 : 1 },
    '表格插件 · Cordis',
    1900,
    '固定成本 60,000；门店数 30；预备费 10%。',
    { parent: 'cost', actor: '成本分析' }
  );
  s.tool(
    6800,
    'risk-doc',
    '核对验收与回滚条件',
    'documents.read',
    { file: '历史验收.md' },
    '文档插件 · Cordis',
    2600,
    WORK.sources['历史验收.md'],
    { parent: 'delivery', actor: '实施分析' }
  );
  s.tool(
    8750,
    'cost-code',
    '执行成本敏感性计算',
    'sandbox.execute',
    {
      language: 'python',
      code:
        'rate = ' +
        R.rate +
        '\nfixed = 60000\nfor stores in [20, 24, 30]:\n    total = round((fixed + stores * rate) * 1.10)\n    print(stores, total)'
    },
    '代码执行插件 · Cordis',
    5900,
    [20, 24, 30].map((n) => n + ' 家：' + money(computeQuote(n, 10, R.rate).total)).join('\n'),
    { parent: 'cost', actor: '成本分析' }
  );
  s.e(11000, 'tool/output', {
    id: 'cost-code',
    text: '读取已确认输入…\n计算 20 / 24 / 30 家三种范围…\n原始报价与门店表保持只读。'
  });
  s.tool(
    9750,
    'risk-summary',
    '整理实施风险与证据',
    'agent.analyze',
    { source: 'risk-doc', constraint: 'P95 < 200ms' },
    '智能体运行时',
    3800,
    '30 家预估延迟超标；建议分阶段开放，必须保留回滚与现场验收。',
    { parent: 'delivery', actor: '实施分析' }
  );
  s.e(13900, 'branch/status', {
    id: 'delivery',
    status: 'completed',
    note: '风险依据已返回 · 现场验收待执行'
  });
  s.e(15000, 'branch/status', {
    id: 'cost',
    status: 'completed',
    note: '三种范围已核算 · 等待选择'
  });
  if (R.rate !== 2000)
    s.e(15500, 'context/add', {
      title: '正式口径恢复为最新报价',
      source: '交付评审技能',
      text: '旧报价只保留作敏感性证据；下面的方案测算与正式产物统一采用有效 rev2。'
    });
  s.e(15600, 'quote/authoritative', { rate: 2000 });
  const t = s.text(
    16000,
    'analysis-result',
    '30 家方案超出预算，也超过历史延迟阈值。可以先缩小范围，保留预备费。下面的测算可直接调整，应用后才更新方案和预算。'
  );
  s.tool(
    t + 150,
    'surface-create',
    '生成试点测算界面',
    'canvas.create',
    { surfaceId: 'pilot-simulator', schema: WORK.surface, dataRevision: 1 },
    '界面插件 · Cordis',
    1100,
    '界面结构已校验；仅允许参数提交动作，无外部网络访问。'
  );
  s.e(t + 1250, 'surface/created', {
    schema: WORK.surface,
    data: { stores: 30, reserve: 10 },
    revision: 1
  });
  s.e(t + 1300, 'dsl/update', {
    version: 2,
    status: '等待参数 · 已完成分析保留',
    source: workflowSource(2)
  });
  s.e(t + 1400, 'gate/open', {
    id: 'tune',
    kind: 'genui',
    title: '调整试点范围',
    note: '参数草稿 · 应用后重新计算并同步产物',
    auto: 'apply'
  });
  return s.events;
}
function sceneCompose() {
  const s = script(),
    q = R.quote;
  s.e(0, 'surface/data-patch', { surfaceId: 'pilot-simulator', revision: 2, data: q });
  s.e(0, 'dsl/update', { version: 2, status: '按参数继续执行', source: workflowSource(2) });
  s.e(0, 'branch/status', { id: 'cost', status: 'running', note: '参数已接纳 · 仅重算受影响分支' });
  s.e(100, 'branch/status', { id: 'compose', status: 'waiting', note: '等待最新计算回执' });
  s.e(250, 'dependency/invalidated', {
    items: ['成本结果', '方案费用段落', '测算面板'],
    reason: '参数快照已变更'
  });
  s.tool(
    350,
    'recalculate',
    '按已接纳参数重算',
    'sandbox.execute',
    { stores: q.stores, reserve: q.reserve, rate: q.rate, inputRevision: 2 },
    '代码执行插件 · Cordis',
    3800,
    `固定成本 ${q.fixed} + 部署 ${q.variable} + 预备费 ${q.contingency} = ${q.total}。预算余量 ${q.headroom}。`,
    { parent: 'cost', actor: '成本分析' }
  );
  s.e(1700, 'tool/output', {
    id: 'recalculate',
    text: '校验参数快照 r2…\n旧计算保留，新值计算中…'
  });
  s.e(4300, 'branch/status', {
    id: 'cost',
    status: 'completed',
    note: '参数 r2 · ' + money(q.total) + ' 元'
  });
  s.e(4500, 'branch/status', { id: 'compose', status: 'running', note: '合并成本与实施结论' });
  s.tool(
    4800,
    'compose-plan',
    '生成实施方案',
    'documents.create',
    { name: '实施方案.md', inputs: ['cost@r2', 'delivery@r1'], scope: q.stores },
    '文档插件 · Cordis',
    3500,
    '实施方案 v1 已保存。',
    { parent: 'compose' }
  );
  s.tool(
    5000,
    'compose-budget',
    '生成预算明细',
    'tables.create',
    { name: '预算明细.csv', snapshot: q },
    '表格插件 · Cordis',
    2400,
    '预算明细 v1 已保存，公式与来源已附。',
    { parent: 'compose' }
  );
  s.tool(
    5300,
    'compose-ui',
    '更新测算产物',
    'canvas.update',
    { surfaceId: 'pilot-simulator', dataRevision: 2, quote: q },
    '界面插件 · Cordis',
    2100,
    '参数快照 r2 已应用到同一界面。',
    { parent: 'compose' }
  );
  s.e(8550, 'artifact/created', artifactSnapshot('plan', 1, q, WORK.clause));
  s.e(8650, 'artifact/created', artifactSnapshot('budget', 1, q, WORK.clause));
  s.e(8750, 'artifact/created', artifactSnapshot('dashboard', 1, q, WORK.clause));
  s.e(9100, 'branch/status', {
    id: 'compose',
    status: 'completed',
    note: '3 个产物 · 参数一致 · 待共同修订'
  });
  s.e(9200, 'dsl/update', {
    version: 2,
    status: '等待文本修订 · 分析结果保留',
    source: workflowSource(2)
  });
  s.e(9300, 'workflow/wait', { text: '分析分支已汇合 · 等待共同修订，后续核验与交付尚未执行' });
  let t = s.text(
    9500,
    'first-delivery',
    `已生成 ${q.stores} 家门店的方案，预计 ${money(q.total)} 元。三个产物使用相同参数。上线条款还需要你确认，文件暂未交付。`
  );
  s.phase(t + 200, 2, '修订上线条款，保留人和智能体的修改');
  t = s.human(
    t + 450,
    'edit-request',
    '上线条款我来改一下。先开 3 家观察 48 小时，你帮我补上异常回滚条件。',
    [],
    'steer'
  );
  s.e(t + 300, 'gate/open', {
    id: 'edit',
    kind: 'editor',
    title: '共同修改 · 实施方案 / 上线与回滚',
    note: '编辑基于 v1；智能体同时准备回滚补丁。',
    auto: 'save'
  });
  return s.events;
}
function sceneConflict() {
  const s = script();
  s.tool(
    100,
    'patch-clause',
    '应用智能体的回滚补丁',
    'documents.patch',
    { artifact: 'plan-v1', baseRevision: 1, section: 'rollout', proposed: WORK.agentClause },
    '文档插件 · Cordis',
    1700,
    'REVISION_CONFLICT：文档已被人工修改为修订 2，补丁基于修订 1；未覆盖人工内容。',
    { status: 'conflict' }
  );
  s.e(2000, 'gate/open', {
    id: 'merge',
    kind: 'merge',
    title: '同一段文字有两份修改',
    note: '你的修改已经保存。选择最终文本后继续，不会覆盖未确认的内容。',
    auto: 'merge'
  });
  return s.events;
}
function sceneVerify() {
  const s = script(),
    q = R.quote;
  s.e(0, 'dsl/update', { version: 2, status: '执行核验与导出', source: workflowSource(2) });
  s.e(50, 'dependency/invalidated', {
    items: ['方案预览', '评审包', '交付清单'],
    reason: '上线条款已合并，旧导出不再用于交付'
  });
  s.tool(
    200,
    'merge-write',
    '保存合并后的条款',
    'documents.patch',
    { baseRevision: 2, section: 'rollout', text: R.clause },
    '文档插件 · Cordis',
    1300,
    '条件写入成功；按用户确认的最终文字保存，未覆盖未确认的修改。'
  );
  s.e(1600, 'artifact/created', artifactSnapshot('plan', 2, q, R.clause));
  s.e(1750, 'artifact/created', artifactSnapshot('budget', 2, q, R.clause));
  s.e(1900, 'artifact/created', artifactSnapshot('dashboard', 2, q, R.clause));
  s.e(2300, 'context/add', {
    title: '长程上下文整理完成',
    source: '会话运行时',
    text: '保留目标、已确认参数、来源、人工条款和未完成项；完整调用历史仍可展开。没有重新执行已完成工作。'
  });
  s.phase(2600, 3, '逐项核对金额、引用和导出效果');
  s.tool(
    2800,
    'verify-data',
    '核对三个产物的一致性',
    'artifacts.verify',
    {
      artifacts: ['plan-v2', 'budget-v2', 'dashboard-v2'],
      checks: ['amount', 'scope', 'source', 'clause']
    },
    '产物插件 · Cordis',
    4300,
    '金额、门店数、预备费、报价来源与上线条款全部一致；现场验收仍待实施。'
  );
  s.tool(
    3000,
    'export-1',
    '导出评审包',
    'documents.export',
    { plan: 'plan-v2', budget: 'budget-v2', dashboard: 'dashboard-v2', format: 'pdf' },
    '文档插件 · Cordis',
    3400,
    'FONT_MISSING：导出缺少中文字体；未生成可交付文件。',
    { status: 'failed' }
  );
  s.tool(
    6750,
    'font-fix',
    '修复导出字体配置',
    'documents.configureExport',
    { font: 'Noto Sans CJK', scope: '本次导出' },
    '文档插件 · Cordis',
    1500,
    '本次导出已使用可用中文字体。'
  );
  s.tool(
    8550,
    'export-2',
    '重新导出评审包',
    'documents.export',
    { retryOf: 'export-1', revision: 2, sourceVersions: ['plan-v2', 'budget-v2', 'dashboard-v2'] },
    '文档插件 · Cordis',
    4000,
    '6 页评审包已生成；待版式检查。',
    { attempt: 2 }
  );
  s.e(
    10400,
    'queue/add',
    { id: 'followup-mail', text: '交付结束后，整理一份给产品团队的邮件草稿，不要发送。' },
    '用户'
  );
  s.e(11000, 'tool/output', { id: 'export-2', text: '渲染第 1–4 页…\n写入预算与来源附录…' });
  s.tool(
    12900,
    'visual-check',
    '检查导出分页与图表',
    'documents.inspect',
    { pages: 6, checks: ['font', 'overflow', 'chart-labels'] },
    '文档插件 · Cordis',
    2400,
    '6 页检查通过：无缺字、无截断；预算图表与表格金额一致。'
  );
  s.e(15700, 'artifact/created', artifactSnapshot('package', 1, q, R.clause));
  s.e(16000, 'artifacts/verified', {
    ids: ['plan-v2', 'budget-v2', 'dashboard-v2', 'package-v1'],
    checks: ['金额与范围一致', '引用指向已确认来源', '人工条款未被覆盖', '6 页导出检查通过'],
    unresolved: R.clause.includes('回滚') ? [] : ['用户选择的条款未包含回滚条件；上线前仍需补齐']
  });
  s.phase(16200, 4, '确认具体版本与目的地');
  const t = s.text(
    16400,
    'verified',
    '评审包已通过内容与导出检查。现场验收仍需实施，本次交付不会触发上线。请确认要交付的版本和范围。'
  );
  s.e(t + 300, 'gate/open', {
    id: 'publish',
    kind: 'approval',
    title: '交付到产品团队资料库？',
    note: '仅交付下列已核验版本；原始资料、对话、工具日志不包含在内。',
    auto: 'publish'
  });
  return s.events;
}
function scenePublish() {
  const s = script();
  s.e(0, 'dsl/update', { version: 2, status: '确认交付范围与回执', source: workflowSource(2) });
  if (R.publishDecision === 'local') {
    s.e(100, 'delivery/local', {});
    s.text(300, 'kept-local', '已保留在本次工作空间，没有向团队资料库交付。');
    s.next(2500, 'close');
    return s.events;
  }
  s.tool(
    150,
    'publish-write',
    '交付已确认的评审包',
    'documents.publish',
    {
      target: '产品团队 / 青禾零售',
      versions: ['plan-v2', 'budget-v2', 'dashboard-v2', 'package-v1'],
      idempotencyKey: 'demo-retail-release-01'
    },
    '文档插件 · Cordis',
    2800,
    '请求已经发出；响应连接中断，外部结果未知。',
    { status: 'unknown' }
  );
  s.e(2950, 'transport/state', {
    state: 'reconnecting',
    text: '交付回执未收到 · 保留已知内容，正在恢复连接'
  });
  s.e(5400, 'transport/state', {
    state: 'online',
    text: '连接已恢复 · 查询原请求结果，不重复写入'
  });
  s.tool(
    5700,
    'publish-reconcile',
    '核对原交付请求的回执',
    'documents.lookupReceipt',
    { idempotencyKey: 'demo-retail-release-01', readOnly: true },
    '文档插件 · Cordis',
    3300,
    '找到已完成交付：receipt-demo-01；4 个指定版本；目的地 产品团队 / 青禾零售。'
  );
  s.e(9200, 'tool/reconciled', { id: 'publish-write', receipt: 'receipt-demo-01' });
  s.e(9350, 'delivery/confirmed', {
    receipt: 'receipt-demo-01',
    target: '产品团队 / 青禾零售',
    versions: ['plan-v2', 'budget-v2', 'dashboard-v2', 'package-v1']
  });
  s.next(10000, 'close');
  return s.events;
}
function sceneClose() {
  const s = script();
  s.e(0, 'workflow/end', { status: 'completed' });
  s.e(0, 'dsl/update', {
    version: 2,
    status: '执行已结束 · 完整记录保留',
    source: workflowSource(2)
  });
  s.e(0, 'plan/update', {
    index: 5,
    note:
      R.publishDecision === 'local' ? '评审完成 · 产物仅本地保留' : '评审材料已交付 · 未执行上线'
  });
  const t = s.text(
    150,
    'main-final',
    `评审包${R.publishDecision === 'local' ? '已保留，未向外部交付' : '已交付并核对回执'}：${R.quote.stores} 家门店，预计 ${money(R.quote.total)} 元。你的上线条款已保留，原始资料未改。现场验收待实施，邮件尚未发送。`
  );
  s.e(t + 250, 'run/settled', { title: '评审材料处理完成' });
  if (R.queued) {
    s.e(t + 1400, 'queue/claimed', { id: 'followup-mail' });
    s.next(t + 1750, 'mail');
  } else s.e(t + 2000, 'sample/end', {});
  return s.events;
}
function sceneMail() {
  const s = script();
  s.e(0, 'run/start', { continuation: true });
  s.text(200, 'mail-intro', '继续处理排队的请求：只起草邮件，不发送。');
  s.tool(
    2100,
    'mail-draft',
    '生成交付邮件草稿',
    'documents.createDraft',
    { delivery: R.publishDecision === 'local' ? '未向外部交付' : 'receipt-demo-01', send: false },
    '文档插件 · Cordis',
    2500,
    '邮件草稿已保存；没有调用发送工具。'
  );
  s.e(4900, 'artifact/created', artifactSnapshot('mail', 1, R.quote, R.clause));
  s.e(5050, 'artifact/status', { id: 'mail-v1', status: '草稿 · 未发送' });
  const t = s.text(
    5300,
    'mail-final',
    R.publishDecision === 'local'
      ? '草稿已写好，注明材料仅本地保留。没有发送邮件。'
      : '邮件草稿已写好，附交付版本与待现场验收说明。没有发送邮件。'
  );
  s.e(t + 250, 'run/settled', { title: '邮件草稿已生成 · 未发送' });
  s.e(t + 1900, 'sample/end', {});
  return s.events;
}
const SCENES = {
  start: sceneStart,
  analysis: sceneAnalysis,
  compose: sceneCompose,
  conflict: sceneConflict,
  verify: sceneVerify,
  publish: scenePublish,
  close: sceneClose,
  mail: sceneMail
};
