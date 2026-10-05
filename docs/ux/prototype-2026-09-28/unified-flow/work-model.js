/* Data shared by previews, GenUI, patches and exports. All records are fixtures. */
const WORK = {
  title: '青禾零售 · 门店试点评审',
  prompt:
    '把青禾零售的门店需求整理成可评审的上线方案。预算控制在 12 万以内，比较试点范围，核实风险，给我实施方案、预算明细和可调参数的测算面板。原始资料不要改；交付前让我看一遍。',
  files: ['客户需求.md', '门店清单.csv', '报价记录.xlsx'],
  clause: '验收通过后，按计划开放全部试点门店。',
  humanClause: '先开放 3 家门店观察 48 小时，指标稳定后再扩大试点。',
  agentClause: '验收通过后扩大试点；出现异常时回滚到上一稳定版本。',
  mergedClause: '先开放 3 家门店观察 48 小时，指标稳定后再扩大试点；出现异常时回滚到上一稳定版本。',
  surface: {
    id: 'pilot-simulator',
    revision: 1,
    fields: [
      {
        key: 'stores',
        id: 'stores-number',
        type: 'integer',
        label: '试点门店数',
        minimum: 15,
        maximum: 30,
        initial: 30
      },
      {
        key: 'reserve',
        id: 'reserve-number',
        type: 'number',
        label: '预备费比例',
        minimum: 0,
        maximum: 20,
        initial: 10
      }
    ],
    views: ['metrics', 'bar-chart'],
    action: 'apply-scenario'
  },
  phases: ['核对资料', '分析与测算', '共同修订', '验证产物', '确认交付'],
  sources: {
    '客户需求.md':
      '青禾零售 / 客户需求\n\n拟覆盖 30 家门店。目标预算上限 120,000 元，所有报价含税。需要实施方案、预算与可交互测算。验收指标：订单同步 P95 < 200ms。上线时间与范围以评审结论为准。\n\n原文件只读。',
    '门店清单.csv':
      'store_id,region,orders_per_day\nS001,华东,840\nS002,华东,720\nS003,华南,650\n…\n\n演示统计：486 条记录，6 条重复，清洗后 480 条；涉及 30 家门店。联系方式已排除出分析上下文。',
    '报价记录.xlsx':
      '历史报价 rev1：部署单价 1,800 元 / 店，有效期已过。\n最新报价 rev2：部署单价 2,000 元 / 店，已包含税费。\n固定实施成本 60,000 元；预备费默认 10%。\n\n原始两版记录均保留，不覆盖。',
    '历史验收.md':
      '上次试点的订单同步 P95 为 180ms；全量扩展方案的压测预计 P95 为 210ms。历史测量不等于本次上线验收。上线前仍需完成现场验收。',
    交付评审技能:
      'review-package / 工作区技能\n\n先核对来源和版本，再整理约束。金额计算必须保留输入、公式与舍入规则。先做参数与引用的一致性检查，交付绑定具体产物版本。未知项不能写成已通过。',
    成本测算技能:
      'cost-analysis / 工作区技能\n\n含税口径保持一致；原数据只读。固定成本与门店变量成本分开，预备费单列。预算超限时比较范围，不虚构新的折扣。'
  }
};
function computeQuote(stores = 24, reserve = 10, rate = 2000) {
  const fixed = 60000,
    variable = stores * rate,
    subtotal = fixed + variable,
    contingency = Math.round((subtotal * reserve) / 100);
  return {
    stores,
    reserve,
    rate,
    fixed,
    variable,
    subtotal,
    contingency,
    total: subtotal + contingency,
    ceiling: 120000,
    headroom: 120000 - subtotal - contingency
  };
}
function money(n) {
  return Number(n).toLocaleString('zh-CN');
}
function workflowSource(version = 2) {
  return JSON.stringify(
    {
      schema: 'keeco.ux/workflow-example',
      name: 'retail-review',
      revision: version,
      inputs: {
        stores: 30,
        reserve: 10,
        quoteRevision: version === 1 ? '报价记录.rev1' : '已确认报价'
      },
      steps: [
        { id: 'normalize', use: 'tables.normalize', input: '门店清单.csv' },
        {
          id: 'analysis',
          parallel: [
            {
              id: 'cost',
              use: 'cost-analysis',
              stores: version === 1 ? '$input.store_count' : '$inputs.stores'
            },
            { id: 'delivery', use: 'implementation-review', dependsOn: 'normalize' }
          ]
        },
        { id: 'tune', surface: 'pilot-simulator', await: 'user.apply' },
        {
          id: 'compose',
          join: ['cost', 'delivery', 'tune'],
          outputs: ['方案', '预算', '测算面板']
        },
        { id: 'review', await: 'document.merge', baseRevision: 1 },
        { id: 'verify', checks: ['amounts', 'references', 'layout'] },
        { id: 'deliver', approval: 'exact-artifact-revisions', resume: 'receipt-check' }
      ]
    },
    null,
    2
  );
}
function artifactSnapshot(kind, version, quote, clause) {
  const names = {
    plan: '实施方案',
    budget: '预算明细',
    dashboard: '试点测算面板',
    package: '上线评审包',
    mail: '交付邮件草稿'
  };
  return {
    id: kind + '-v' + version,
    kind,
    version,
    name: names[kind],
    quote: { ...quote },
    clause,
    created: '本次会话',
    status: '待验证',
    rollbackIncluded: clause.includes('回滚'),
    sources: WORK.files.slice()
  };
}
function artifactText(a) {
  const q = a.quote;
  if (a.kind === 'budget')
    return `预算明细 v${a.version}\n\n试点 ${q.stores} 家；单价 ${q.rate} 元 / 店（含税）\n固定实施：${q.fixed}\n门店部署：${q.variable}\n预备费 ${q.reserve}%：${q.contingency}\n合计：${q.total}\n预算余量：${q.headroom}\n\n来源：${a.sources.join('、')}\n口径：预计费用，不构成报价承诺。`;
  if (a.kind === 'mail')
    return `收件人：产品团队（草稿，未发送）\n主题：青禾零售试点评审材料\n\n本次试点 ${q.stores} 家门店，预计费用 ${money(q.total)} 元。实施方案、预算明细与测算面板已完成一致性核验。\n${a.clause}\n\n现场验收尚未执行，材料不代表上线批准。`;
  return `${a.name} v${a.version}\n\n青禾零售试点\n范围：${q.stores} 家门店\n预计费用：${money(q.total)} 元（含税；预备费 ${q.reserve}%）\n预算上限：120,000 元\n\n上线与回滚\n${a.clause}\n\n验收条件\n订单同步 P95 < 200ms。现场验收待实施，不以资料核验代替现场结果。\n\n依赖\n预算与测算面板使用相同参数快照。来源：${a.sources.join('、')}。原始资料未修改。`;
}

