/* KeeCo interaction acceptance prototype. Fixed scenario events are authoritative
   only inside this demo; no production APIs, external writes or generated UUIDs. */
const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
function el(tag, cls, html = '') {
  const n = document.createElement(tag);
  n.className = cls;
  n.innerHTML = html;
  return n;
}
function icons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((n) => {
    n.classList.add('icon');
    n.style.setProperty('--icon', `url("assets/icons/${n.dataset.icon}.svg")`);
    n.setAttribute('aria-hidden', 'true');
  });
}
const empty = $('timeline').innerHTML;
function initialState() {
  return {
    clock: 0,
    frame: 0,
    speed: 1,
    playing: false,
    started: false,
    ended: false,
    stopping: false,
    active: false,
    following: true,
    userScrollUntil: 0,
    dirty: false,
    serial: 0,
    queue: [],
    logs: [],
    nodes: new Map(),
    calls: new Map(),
    blocks: new Map(),
    inputs: new Map(),
    branches: new Map(),
    artifacts: new Map(),
    gates: new Map(),
    dsl: new Map(),
    gate: null,
    phase: 0,
    rate: 2000,
    quote: computeQuote(30, 10),
    clause: WORK.clause,
    humanClause: WORK.humanClause,
    publishDecision: null,
    queued: false,
    panel: null,
    panelTab: 'content',
    activeCount: 0,
    workflow: null,
    delivery: null,
    draft: null,
    surface: null
  };
}
let R = initialState();
function changed() {
  R.dirty = true;
}
function append(node) {
  $('empty')?.remove();
  $('timeline').append(node);
  icons(node);
  changed();
  return node;
}
function process(node, parent) {
  if (parent && R.branches.has(parent)) {
    R.branches.get(parent).querySelector('.branch-calls').append(node);
    changed();
    return;
  }
  let group = $('timeline').lastElementChild;
  if (!group?.classList.contains('process-group')) {
    group = el(
      'section',
      'process-group',
      '<button class="process-toggle" aria-expanded="true"><span class="process-chevron"></span><span>处理过程</span><span class="process-count"></span></button><div class="process-body"></div>'
    );
    append(group);
  }
  group.querySelector('.process-body').append(node);
  group.querySelector('.process-count').textContent =
    group.querySelectorAll('.activity-entry,.reasoning-entry').length + ' 项';
  changed();
}
function enqueue(events) {
  events.forEach((e) => R.queue.push({ ...e, at: R.clock + e.at, order: ++R.serial }));
  R.queue.sort((a, b) => a.at - b.at || a.order - b.order);
}
function next(name) {
  enqueue(SCENES[name]());
}
function record(e) {
  const item = {
    eventId: 'sample-event-' + (R.logs.length + 1),
    seq: R.logs.length + 1,
    time: Math.round(R.clock),
    actor: e.actor || '系统',
    type: e.type,
    data: e.data
  };
  R.logs.push(item);
  $('event-count').textContent = R.logs.length;
  const list = $('event-list'),
    key = e.type + ':' + (e.data.id || '');
  let last = list.lastElementChild;
  if (e.type === 'message/delta' && last?.dataset.key === key) {
    last.dataset.count = Number(last.dataset.count) + 1;
    last.querySelector('small').textContent = '增量 ×' + last.dataset.count;
    last.querySelector('pre').textContent += JSON.stringify(item) + '\n';
  } else {
    last = el(
      'details',
      'event-item',
      `<summary><time>${(R.clock / 1000).toFixed(1)}s</time><code>${esc(e.type)}</code><small>${esc(item.actor)}</small></summary><pre>${esc(JSON.stringify(item, null, 2))}</pre>`
    );
    last.dataset.key = key;
    last.dataset.count = 1;
    list.append(last);
  }
}
function feedback(text) {
  $('activity').textContent = text;
  changed();
}
function user(d, caption = '已接收') {
  if (R.inputs.has(d.id)) return;
  const n = el(
    'article',
    'entry user-entry',
    `<div class="user-bubble">${d.files?.length ? '<div class="user-files">' + d.files.map((f) => `<button data-source="${esc(f)}">↗ ${esc(f)}</button>`).join('') + '</div>' : ''}<span>${esc(d.text)}</span></div><div class="delivery">${esc(caption)}</div>`
  );
  n.dataset.input = d.id;
  R.inputs.set(d.id, n);
  append(n);
}
function context(d) {
  const n = el(
    'details',
    'entry context-entry',
    `<summary><span class="context-mark">⊙</span>${esc(d.title)}<small>${esc(d.source)}</small></summary><p>${esc(d.text)}</p>`
  );
  append(n);
}
function plan(d) {
  R.phase = d.index;
  $('progress-rail').hidden = false;
  $('progress-rail').innerHTML = WORK.phases
    .map(
      (name, i) =>
        `<button data-phase="${i}" class="${i < d.index ? 'done' : i === d.index ? 'current' : ''}" aria-current="${i === d.index ? 'step' : 'false'}" ${i > d.index ? 'disabled' : ''}><span>${i < d.index ? '✓' : i + 1}</span>${name}</button>`
    )
    .join('');
  $('header-status').textContent = d.note;
  const mark = el(
    'div',
    'entry phase-anchor',
    `<span>${esc(d.index === 5 ? '交付结果' : WORK.phases[d.index])}</span>`
  );
  mark.dataset.phase = d.index;
  append(mark);
}
function tool(d) {
  if (R.calls.has(d.id)) return;
  const n = el(
    'details',
    'entry activity-entry tool-entry',
    `<summary><span class="action-mark">·</span><span class="action-name">${esc(d.title)}</span><span class="source-chip">${esc(d.source.split(' · ')[0])}</span><span class="action-status">准备参数</span></summary><div class="activity-detail"><div class="source-label">${esc(d.source)} · ${esc(d.name)} · ${esc(d.id)}</div><div class="detail-caption">参数</div><pre class="tool-args">正在接收参数…</pre><div class="detail-caption">输出</div><pre class="tool-output">尚未派发</pre></div>`
  );
  n.dataset.call = d.id;
  R.calls.set(d.id, { ...d, node: n, status: 'preparing', started: null });
  process(n, d.parent);
}
function toolState(id, status, output) {
  const c = R.calls.get(id);
  if (!c) return;
  if (status === 'running') c.started = R.clock;
  c.status = status;
  c.node.dataset.status = status;
  c.node.classList.toggle('running', status === 'running');
  c.node.classList.toggle('failed', ['failed', 'conflict'].includes(status));
  c.node.classList.toggle('uncertain', ['unknown', 'invalid', 'cancelled'].includes(status));
  c.node.querySelector('.action-mark').textContent =
    {
      running: '',
      completed: '✓',
      failed: '!',
      invalid: '○',
      unknown: '?',
      conflict: '⇄',
      cancelled: '−'
    }[status] || '·';
  c.node.querySelector('.action-mark').classList.toggle('running', status === 'running');
  c.node.querySelector('.action-status').textContent = {
    preparing: '准备参数',
    ready: '待派发',
    running: '执行中',
    completed: c.started === null ? '已完成' : ((R.clock - c.started) / 1000).toFixed(1) + 's',
    failed: '失败',
    invalid: '校验未通过 · 未执行',
    unknown: '结果未知',
    conflict: '版本冲突 · 未写入',
    cancelled: '已停止'
  }[status];
  if (output !== undefined) {
    c.node.querySelector('.tool-output').textContent = output;
    c.output = output;
  }
  const group = c.node.closest('.process-group');
  if (group) {
    const total = group.querySelectorAll('.activity-entry,.reasoning-entry').length,
      failed = group.querySelectorAll('.activity-entry.failed').length;
    group.querySelector('.process-count').textContent =
      total + ' 项' + (failed ? ' · ' + failed + ' 次异常' : '');
  }
  changed();
}
function workflow(d) {
  const n = el(
    'section',
    'entry workflow-card',
    `<header><span class="workflow-symbol">⑂</span><strong>${esc(d.name)}</strong><small>DSL r${d.revision}</small><button data-panel="dsl">查看脚本 ↗</button></header><div class="workflow-lanes"></div><footer>分析分支并行执行，依赖满足后汇合</footer>`
  );
  append(n);
  R.workflow = n;
  for (const lane of d.lanes) {
    const row = el(
      'details',
      'workflow-branch',
      `<summary><span class="branch-dot"></span><strong>${esc(lane.name)}</strong><span class="branch-state">等待依赖</span></summary><div class="branch-note"></div><div class="branch-calls"></div>`
    );
    row.open = true;
    row.dataset.branch = lane.id;
    n.querySelector('.workflow-lanes').append(row);
    R.branches.set(lane.id, row);
  }
}
function branch(d) {
  const b = R.branches.get(d.id);
  if (!b) return;
  b.dataset.status = d.status;
  b.querySelector('.branch-state').textContent = {
    running: '执行中',
    completed: '已返回',
    waiting: '等待依赖',
    cancelled: '已停止'
  }[d.status];
  b.querySelector('.branch-note').textContent = d.note;
  changed();
}
function addArtifact(d) {
  if (R.artifacts.has(d.id)) return;
  if (d.version > 1) statusArtifact(d.kind + '-v' + (d.version - 1), '旧版 · 保留作对照');
  const a = { ...d };
  R.artifacts.set(a.id, a);
  const n = el(
    'div',
    'entry file-entry',
    `<button class="artifact-button" data-artifact="${esc(a.id)}"><span data-icon="file-text"></span><span><strong>${esc(a.name)} <em>v${a.version}</em></strong><small>${esc(a.status)} · ${a.kind === 'mail' ? '邮件正文' : a.quote.stores + ' 家 · ' + money(a.quote.total) + ' 元'}</small></span><span class="open-arrow">↗</span></button>`
  );
  n.dataset.artifact = a.id;
  append(n);
  $('file-toggle').hidden = false;
  $('file-toggle').textContent = '产物 ' + R.artifacts.size;
  refreshPanel();
}
function statusArtifact(id, status) {
  const a = R.artifacts.get(id);
  if (!a) return;
  a.status = status;
  const n = $('timeline').querySelector(`[data-artifact="${id}"] small`);
  if (n)
    n.textContent =
      status +
      ' · ' +
      (a.kind === 'mail' ? '邮件正文' : a.quote.stores + ' 家 · ' + money(a.quote.total) + ' 元');
  refreshPanel();
}
function gate(d) {
  if (R.gates.has(d.id)) return;
  R.gate = { ...d, settled: false, editing: false };
  R.gates.set(d.id, R.gate);
  const n = el(
    'section',
    'entry decision-card',
    `<header><span class="decision-mark">${d.kind === 'approval' ? '◇' : d.kind === 'genui' ? '▦' : '↳'}</span><strong>${esc(d.title)}</strong><small>${d.kind === 'genui' ? 'GenUI · schema r1' : d.kind === 'merge' ? '修订冲突' : '需要你参与'}</small></header><p class="decision-note">${esc(d.note)}</p><div class="decision-content"></div><div class="decision-result" role="status"></div>`
  );
  n.dataset.gate = d.id;
  R.gate.node = n;
  const body = n.querySelector('.decision-content');
  if (d.kind === 'choice')
    body.innerHTML =
      '<div class="decision-actions">' +
      d.options
        .map((o) => `<button data-gate-action="${o.value}">${esc(o.label)}</button>`)
        .join('') +
      '</div>';
  if (d.kind === 'genui')
    body.innerHTML = `<div class="simulator"><div class="sim-controls">${R.surface.schema.fields.map((f) => `<label>${esc(f.label)}${f.key === 'reserve' ? ' (%)' : ''}<input id="${esc(f.id)}" type="number" min="${f.minimum}" max="${f.maximum}" step="1" value="${R.surface.data[f.key]}" aria-label="${esc(f.label)}"></label>`).join('')}</div><div id="sim-result"></div><div class="decision-actions"><button data-gate-action="apply" id="apply-quote">应用参数并重算</button><button data-gate-action="recommend">使用 24 家建议值</button><button data-panel="surface">界面数据与动作</button></div><small class="field-note">参数仅在此预览；提交后才影响下游产物。</small></div>`;
  if (d.kind === 'editor')
    body.innerHTML = `<div class="edit-context"><small>当前产物 v1 · 文本修订 r1</small><blockquote>${esc(WORK.clause)}</blockquote></div><label class="edit-label">你的修改<textarea id="human-clause" aria-label="编辑上线条款">${esc(WORK.humanClause)}</textarea></label><div class="collaborator-state"><span class="presence-dot"></span>智能体正在准备“异常回滚”补丁</div><div class="decision-actions"><button data-gate-action="save">保存我的修改</button><button data-artifact="plan-v1">查看整份方案</button></div>`;
  if (d.kind === 'merge')
    body.innerHTML = `<div class="merge-grid"><section><small>共同基础 · r1</small><p>${esc(WORK.clause)}</p></section><section><small>你的修改 · r2 已保存</small><p>${esc(R.humanClause)}</p></section><section><small>智能体补丁 · 基于 r1</small><p>${esc(WORK.agentClause)}</p></section></div><label class="edit-label">合并后的条款<textarea id="merged-clause" aria-label="合并后的条款">${esc(R.humanClause + ' 出现异常时回滚到上一稳定版本。')}</textarea></label><div class="decision-actions"><button data-gate-action="merge">保存合并并继续</button><button data-gate-action="mine">保留我的文字</button><button data-gate-action="agent">采用智能体建议</button></div>`;
  if (d.kind === 'approval')
    body.innerHTML = `<div class="approval-versions">${['plan-v2', 'budget-v2', 'dashboard-v2', 'package-v1'].map((id) => `<button data-artifact="${id}"><span>✓</span>${esc(R.artifacts.get(id).name)} <small>v${R.artifacts.get(id).version}</small> ↗</button>`).join('')}</div><div class="approval-target"><span>目的地</span><strong>产品团队 / 青禾零售</strong><small>不发送邮件 · 不执行上线</small></div><div class="decision-actions"><button data-gate-action="publish">确认交付这些版本</button><button data-gate-action="local">只保留在本地</button></div>`;
  append(n);
  if (d.kind === 'genui') updateSimulator();
  $('pending').hidden = false;
  $('pending-text').textContent = d.title;
  $('announce').textContent = d.title;
  enqueue([{ at: 14000, type: 'gate/auto', data: { id: d.id }, actor: '自动演示' }]);
  feedback(d.kind === 'genui' ? '等你确认参数' : '等待你的回应');
}
function updateSimulator() {
  const stores = Number($('stores-number')?.value),
    reserve = Number($('reserve-number')?.value);
  const valid =
    Number.isInteger(stores) &&
    stores >= 15 &&
    stores <= 30 &&
    Number.isFinite(reserve) &&
    reserve >= 0 &&
    reserve <= 20;
  const q = computeQuote(stores, reserve),
    ok = valid && q.headroom >= 0;
  $('sim-result').innerHTML = valid
    ? `<div class="metric-row"><div><small>预计费用</small><strong class="${q.headroom < 0 ? 'warning' : ''}">${money(q.total)} <em>元</em></strong></div><div><small>${q.headroom < 0 ? '超过预算' : '预算余量'}</small><strong>${money(Math.abs(q.headroom))} <em>元</em></strong></div></div>${costChart(q)}<p class="sim-validation ${ok ? '' : 'warning'}">${ok ? '在 12 万预算内，可以提交。' : '超出预算。请调整范围或预备费，原结果暂不变。'}</p>`
    : '<p class="sim-validation warning">门店数须为 15–30 的整数；预备费须为 0–20%。</p>';
  $('apply-quote').disabled = !ok;
  return ok ? q : null;
}
function actGate(action, automatic = false) {
  const g = R.gate;
  if (!g || g.settled || R.stopping || R.ended) return;
  if (action === 'recommend') {
    $('stores-number').value = '24';
    $('reserve-number').value = '10';
    g.editing = true;
    updateSimulator();
    record({
      type: 'surface/draft-changed',
      actor: '用户',
      data: { id: g.id, stores: 24, reserve: 10 }
    });
    return;
  }
  let payload = { action };
  if (g.id === 'tune') {
    if (automatic) {
      $('stores-number').value = '24';
      $('reserve-number').value = '10';
    }
    const q = updateSimulator();
    if (!q) return;
    payload.quote = q;
  }
  if (g.id === 'edit') {
    const text = $('human-clause').value.trim();
    if (!text) {
      g.node.querySelector('.decision-result').textContent = '请保留一段有效条款。';
      return;
    }
    payload.text = text;
  }
  if (g.id === 'merge') {
    payload.text =
      action === 'mine'
        ? R.humanClause
        : action === 'agent'
          ? WORK.agentClause
          : $('merged-clause').value.trim();
    if (!payload.text) return;
  }
  g.settled = true;
  g.node.querySelectorAll('[data-gate-action],input,textarea').forEach((n) => (n.disabled = true));
  g.node.querySelector('.decision-result').textContent = '正在提交…';
  emit('action/submitted', { id: g.id, ...payload }, automatic ? '自动演示人物' : '用户');
  enqueue([
    { at: 250, type: 'action/accepted', data: { id: g.id, ...payload }, actor: '接纳回执' },
    { at: 750, type: 'action/applied', data: { id: g.id, ...payload }, actor: '应用回执' }
  ]);
  if (!R.playing) {
    R.playing = true;
    $('play').textContent = '暂停演示';
    document.body.classList.remove('paused');
  }
}
function actionApplied(d) {
  const g = R.gates.get(d.id);
  if (!g) return;
  g.node.classList.add('resolved');
  g.node.querySelector('.decision-result').textContent = '✓ 已应用于后续处理';
  $('pending').hidden = true;
  R.gate = null;
  if (d.id === 'quote') {
    R.rate = d.action === 'historical' ? 1800 : 2000;
    user({
      id: 'decision-quote',
      text:
        d.action === 'historical'
          ? '先看旧价敏感性对比；正式产物采用有效报价。'
          : '采用最新含税报价。'
    });
    next('analysis');
  }
  if (d.id === 'tune') {
    g.node.querySelector('.field-note').textContent = '参数 r2 已应用 · 后续产物共用该快照';
    R.quote = d.quote;
    user({
      id: 'decision-tune',
      text: `采用 ${d.quote.stores} 家门店、${d.quote.reserve}% 预备费，预计 ${money(d.quote.total)} 元。`
    });
    next('compose');
  }
  if (d.id === 'edit') {
    g.node.querySelector('.collaborator-state').textContent =
      '你的文字已保存 · 核对智能体补丁的基础版本';
    R.humanClause = d.text;
    context({ title: '你的修改已保存', source: '文本修订 r2', text: d.text });
    next('conflict');
  }
  if (d.id === 'merge') {
    g.node.querySelector('textarea').value = d.text;
    g.node.querySelector('.decision-result').textContent =
      '✓ ' + { mine: '保留你的文字', agent: '采用智能体建议', merge: '合并结果已保存' }[d.action];
    R.clause = d.text;
    context({ title: '冲突已解决', source: '人工确认', text: d.text });
    next('verify');
  }
  if (d.id === 'publish') {
    R.publishDecision = d.action;
    next('publish');
  }
}
function emit(type, data = {}, actor = '系统') {
  consume({ type, data, actor });
}
function consume(e) {
  record(e);
  const d = e.data;
  switch (e.type) {
    case 'scene/next':
      next(d.name);
      break;
    case 'input/draft':
      R.draft = { ...d, shown: 0 };
      $('attachment-chips').hidden = !d.files.length;
      $('attachment-chips').innerHTML = d.files.map((f) => '<span>' + esc(f) + '</span>').join('');
      break;
    case 'input/sent':
      R.draft = null;
      $('input').value = '';
      $('send').disabled = true;
      $('attachment-chips').hidden = true;
      user(d, '发送中');
      break;
    case 'input/accepted':
      R.inputs
        .get(d.id)
        ?.querySelector('.delivery')
        ?.replaceChildren(document.createTextNode('已接收'));
      break;
    case 'input/applied': {
      const n = R.inputs.get(d.id);
      if (n)
        n.querySelector('.delivery').textContent = d.mode === 'steer' ? '补充已应用于后续处理' : '';
      break;
    }
    case 'run/start':
      R.active = true;
      $('stop').hidden = false;
      $('title').textContent = WORK.title;
      $('system-dot').classList.add('active');
      break;
    case 'message/start': {
      const reasoning = d.kind === 'reasoning';
      const n = el(
        reasoning ? 'details' : 'div',
        reasoning ? 'entry reasoning-entry' : 'entry text-entry',
        reasoning
          ? '<summary>思考摘要</summary><div class="reasoning-body"><span class="typing"></span></div>'
          : '<span class="typing"></span>'
      );
      if (reasoning) n.open = true;
      n.dataset.message = d.id;
      if (reasoning) process(n);
      else append(n);
      R.blocks.set(d.id, {
        node: n.querySelector('span'),
        text: '',
        shown: '',
        ended: false,
        carry: 0
      });
      break;
    }
    case 'message/delta': {
      const b = R.blocks.get(d.id);
      if (b) b.text += d.text;
      break;
    }
    case 'message/end': {
      const b = R.blocks.get(d.id);
      if (b) {
        b.text = d.text;
        b.ended = true;
      }
      break;
    }
    case 'context/add':
      context(d);
      break;
    case 'plan/update':
      plan(d);
      break;
    case 'tool/preparing':
      tool(d);
      break;
    case 'tool/call': {
      const c = R.calls.get(d.id);
      if (c) {
        c.node.querySelector('.tool-args').textContent = JSON.stringify(d.args, null, 2);
        toolState(d.id, 'ready');
      }
      break;
    }
    case 'tool/dispatched':
      toolState(d.id, 'running');
      break;
    case 'tool/output': {
      const c = R.calls.get(d.id);
      if (c) c.node.querySelector('.tool-output').textContent = d.text;
      changed();
      break;
    }
    case 'tool/result':
      toolState(d.id, d.status, d.output);
      break;
    case 'skill/applied': {
      const n = el(
        'div',
        'entry skill-entry',
        `<span>✓</span><button data-source="${esc(d.ref)}">${esc(d.name)}</button><small>已应用 · ${esc(d.detail)}</small>`
      );
      if (d.parent && R.branches.has(d.parent))
        R.branches.get(d.parent).querySelector('.branch-calls').append(n);
      else append(n);
      break;
    }
    case 'dsl/update': {
      R.dsl.set(d.version, { ...R.dsl.get(d.version), ...d });
      let n = R.nodes.get('dsl-' + d.version);
      if (!n) {
        n = el(
          'button',
          'entry dsl-entry',
          `<span class="mono">{ }</span><strong>评审工作流 · r${d.version}</strong><span class="dsl-status"></span><span>↗</span>`
        );
        n.dataset.dsl = d.version;
        R.nodes.set('dsl-' + d.version, n);
        append(n);
      }
      n.querySelector('.dsl-status').textContent = d.status;
      if (R.panel?.type === 'dsl') refreshPanel();
      break;
    }
    case 'workflow/start':
      workflow(d);
      break;
    case 'branch/status':
      branch(d);
      break;
    case 'workflow/wait':
      R.workflow.querySelector('footer').textContent = d.text;
      break;
    case 'workflow/end':
      R.workflow.querySelector('footer').textContent = '本次编排已结束 · 分支记录与来源保留';
      break;
    case 'surface/created':
      R.surface = d;
      break;
    case 'surface/data-patch':
      if (R.surface) {
        R.surface.revision = d.revision;
        R.surface.data = d.data;
      }
      break;
    case 'tool/reconciled': {
      const c = R.calls.get(d.id);
      if (c) {
        toolState(
          d.id,
          'completed',
          (c.output || '') + '\n对账已确认：' + d.receipt + '。没有再次发布。'
        );
        c.node.querySelector('.action-status').textContent = '已核对 · 原回执超时';
      }
      break;
    }
    case 'quote/authoritative':
      R.rate = d.rate;
      break;
    case 'gate/open':
      gate(d);
      break;
    case 'gate/auto':
      if (R.gate?.id === d.id && !R.gate.editing && !R.gate.settled && $('autoplay').checked)
        actGate(R.gate.auto, true);
      break;
    case 'action/accepted':
      R.gates
        .get(d.id)
        ?.node.querySelector('.decision-result')
        ?.replaceChildren(document.createTextNode('已接纳 · 正在应用'));
      break;
    case 'action/applied':
      actionApplied(d);
      break;
    case 'dependency/invalidated':
      context({
        title: '受影响内容待重新确认',
        source: '依赖变化',
        text: d.reason + '：' + d.items.join('、')
      });
      break;
    case 'artifact/created':
      addArtifact(d);
      break;
    case 'artifact/status':
      statusArtifact(d.id, d.status);
      break;
    case 'artifacts/verified':
      d.ids.forEach((id) => statusArtifact(id, '已核验 · 待交付'));
      append(
        el(
          'section',
          'entry verification-card',
          '<strong>产物核验</strong>' +
            d.checks.map((x) => '<div><span>✓</span>' + esc(x) + '</div>').join('') +
            (d.unresolved || [])
              .map((x) => '<div class="warning">△ ' + esc(x) + '</div>')
              .join('') +
            '<small>现场验收待实施，本次仅核验评审材料。</small>'
        )
      );
      break;
    case 'queue/add':
      R.queued = true;
      $('queue-dock').hidden = false;
      $('queue-dock').querySelector('p').textContent = d.text;
      break;
    case 'queue/claimed':
      if (R.queued) {
        R.queued = false;
        $('queue-dock').hidden = true;
        user(
          { id: 'queued-mail', text: '交付结束后，整理一份给产品团队的邮件草稿，不要发送。' },
          '从队列进入本轮'
        );
      }
      break;
    case 'transport/state':
      $('transport-note').hidden = d.state === 'online';
      $('transport-note').textContent = d.text;
      context({
        title: d.text,
        source: '传输状态',
        text: '模拟传输事件；前端不把失去连接推断为成功或失败。'
      });
      break;
    case 'delivery/local':
      ['plan-v2', 'budget-v2', 'dashboard-v2', 'package-v1'].forEach((id) =>
        statusArtifact(id, '已核验 · 仅本地')
      );
      append(
        el(
          'div',
          'entry delivery-receipt',
          '<strong>已保留本地</strong><p>没有调用交付写入；所有产物可继续查看和下载。</p>'
        )
      );
      break;
    case 'delivery/confirmed':
      R.delivery = d;
      d.versions.forEach((id) => statusArtifact(id, '已交付 · 回执已核对'));
      append(
        el(
          'div',
          'entry delivery-receipt',
          `<strong>✓ 交付回执已核对</strong><p>${esc(d.target)}</p><small>${esc(d.receipt)} · ${d.versions.length} 个指定版本 · 未重复发布</small><button data-artifact="package-v1">打开评审包 ↗</button>`
        )
      );
      break;
    case 'run/settled':
      R.active = false;
      $('stop').hidden = true;
      append(el('div', 'entry end-marker', '✓ ' + esc(d.title)));
      break;
    case 'sample/end':
      finish();
      break;
    case 'control/stopped':
      R.calls.forEach((c) => {
        if (['running', 'ready', 'preparing'].includes(c.status))
          toolState(c.id, 'cancelled', '已收到演示停止回执。已完成产物保留。');
      });
      R.branches.forEach((b, id) => {
        if (['running', 'waiting'].includes(b.dataset.status))
          branch({ id, status: 'cancelled', note: '已收到停止回执' });
      });
      R.blocks.forEach((b) => {
        if (!b.ended) {
          b.text = b.shown;
          b.ended = true;
        }
      });
      if (R.gate) {
        R.gate.node.querySelectorAll('button,input,textarea').forEach((n) => (n.disabled = true));
        R.gate.node.querySelector('.decision-result').textContent = '本轮已停止';
      }
      $('pending').hidden = true;
      append(el('div', 'entry end-marker', '已停止 · 已有内容与产物保留'));
      finish();
      break;
  }
  changed();
}
function costChart(q) {
  const width = Math.min(100, (q.total / 150000) * 100);
  return `<div class="cost-chart" role="img" aria-label="预计费用 ${q.total} 元，预算上限 120000 元"><div class="cost-track"><div class="cost-fill ${q.headroom < 0 ? 'over' : ''}" style="width:${width}%"></div><i style="left:80%"></i></div><div class="chart-labels"><span>0</span><span>预算上限 120,000</span><span>150,000</span></div></div>`;
}
function quoteTable(q) {
  return `<table><thead><tr><th>项目</th><th>计算依据</th><th>金额 / 元</th></tr></thead><tbody><tr><td>固定实施</td><td>一次性</td><td>${money(q.fixed)}</td></tr><tr><td>门店部署</td><td>${q.stores} × ${money(q.rate)}</td><td>${money(q.variable)}</td></tr><tr><td>预备费</td><td>${q.reserve}%</td><td>${money(q.contingency)}</td></tr><tr class="total"><td>合计</td><td>含税</td><td>${money(q.total)}</td></tr></tbody></table>`;
}
function artifactBody(a) {
  const q = a.quote;
  if (a.kind === 'budget')
    return `<h2>预算明细</h2><p>试点 ${q.stores} 家 · 报价 rev2 · 参数 r2</p>${quoteTable(q)}${costChart(q)}<p>预算余量 ${money(q.headroom)} 元。预计费用，不构成最终报价承诺。</p>`;
  if (a.kind === 'dashboard')
    return `<h2>试点测算</h2><p>已应用快照 · ${q.stores} 家 · 预备费 ${q.reserve}%</p><div class="metric-row"><div><small>预计费用</small><strong>${money(q.total)}</strong></div><div><small>预算余量</small><strong>${money(q.headroom)}</strong></div></div>${costChart(q)}${quoteTable(q)}<h3>上线条件</h3><p>${esc(a.clause)}</p><small>历史产物快照只读；参数变更在会话中的 GenUI 提交。</small>`;
  if (a.kind === 'mail')
    return (
      '<h2>交付邮件草稿</h2><pre class="prose-pre">' +
      esc(
        artifactText(a).replace(
          '已完成一致性核验。',
          R.publishDecision === 'local'
            ? '已完成一致性核验，材料仅保留本地。'
            : '已完成一致性核验。'
        )
      ) +
      '</pre><small>没有发送邮件。</small>'
    );
  if (a.kind === 'package')
    return `<h2>上线评审包</h2><p>6 页导出 · 以下预览为内容投影</p><div class="package-pages"><span>01 评审结论</span><span>02 实施范围</span><span>03 预算明细</span><span>04 上线与回滚</span><span>05 风险与验收</span><span>06 资料来源</span></div><h3>评审结论</h3><p>${q.stores} 家门店，预计 ${money(q.total)} 元。</p><p>${esc(a.clause)}</p><h3>关联版本</h3>${['plan-v2', 'budget-v2', 'dashboard-v2'].map((id) => `<button class="linked-artifact" data-artifact="${id}">${esc(R.artifacts.get(id).name)} v2 ↗</button>`).join('')}<p>现场验收待实施。此次交付不是上线批准。</p>`;
  return `<small>青禾零售 · 评审材料</small><h2>实施方案</h2><h3>范围与成本</h3><p>本轮覆盖 ${q.stores} 家门店，预计 ${money(q.total)} 元，含 ${q.reserve}% 预备费。保留预算余量 ${money(q.headroom)} 元。</p><h3>上线与回滚</h3><blockquote>${esc(a.clause)}</blockquote><h3>实施步骤</h3><ol><li>核对数据与门店接口。</li><li>验证同步延迟和异常回滚。</li><li>按已确认条款逐步开放试点。</li></ol><h3>验收与限制</h3>${!a.rollbackIncluded ? '<p class="warning">当前条款未包含回滚条件，上线前需补齐。</p>' : ''}<p>订单同步 P95 必须低于 200ms。现场验收待实施，历史记录只作为设计依据。</p><h3>预算关联</h3><button class="linked-artifact" data-artifact="budget-v${a.version}">预算明细 v${a.version} ↗</button>`;
}
function openPanel(type, key) {
  R.panel = { type, key };
  R.panelTab = 'content';
  $('work-panel').hidden = false;
  $('event-panel').hidden = true;
  $('events-toggle').setAttribute('aria-expanded', 'false');
  renderPanel();
  changed();
}
function refreshPanel() {
  if (R.panel && !$('work-panel').hidden) renderPanel();
}
function renderPanel() {
  const { type, key } = R.panel,
    body = $('work-content');
  $('work-tabs').hidden = true;
  $('work-select').hidden = true;
  $('work-download').hidden = true;
  if (type === 'artifact') {
    const a = R.artifacts.get(key);
    if (!a) return;
    $('work-title').textContent = a.name;
    $('work-meta').textContent = 'v' + a.version + ' · ' + a.status;
    $('work-select').hidden = false;
    $('work-select').innerHTML = [...R.artifacts.values()]
      .map(
        (x) =>
          `<option value="${x.id}" ${x.id === key ? 'selected' : ''}>${esc(x.name)} · v${x.version}</option>`
      )
      .join('');
    $('work-tabs').hidden = false;
    $('work-tabs').innerHTML = ['content', 'changes', 'sources']
      .map(
        (t, i) =>
          `<button data-artifact-tab="${t}" aria-selected="${R.panelTab === t}">${['内容', '变更', '来源'][i]}</button>`
      )
      .join('');
    if (R.panelTab === 'content')
      body.innerHTML = '<article class="paper">' + artifactBody(a) + '</article>';
    if (R.panelTab === 'changes')
      body.innerHTML =
        a.version > 1
          ? `<article class="paper"><h3>v1 → v${a.version}</h3><div class="diff-old">− ${esc(WORK.clause)}</div><div class="diff-new">+ ${esc(a.clause)}</div><p>金额仍为 ${money(a.quote.total)} 元，参数未变。文档修订后重新生成并核验关联产物。</p><button data-artifact="${a.kind}-v1">查看原版本 ↗</button></article>`
          : '<article class="paper"><h3>首次生成</h3><p>无前一版本。来源与输入参数保留在来源页。</p></article>';
    if (R.panelTab === 'sources')
      body.innerHTML = `<article class="paper"><h3>来源与依赖</h3>${a.sources.map((x) => `<button class="linked-artifact" data-source="${esc(x)}">${esc(x)} ↗</button>`).join('')}<h3>已接纳参数 r2</h3><pre>${esc(JSON.stringify(a.quote, null, 2))}</pre><p>报价 rev2 → 成本核算 → 方案 / 预算 / 面板 → 一致性核验 → 评审包。</p><p>原文件只读。文本采用人工确认后的条款。</p></article>`;
    $('work-download').hidden = false;
    $('work-download').textContent = {
      budget: '下载预算 CSV',
      dashboard: '下载交互 HTML',
      package: '下载评审包 HTML',
      plan: '下载方案 Markdown',
      mail: '下载邮件草稿'
    }[a.kind];
  } else if (type === 'source') {
    $('work-title').textContent = key;
    $('work-meta').textContent = '固定演示资料 · 只读';
    body.innerHTML =
      '<article class="paper"><pre class="prose-pre">' +
      esc(WORK.sources[key] || '此资料未纳入演示。') +
      '</pre></article>';
  } else if (type === 'dsl') {
    const d = R.dsl.get(Number(key)) || [...R.dsl.values()].at(-1);
    $('work-title').textContent = '评审工作流';
    $('work-meta').textContent = d ? 'r' + d.version + ' · ' + d.status : '尚未生成';
    body.innerHTML = d
      ? `<div class="dsl-version-list">${[...R.dsl.values()].map((x) => `<button data-dsl="${x.version}" ${x.version === d.version ? 'class="selected"' : ''}>r${x.version}</button>`).join('')}</div>${d.diagnostic ? '<p class="diagnostic">' + esc(d.diagnostic) + '<br>校验未通过，没有派发节点。</p>' : ''}<pre class="source-code">${esc(d.source)}</pre><p class="panel-footnote">KeeCo UX 示例 DSL；本页展示校验与执行事件，不运行此源码。</p>`
      : '<p>执行脚本将在资料口径确认后生成。</p>';
  } else if (type === 'surface') {
    $('work-title').textContent = '试点测算界面';
    $('work-meta').textContent = 'GenUI · 固定白名单组件';
    body.innerHTML =
      '<article class="paper"><h3>结构</h3><pre>' +
      esc(
        JSON.stringify(
          {
            surfaceId: 'pilot-simulator',
            schema: R.surface?.schema,
            data: R.surface?.data,
            dataRevision: R.surface?.revision
          },
          null,
          2
        )
      ) +
      '</pre><h3>动作边界</h3><p>本地改值只预览；提交动作接纳后触发成本重算。参数快照关联所有产物。无外部网络、任意 HTML 或脚本执行。</p></article>';
  }
  icons(body);
}
function download(name, data, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
function finish() {
  R.active = false;
  R.ended = true;
  R.playing = false;
  $('live-indicator').hidden = true;
  $('play').textContent = '重新播放';
  $('stop').hidden = true;
  $('system-dot').classList.remove('active');
  $('system-status').textContent = R.stopping ? '已停止' : '就绪';
  feedback('');
  $('input-hint').textContent = '演示结束 · 产物、版本和执行记录均可回看';
  document.body.classList.add('paused');
}
function reset() {
  const speed = R.speed;
  R = initialState();
  R.speed = speed;
  $('timeline').innerHTML = empty;
  $('event-list').replaceChildren();
  $('event-count').textContent = '0';
  $('input').value = '';
  $('send').disabled = true;
  $('title').textContent = '新会话';
  $('header-status').textContent = '';
  $('system-status').textContent = '就绪';
  $('system-dot').classList.remove('active');
  [
    'pending',
    'queue-dock',
    'transport-note',
    'progress-rail',
    'file-toggle',
    'work-panel',
    'event-panel',
    'jump',
    'attachment-chips',
    'stop',
    'live-indicator'
  ].forEach((id) => ($(id).hidden = true));
  $('stop').disabled = false;
  $('elapsed').textContent = '';
  $('input-hint').textContent = '可自动观看，也可关闭自动选择，亲自操作关键环节。';
  $('scroll').scrollTop = 0;
  $('play').textContent = '播放完整场景';
  document.body.classList.remove('paused');
}
function play() {
  if (R.ended) reset();
  if (!R.started) {
    R.started = true;
    next('start');
  }
  R.playing = !R.playing;
  $('play').textContent = R.playing ? '暂停演示' : '继续演示';
  document.body.classList.toggle('paused', !R.playing);
}
function stop() {
  if (!R.active || R.stopping) return;
  R.stopping = true;
  R.queue = [];
  R.draft = null;
  R.playing = true;
  emit('control/stop-requested', { scope: '当前演示运行' }, '用户');
  $('stop').disabled = true;
  feedback('正在停止，等待回执');
  enqueue([{ at: 750, type: 'control/stopped', data: {}, actor: '回执' }]);
}
$('activity').addEventListener('click', () => {
  const c = [...R.calls.values()].find((c) => c.status === 'running');
  if (c) {
    R.following = false;
    c.node.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
  }
});
$('play').addEventListener('click', play);
$('restart').addEventListener('click', () => {
  reset();
  play();
});
$('stop').addEventListener('click', stop);
$('speed').addEventListener('change', (e) => (R.speed = Number(e.target.value)));
$('autoplay').addEventListener('change', () => {
  if ($('autoplay').checked && R.gate && !R.gate.settled) {
    R.gate.editing = false;
    enqueue([{ at: 14000, type: 'gate/auto', data: { id: R.gate.id }, actor: '自动演示' }]);
  }
});
$('composer').addEventListener('submit', (e) => e.preventDefault());
document.addEventListener('click', (e) => {
  const target = e.target.closest('button');
  if (!target) return;
  if (target.id === 'start-scene') play();
  if (target.dataset.gateAction) actGate(target.dataset.gateAction);
  if (target.dataset.source) openPanel('source', target.dataset.source);
  if (target.dataset.artifact) openPanel('artifact', target.dataset.artifact);
  if (target.dataset.dsl) openPanel('dsl', target.dataset.dsl);
  if (target.dataset.panel) openPanel(target.dataset.panel);
  if (target.dataset.artifactTab) {
    R.panelTab = target.dataset.artifactTab;
    renderPanel();
  }
  if (target.dataset.phase !== undefined) {
    const n = $('timeline').querySelector(`[data-phase="${target.dataset.phase}"]`);
    if (n) {
      R.following = false;
      n.scrollIntoView({ block: 'start', behavior: reduced ? 'instant' : 'smooth' });
    }
  }
  if (target.classList.contains('process-toggle')) {
    const open = target.getAttribute('aria-expanded') === 'true';
    target.setAttribute('aria-expanded', String(!open));
    target.nextElementSibling.hidden = open;
    R.following = false;
  }
});
document.addEventListener('input', (e) => {
  if (e.target.closest('.decision-card') && R.gate) {
    R.gate.editing = true;
    if (['stores-number', 'reserve-number'].includes(e.target.id)) updateSimulator();
  }
});
$('events-toggle').addEventListener('click', () => {
  const open = $('event-panel').hidden;
  $('event-panel').hidden = !open;
  $('work-panel').hidden = true;
  $('events-toggle').setAttribute('aria-expanded', String(open));
  changed();
});
$('events-close').addEventListener('click', () => {
  $('event-panel').hidden = true;
  $('events-toggle').setAttribute('aria-expanded', 'false');
});
$('file-toggle').addEventListener('click', () => {
  const latest = [...R.artifacts.values()].at(-1);
  if (latest) openPanel('artifact', latest.id);
});
$('work-close').addEventListener('click', () => {
  $('work-panel').hidden = true;
  changed();
});
$('work-select').addEventListener('change', (e) => openPanel('artifact', e.target.value));
$('work-download').addEventListener('click', () => {
  const a = R.artifacts.get(R.panel?.key);
  if (a) {
    const out = artifactExport(a, R.publishDecision);
    download(out.name, out.content, out.type);
  }
});
$('export-events').addEventListener('click', () =>
  download(
    'keeco-work-scenario.json',
    JSON.stringify({ sample: true, liveBackend: false, events: R.logs }, null, 2),
    'application/json'
  )
);
$('queue-cancel').addEventListener('click', () => {
  R.queued = false;
  $('queue-dock').hidden = true;
  emit('queue/cancelled', { id: 'followup-mail' }, '用户');
});
$('locate-question').addEventListener('click', () => {
  if (R.gate) {
    R.following = false;
    R.gate.node.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
  }
});
$('jump').addEventListener('click', () => {
  R.following = true;
  changed();
});
const scroller = $('scroll');
scroller.addEventListener(
  'wheel',
  (e) => {
    R.userScrollUntil = performance.now() + 1000;
    if (e.deltaY < 0) R.following = false;
  },
  { passive: true }
);
scroller.addEventListener('pointerdown', () => (R.userScrollUntil = performance.now() + 1000));
scroller.addEventListener(
  'touchstart',
  () => {
    R.following = false;
    R.userScrollUntil = performance.now() + 2000;
  },
  { passive: true }
);
scroller.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) R.following = false;
  R.userScrollUntil = performance.now() + 1000;
});
scroller.addEventListener('scroll', () => {
  const near = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 48;
  if (performance.now() < R.userScrollUntil) R.following = near;
  $('jump').hidden = R.following || near;
});
new ResizeObserver(changed).observe(scroller);
function frame(now) {
  const wall = Math.min(80, now - (R.frame || now));
  R.frame = now;
  const dt = wall * R.speed;
  if (R.playing) {
    R.clock += dt;
    let count = 0;
    while (R.queue.length && R.queue[0].at <= R.clock && count++ < 100) {
      consume(R.queue.shift());
      if (!R.playing) break;
    }
    if (R.draft) {
      R.draft.shown += (dt / 950) * R.draft.text.length;
      $('input').value = R.draft.text.slice(0, Math.floor(R.draft.shown));
    }
    for (const b of R.blocks.values()) {
      if (b.shown !== b.text) {
        const left = b.text.length - b.shown.length;
        b.carry += (dt / 1000) * (left > 60 ? 180 : 65);
        const n = reduced ? left : Math.min(left, Math.floor(b.carry));
        if (n > 0) {
          b.shown = b.text.slice(0, b.shown.length + n);
          b.node.textContent = b.shown;
          b.carry -= n;
          changed();
        }
      } else b.carry = 0;
      b.node.classList.toggle('typing', !b.ended || b.shown !== b.text);
    }
    const running = [...R.calls.values()].filter((c) => c.status === 'running').length;
    const waiting = R.gate && !R.gate.settled;
    if (R.active && !R.stopping) {
      $('system-status').textContent = waiting
        ? running
          ? '处理中 · 待回应'
          : '等你回应'
        : '处理中';
      $('live-indicator').hidden = !running;
      feedback(
        waiting
          ? running
            ? running + ' 项仍在处理 · ' + R.gate.title
            : R.gate.title
          : running
            ? [...R.calls.values()]
                .filter((c) => c.status === 'running')
                .map((c) => c.title)
                .slice(0, 2)
                .join(' · ')
            : '正在整理'
      );
    }
    $('elapsed').textContent = Math.floor(R.clock / 1000) + 's';
  }
  if (R.dirty) {
    if (R.following) {
      scroller.scrollTop = scroller.scrollHeight;
      $('jump').hidden = true;
    } else
      $('jump').hidden = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 48;
    R.dirty = false;
  }
  requestAnimationFrame(frame);
}
icons();
requestAnimationFrame(frame);