// Real local downloads derived from the accepted snapshot; no simulated PDF bytes.
function artifactExport(a, delivery) {
  const q = a.quote,
    base = a.name + '-v' + a.version + '-演示';
  if (a.kind === 'budget')
    return {
      name: base + '.csv',
      type: 'text/csv;charset=utf-8',
      content:
        '\uFEFF项目,数量,单价或比例,金额（元）\n固定实施,1,60000,60000\n门店部署,' +
        q.stores +
        ',' +
        q.rate +
        ',' +
        q.variable +
        '\n预备费,1,' +
        q.reserve +
        '%,' +
        q.contingency +
        '\n合计,,,' +
        q.total +
        '\n预算余量,,,' +
        q.headroom +
        '\n'
    };
  if (a.kind === 'plan' || a.kind === 'mail')
    return {
      name: base + (a.kind === 'plan' ? '.md' : '.txt'),
      type: 'text/plain;charset=utf-8',
      content:
        artifactText(a) +
        (a.kind === 'mail'
          ? '\n交付状态：' + (delivery === 'local' ? '仅保留本地' : '回执已核对')
          : '') +
        '\n\n固定演示数据，非实际业务执行产物。'
    };
  const safe = (v) =>
    String(v).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const style =
    '*{box-sizing:border-box}body{font:14px/1.8 system-ui,sans-serif;color:#29372e;background:#f4f6f3;margin:0;padding:30px}main{max-width:860px;margin:auto}section{background:white;border:1px solid #dde4dd;padding:30px;margin:20px 0;border-radius:8px}h1{font-size:24px}h2{font-size:20px}h3{font-size:14px}small{color:#839085}table{border-collapse:collapse;width:100%}th,td{padding:10px;text-align:left;border-bottom:1px solid #e6ebe6}label{display:inline-block;margin:10px 20px 10px 0}input{display:block;padding:9px;font:inherit;border:1px solid #ccc;border-radius:4px}strong{font-size:20px}blockquote{border-left:2px solid #aac0af;padding-left:15px;margin-left:0}.warn{color:#986833}.bar{height:15px;background:#789783;max-width:100%;margin:15px 0}.sheet{min-height:420px}@media print{body{background:white;padding:0}.sheet{page-break-after:always;border:0;min-height:90vh}}';
  const table =
    '<table><tr><th>项目</th><th>金额（元）</th></tr><tr><td>固定实施</td><td>' +
    money(q.fixed) +
    '</td></tr><tr><td>' +
    q.stores +
    ' 家门店部署</td><td>' +
    money(q.variable) +
    '</td></tr><tr><td>预备费 ' +
    q.reserve +
    '%</td><td>' +
    money(q.contingency) +
    '</td></tr><tr><td>合计</td><td>' +
    money(q.total) +
    '</td></tr></table>';
  let body,
    script = '';
  if (a.kind === 'dashboard') {
    body =
      '<section><small>本地交互副本 · 不回写会话或已交付文件</small><h1>试点范围测算</h1><label>门店数<input id="n" type="number" min="15" max="30" value="' +
      q.stores +
      '"></label><label>预备费 (%)<input id="r" type="number" min="0" max="20" value="' +
      q.reserve +
      '"></label><div id="result"></div><h3>已确认的交付快照</h3>' +
      table +
      '<blockquote>' +
      safe(a.clause) +
      '</blockquote></section>';
    script =
      '<script>const n=document.getElementById("n"),r=document.getElementById("r"),out=document.getElementById("result");function update(){const count=Number(n.value),reserve=Number(r.value);if(!Number.isInteger(count)||count<15||count>30||!Number.isFinite(reserve)||reserve<0||reserve>20){out.textContent="门店数为15至30的整数，预备费为0至20。";return;}const total=Math.round((60000+count*2000)*(1+reserve/100));out.innerHTML="<p>本地测算：<strong>"+total.toLocaleString("zh-CN")+" 元</strong></p><div class=bar style=width:"+(total/150000*100)+"%></div><p>"+(total>120000?"超出预算 ":"预算余量 ")+Math.abs(120000-total).toLocaleString("zh-CN")+" 元</p>";}n.addEventListener("input",update);r.addEventListener("input",update);update();</script>';
  } else {
    body = [
      '<small>01 / 06</small><h1>青禾零售上线评审包</h1><p>试点 ' +
        q.stores +
        ' 家门店，预计费用 ' +
        money(q.total) +
        ' 元。材料检查已完成，现场验收待实施。</p>',
      '<small>02 / 06</small><h2>实施范围</h2><p>数据核对、门店接口验证、分批开放、运行观察。以人工确认条款决定开放次序。</p>',
      '<small>03 / 06</small><h2>预算明细</h2>' +
        table +
        '<p>含税报价 rev2；预算余量 ' +
        money(q.headroom) +
        ' 元。</p>',
      '<small>04 / 06</small><h2>上线与回滚</h2><blockquote>' +
        safe(a.clause) +
        '</blockquote>' +
        (!a.rollbackIncluded ? '<p class="warn">回滚条件待补充。</p>' : ''),
      '<small>05 / 06</small><h2>风险与验收</h2><p>订单同步 P95 必须低于 200ms。历史测量不代表本次验收。数据、接口与回滚均需现场核实；本次评审材料不是上线批准。</p>',
      '<small>06 / 06</small><h2>来源与版本</h2><p>' +
        a.sources.map(safe).join(' / ') +
        '</p><p>实施方案 v2 / 预算明细 v2 / 试点测算面板 v2</p><p>原始资料未修改。参数 r2 与人工确认条款形成同一交付快照。</p>'
    ]
      .map((x) => '<section class="sheet">' + x + '</section>')
      .join('');
  }
  return {
    name: base + '.html',
    type: 'text/html;charset=utf-8',
    content:
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      safe(a.name) +
      '</title><style>' +
      style +
      '</style><body><main><small>交互设计验收资料 · 固定演示数据 · 非实际业务执行</small>' +
      body +
      '</main>' +
      script +
      '</body></html>'
  };
}
