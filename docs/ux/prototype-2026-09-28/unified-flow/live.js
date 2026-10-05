/* UX renderer: keyed records + incremental projection + frame-paced visible tail.
 * Reference behavior and evidence are recorded in EVENT-UX-REFERENCES.md.
 * No backend connection, credentials, generated business UUIDs or real effects.
 */
const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
function icons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.classList.add('icon');
    el.style.setProperty('--icon', `url("assets/icons/${el.dataset.icon}.svg")`);
    el.setAttribute('aria-hidden', 'true');
  });
}
icons();
const emptyHTML = $('timeline').innerHTML;
const artifactHTML = $('file-panel').querySelector('.paper').innerHTML;
const state = {
  clock: 0,
  playing: false,
  started: false,
  ended: false,
  stopping: false,
  speed: 1,
  queue: [],
  logs: [],
  users: new Map(),
  blocks: new Map(),
  calls: new Map(),
  questions: new Map(),
  file: null,
  artifacts: new Map(),
  reviewOutcome: null,
  reviewClosing: false,
  reviewRevisionReady: false,
  following: true,
  userScrollUntil: 0,
  lastTouchY: 0,
  frame: 0,
  group: null,
  eventOrdinal: 0,
  activeTurn: false,
  dirty: false,
  previewPinned: false,
  referenceKey: null,
  referenceScroll: new Map()
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
function setActivity(text) {
  $('activity').textContent = text;
}
function append(node) {
  $('empty')?.remove();
  if (node.matches('.activity-entry,.reasoning-entry')) {
    let group = $('timeline').lastElementChild;
    if (!group?.classList.contains('process-group')) {
      group = element('section', 'process-group');
      group.innerHTML =
        '<button class="process-toggle" aria-expanded="true"><span class="process-chevron" aria-hidden="true"></span><span>处理过程</span><span class="process-count"></span><span class="process-state"></span></button><div class="process-body"></div>';
      $('timeline').append(group);
    }
    group.querySelector('.process-body').append(node);
    refreshProcess(group);
  } else $('timeline').append(node);
  state.dirty = true;
  return node;
}
function refreshProcess(group) {
  if (!group) return;
  const nodes = [...group.querySelector('.process-body').children];
  const failed = nodes.filter((n) => n.classList.contains('failed')).length;
  const active = nodes.filter((n) => n.classList.contains('running')).length;
  const waiting = nodes.some((n) => n.dataset.status === 'waiting');
  group.querySelector('.process-count').textContent = nodes.length + ' 项';
  group.querySelector('.process-state').textContent = [
    active ? active + ' 项执行中' : waiting ? '等待授权' : '',
    failed ? failed + ' 次失败' : ''
  ]
    .filter(Boolean)
    .join(' · ');
  group.classList.toggle('has-failure', failed > 0);
  group.classList.toggle('is-running', active > 0);
}
function element(tag, cls, html) {
  const el = document.createElement(tag);
  el.className = cls;
  if (html !== undefined) el.innerHTML = html;
  return el;
}
function markChanged() {
  state.dirty = true;
}
function enqueue(events) {
  for (const e of events)
    state.queue.push({ ...e, at: e.at + state.clock, ordinal: ++state.eventOrdinal });
  state.queue.sort((a, b) => a.at - b.at || a.ordinal - b.ordinal);
}
function logEvent(e) {
  const record = {
    seq: state.logs.length + 1,
    time: Math.round(state.clock),
    origin: e.origin || '系统',
    type: e.type,
    data: e.data
  };
  state.logs.push(record);
  $('event-count').textContent = state.logs.length;
  const target = e.data.key || e.data.inputId || e.data.callId || e.data.requestId || '';
  const compact = ['text-delta', 'reasoning-delta', 'person/typing'].includes(e.type);
  const key = e.type + ':' + target;
  let group = state.group;
  if (!compact || !group || group.key !== key) {
    const el = element('details', 'event-item');
    el.dataset.origin = record.origin;
    el.innerHTML = '<summary><time></time><code></code><small></small></summary><pre></pre>';
    $('event-list').append(el);
    group = { key, el, records: [] };
    state.group = group;
  }
  group.records.push(record);
  const first = group.records[0];
  group.el.querySelector('time').textContent = (first.time / 1000).toFixed(1) + 's';
  group.el.querySelector('code').textContent =
    e.type + (group.records.length > 1 ? ' ×' + group.records.length : '');
  group.el.querySelector('small').textContent = record.origin;
  group.el.querySelector('pre').textContent = JSON.stringify(
    group.records.length === 1 ? record : group.records,
    null,
    2
  );
  const list = $('event-list');
  if (list.scrollHeight - list.scrollTop - list.clientHeight < 180 || list.childElementCount < 4)
    list.scrollTop = list.scrollHeight;
}
function userEntry(d) {
  if (state.users.has(d.inputId)) return state.users.get(d.inputId);
  const el = element('article', 'entry user-entry');
  el.dataset.record = d.inputId;
  el.innerHTML = `<div class="user-bubble">${d.files?.length ? `<div class="user-files">${d.files.map((f) => `<button data-reference="${esc(f)}" aria-label="预览 ${esc(f)}"><i data-icon="file-text"></i>${esc(f)}</button>`).join('')}</div>` : ''}<span>${esc(d.text)}</span></div><div class="delivery">发送中</div>`;
  const record = { el, meta: el.querySelector('.delivery'), mode: d.mode };
  state.users.set(d.inputId, record);
  icons(el);
  append(el);
  return record;
}
function startBlock(d) {
  if (state.blocks.has(d.key)) return;
  const reasoning = d.blockType === 'reasoning';
  const el = element(
    reasoning ? 'details' : 'div',
    reasoning ? 'entry reasoning-entry' : 'entry text-entry'
  );
  el.dataset.record = d.key;
  let textNode;
  if (reasoning) {
    el.open = true;
    el.innerHTML = '<summary>思考摘要</summary><div class="reasoning-body"><span></span></div>';
    textNode = el.querySelector('.reasoning-body span');
  } else {
    textNode = document.createElement('span');
    el.append(textNode);
  }
  textNode.classList.add('typing');
  append(el);
  state.blocks.set(d.key, {
    el,
    textNode,
    text: '',
    shown: '',
    carry: 0,
    ended: false,
    kind: d.blockType
  });
  setActivity(reasoning ? '正在分析资料' : '正在回复');
}
function toolEntry(d) {
  if (state.calls.has(d.callId)) return;
  const el = element('details', 'entry activity-entry');
  el.dataset.record = d.callId;
  el.innerHTML = `<summary><span class="action-mark">›</span><span class="action-name">${esc(d.label)}</span><span class="source-chip">${esc(d.source.split(' · ')[0])}</span><span class="action-status">准备中</span></summary><div class="activity-detail"><div class="source-label">${esc(d.source)} · ${esc(d.name)}${d.retryOf ? ' · 第 2 次尝试，原失败保留' : ''}</div><div class="detail-caption">调用参数</div><pre class="tool-args"></pre><div class="detail-caption result-caption" hidden>返回结果</div><pre class="tool-output"></pre></div>`;
  el.querySelector('.tool-args').textContent = d.arguments;
  state.calls.set(d.callId, {
    el,
    label: d.label,
    status: 'preparing',
    startedAt: null,
    result: null
  });
  append(el);
}
function setTool(id, status, output) {
  const c = state.calls.get(id);
  if (!c) return;
  if (['completed', 'failed', 'cancelled'].includes(c.status)) return;
  c.status = status;
  c.el.dataset.status = status;
  c.el.classList.toggle('running', status === 'running');
  c.el.classList.toggle('failed', status === 'failed');
  const mark = c.el.querySelector('.action-mark');
  mark.classList.toggle('running', status === 'running');
  mark.textContent =
    status === 'running'
      ? ''
      : status === 'failed'
        ? '!'
        : status === 'completed'
          ? '✓'
          : status === 'cancelled'
            ? '−'
            : '›';
  const elapsed = c.startedAt === null ? '' : ((state.clock - c.startedAt) / 1000).toFixed(1) + 's';
  c.el.querySelector('.action-status').textContent = {
    running: '执行中',
    waiting: '等待授权',
    completed: elapsed,
    failed: '失败 · ' + elapsed,
    cancelled: '未执行',
    preparing: '准备中'
  }[status];
  if (output !== undefined) {
    c.result = output;
    c.el.querySelector('.tool-output').textContent = output;
    c.el.querySelector('.result-caption').hidden = false;
  }
  if (status === 'running') {
    c.startedAt = state.clock;
    setActivity(c.label);
  }
  refreshProcess(c.el.closest('.process-group'));
  markChanged();
}
function questionEntry(d, approval) {
  const el = element('section', 'entry question-entry');
  el.dataset.record = d.requestId;
  el.innerHTML = `<p class="question-text">${esc(d.text)}</p><p class="question-note">${esc(d.note)}</p><div class="question-options">${d.options.map((o) => `<button data-answer="${esc(o.value)}" data-request="${esc(d.requestId)}">${esc(o.label)}</button>`).join('')}</div><div class="question-resolution"></div>`;
  state.questions.set(d.requestId, { el, ...d, approval, answer: null, settled: false });
  append(el);
  $('pending').hidden = false;
  $('pending-text').textContent = approval ? '有一项操作需要授权' : '有一个问题等你确认';
  setActivity(approval ? '等待本次授权' : '等待你的回答');
  $('announce').textContent = d.text;
  if (approval) setTool(d.callId, 'waiting');
}
function answer(id, value, origin = '人物') {
  const q = state.questions.get(id);
  if (!q || q.answer !== null || state.stopping || state.ended) return;
  const choice = q.options.find((o) => o.value === value);
  if (!choice) return;
  q.answer = value;
  logEvent({ type: 'person/answer', origin, data: { requestId: id, value } });
  q.el.querySelectorAll('button').forEach((b) => (b.disabled = true));
  q.el.querySelector('.question-resolution').textContent = '正在提交…';
  userEntry({ inputId: 'answer-' + id, text: choice.label, files: [], mode: 'answer' });
  const next =
    id === 'date-question'
      ? afterDateAnswer(value)
      : id === 'budget-source'
        ? afterBudgetAnswer(value, state.file.date)
        : afterShareAnswer(value, state.file.date);
  enqueue(next);
  setActivity('正在提交回应');
}
function settleAnswer(d) {
  const q = state.questions.get(d.requestId);
  if (!q || q.settled) return;
  q.settled = true;
  q.el.classList.add('resolved');
  q.el.querySelector('.question-options').hidden = true;
  q.el.querySelector('.question-resolution').textContent =
    '✓ ' + q.options.find((o) => o.value === d.value)?.label;
  const user = state.users.get('answer-' + d.requestId);
  if (user) {
    user.meta.textContent = '';
    user.meta.classList.add('settled');
  }
  $('pending').hidden = ![...state.questions.values()].some((q) => !q.settled);
  setActivity('继续处理');
  markChanged();
}
function artifact(d) {
  if (state.artifacts.has(d.artifactId)) return;
  state.artifacts.set(d.artifactId, d);
  if (d.kind !== 'budget') state.file = d;
  const el = element(
    'div',
    'entry file-entry',
    `<button class="artifact-button" data-open-file="${esc(d.artifactId)}"><span data-icon="file-text"></span><span><strong>${esc(d.name)}</strong><small>v${d.version} · ${esc(d.note || '已保存到个人空间')}</small></span><span class="open-arrow">↗</span></button>`
  );
  icons(el);
  append(el);
  $('file-toggle').hidden = false;
  $('file-toggle').textContent = '产物 ' + state.artifacts.size;
  updateArtifactOptions();
  maybeCloseReview();
}
function updateArtifactOptions() {
  const select = $('artifact-select');
  select.replaceChildren();
  for (const a of state.artifacts.values()) {
    const option = document.createElement('option');
    option.value = a.artifactId;
    option.textContent = a.name + ' · v' + a.version;
    select.append(option);
  }
  if (state.artifacts.has(state.referenceKey)) select.value = state.referenceKey;
}
function maybeCloseReview() {
  if (
    state.reviewOutcome &&
    state.reviewRevisionReady &&
    state.artifacts.has('minutes-v2') &&
    !state.reviewClosing
  ) {
    state.reviewClosing = true;
    enqueue(closeReview(state.reviewOutcome));
  }
}
function consume(e) {
  const d = e.data;
  if (e.type === 'person/answer') {
    answer(d.requestId, d.value);
    return;
  }
  logEvent(e);
  switch (e.type) {
    case 'person/typing':
      $('input').value = d.text;
      $('send').disabled = !state.queue.some(
        (e) => e.type === 'person/send' && e.data.inputId === d.inputId && e.data.text === d.text
      );
      $('attachment-chips').hidden = !d.files?.length;
      $('attachment-chips').innerHTML = (d.files || [])
        .map((f) => `<span>${esc(f)}</span>`)
        .join('');
      $('input-hint').textContent = '人正在输入（演示）';
      break;
    case 'person/send':
      userEntry(d);
      $('input').value = '';
      $('send').disabled = true;
      $('attachment-chips').hidden = true;
      $('input-hint').textContent = '人物输入与系统事件正在连续播放';
      if (d.inputId === 'input-initial') $('title').textContent = '项目评审会议纪要';
      break;
    case 'ui/input-admitted': {
      const u = state.users.get(d.inputId);
      if (u) u.meta.textContent = '已接收';
      break;
    }
    case 'user/message': {
      const u = state.users.get(d.inputId);
      if (u) {
        u.meta.textContent = u.mode === 'steer' ? '补充已接收 · 等待应用' : '';
        u.meta.classList.add('settled');
      }
      break;
    }
    case 'ui/input-applied': {
      const u = state.users.get(d.inputId);
      if (u) u.meta.textContent = '已应用于后续处理';
      break;
    }
    case 'turn/start':
      if (d.turn === 3) $('title').textContent = '项目评审与预算核对';
      state.activeTurn = true;
      $('stop').hidden = false;
      $('system-dot').classList.add('active');
      $('system-status').textContent = '处理中';
      $('header-status').textContent = '';
      $('live-indicator').hidden = false;
      setActivity('正在处理');
      break;
    case 'block-start':
      startBlock(d);
      break;
    case 'text-delta':
    case 'reasoning-delta': {
      const b = state.blocks.get(d.key);
      if (b && !b.ended) b.text += d.text;
      break;
    }
    case 'block-end': {
      const b = state.blocks.get(d.key);
      if (b) {
        b.text = d.block.text;
        b.ended = true;
      }
      break;
    }
    case 'tool/call':
      toolEntry(d);
      break;
    case 'ui/tool-dispatched':
      setTool(d.callId, 'running');
      break;
    case 'ui/tool-progress': {
      const c = state.calls.get(d.callId);
      if (c && c.status === 'running') {
        c.el.querySelector('.tool-output').textContent = d.output;
        c.el.querySelector('.result-caption').hidden = false;
        markChanged();
      }
      break;
    }
    case 'tool/result':
      setTool(d.callId, d.error ? 'failed' : 'completed', d.output);
      break;
    case 'ui/tool-cancelled':
      setTool(d.callId, 'cancelled', d.reason);
      break;
    case 'ui/skill-applied': {
      const el = element(
        'details',
        'entry activity-entry',
        `<summary><span class="action-mark">✓</span><span class="action-name">${esc(d.label)}</span><span class="source-chip">技能</span><span class="action-status">${esc(d.name)}</span></summary><div class="activity-detail"><p>${esc(d.output)}</p><button class="reference-link" data-reference="meeting-notes">查看技能说明 ↗</button><p class="source-label">关联调用：${esc(d.callId)}</p></div>`
      );
      append(el);
      break;
    }
    case 'ui/question-open':
      questionEntry(d, false);
      break;
    case 'ui/approval-open':
      questionEntry(d, true);
      break;
    case 'ui/answer-admitted': {
      const u = state.users.get('answer-' + d.requestId);
      if (u) u.meta.textContent = '已接收';
      break;
    }
    case 'ui/question-resolved':
      settleAnswer(d);
      break;
    case 'ui/artifact-ready':
      artifact(d);
      break;
    case 'person/preview':
      if ($('event-panel').hidden && !state.previewPinned) openFile(false);
      break;
    case 'person/close-preview':
      if (!state.previewPinned) $('file-panel').hidden = true;
      markChanged();
      break;
    case 'turn/end':
      state.activeTurn = false;
      $('stop').hidden = true;
      $('live-indicator').hidden = true;
      $('header-status').textContent = '';
      $('system-status').textContent = '就绪';
      $('system-dot').classList.remove('active');
      setActivity('');
      append(
        element(
          'div',
          'entry end-marker',
          `<span data-icon="check"></span>${d.outcome === 'partial' ? '本轮结束 · 2 项待核实' : d.outcome === 'deferred' ? '本轮结束 · 预算核对已暂缓' : '本轮已完成'}`
        )
      );
      icons($('timeline'));
      break;
    case 'control/stop-requested':
      state.stopping = true;
      setActivity('正在停止，等待停止回执');
      $('stop').disabled = true;
      $('pending').hidden = true;
      $('input').value = '';
      $('send').disabled = true;
      break;
    case 'control/stopped':
      for (const [id, c] of state.calls)
        if (!['completed', 'failed', 'cancelled'].includes(c.status))
          setTool(id, 'cancelled', '已收到取消回执（演示）。');
      for (const b of state.blocks.values()) {
        const partial = !b.ended || b.shown !== b.text;
        b.text = b.shown;
        b.ended = true;
        b.textNode.classList.remove('typing');
        if (partial && b.kind === 'text' && b.shown) {
          b.el.classList.add('interrupted');
        }
      }
      for (const q of state.questions.values())
        if (!q.settled) {
          q.el.querySelectorAll('button').forEach((b) => (b.disabled = true));
          q.el.querySelector('.question-resolution').textContent = '本轮已停止';
        }
      append(element('div', 'entry inline-system', '已停止。已输出的内容与完成的结果保留。'));
      $('stop').hidden = true;
      $('live-indicator').hidden = true;
      $('system-status').textContent = '已停止';
      setActivity('已停止');
      state.activeTurn = false;
      finish();
      break;
    case 'ui/work-deferred':
      append(element('div', 'entry inline-system', esc(d.text)));
      break;
    case 'sample/revision-ready':
      state.reviewRevisionReady = true;
      maybeCloseReview();
      break;
    case 'sample/review-ready':
      state.reviewOutcome = d.outcome;
      maybeCloseReview();
      break;
    case 'sample/end':
      finish();
      break;
  }
}
function finish() {
  state.playing = false;
  state.ended = true;
  $('play').textContent = '重新播放';
  $('input-hint').textContent = '演示结束 · 可以查看调用详情和本次事件';
  $('live-indicator').hidden = true;
  document.body.classList.add('paused');
}
function reset() {
  state.clock = 0;
  state.playing = false;
  state.started = false;
  state.ended = false;
  state.stopping = false;
  state.queue = [];
  state.logs = [];
  state.users.clear();
  state.blocks.clear();
  state.calls.clear();
  state.questions.clear();
  state.file = null;
  state.artifacts.clear();
  state.reviewOutcome = null;
  state.reviewClosing = false;
  state.reviewRevisionReady = false;
  updateArtifactOptions();
  state.following = true;
  state.userScrollUntil = 0;
  state.group = null;
  state.eventOrdinal = 0;
  state.activeTurn = false;
  state.dirty = false;
  state.previewPinned = false;
  state.referenceKey = null;
  state.referenceScroll.clear();
  $('timeline').innerHTML = emptyHTML;
  $('event-list').replaceChildren();
  $('event-count').textContent = '0';
  $('announce').textContent = '';
  $('input').value = '';
  $('send').disabled = true;
  $('stop').disabled = false;
  $('stop').hidden = true;
  $('file-panel').hidden = true;
  $('file-toggle').hidden = true;
  $('pending').hidden = true;
  $('jump').hidden = true;
  $('live-indicator').hidden = true;
  $('attachment-chips').hidden = true;
  $('title').textContent = '新会话';
  $('header-status').textContent = '';
  $('system-status').textContent = '就绪';
  $('system-dot').classList.remove('active');
  $('input-hint').textContent = '演示时会自动输入；对话中的问题可直接选择。';
  $('elapsed').textContent = '';
  $('play').textContent = '播放完整对话';
  setActivity('');
  $('scroll').scrollTop = 0;
  document.body.classList.remove('paused');
}
function play() {
  if (state.ended) reset();
  if (!state.started) {
    state.started = true;
    enqueue(firstScene());
  }
  state.playing = !state.playing;
  $('play').textContent = state.playing ? '暂停演示' : '继续演示';
  document.body.classList.toggle('paused', !state.playing);
}
function stop() {
  if (!state.activeTurn || state.stopping) return;
  state.queue = [];
  state.playing = true;
  consume({ type: 'control/stop-requested', origin: '人物', data: { scope: 'current-turn' } });
  enqueue([{ at: 750, type: 'control/stopped', data: { reason: 'cancelled' }, origin: '回执' }]);
}
// This panel renders only named fixture documents, never arbitrary URLs or HTML.
function saveReferencePosition() {
  if (state.referenceKey) state.referenceScroll.set(state.referenceKey, $('file-panel').scrollTop);
}
function renderReference(key) {
  const panel = $('file-panel'),
    paper = panel.querySelector('.paper'),
    record = state.artifacts.get(key);
  $('artifact-select').hidden = !record;
  $('artifact-select').value = record ? key : '';
  panel.querySelector('header strong').textContent = record
    ? record.name
    : key === 'meeting-notes'
      ? '会议纪要技能'
      : key;
  panel.querySelector('.file-version').textContent = record
    ? `v${record.version} · 本次演示产物${record.note ? ' · ' + record.note : ''}`
    : key === 'meeting-notes'
      ? 'meeting-notes · 演示技能说明'
      : '本次输入 · 演示资料';
  $('download-file').hidden = !record;
  $('download-file').textContent = '下载演示文件';
  if (record) {
    if (record.kind === 'budget') {
      paper.innerHTML =
        '<small>计算已完成 · 依据待核实</small><h2>预算核对报告</h2><table><thead><tr><th>项目</th><th>预算</th><th>预计</th></tr></thead><tbody><tr><td>研发</td><td>80,000</td><td>90,000</td></tr><tr><td>测试</td><td>20,000</td><td>24,000</td></tr><tr><td>部署</td><td>20,000</td><td>20,000</td></tr></tbody></table><h3>差额 +14,000 元</h3><p>预计总额 134,000 元，较预算 120,000 元增加 11.7%。</p><h3>2 项待核实</h3><p>研发与测试的供应商报价未提供，暂不能确认报价真实性。</p><p>来源：费用预算.csv。原表未修改，本报告尚未共享。</p>';
    } else {
      paper.innerHTML = artifactHTML;
      paper.querySelector('p').textContent = `本次交付范围已确认。上线时间采用${record.date}。`;
      if (record.version === 2)
        paper.insertAdjacentHTML(
          'beforeend',
          '<h3>本版新增：下一步</h3><p>李明复核验收范围；陈璐确认发布窗口；王宁核实接口联调依赖与回滚可行性。报价依据补齐后再做费用决策。</p><p>v1 保留。v2 尚未共享。</p>'
        );
    }
  } else if (key === '费用预算.csv') {
    paper.innerHTML =
      '<small>补充资料 · CSV · 原表只读</small><h2>费用预算</h2><table><thead><tr><th>项目</th><th>预算</th><th>预计</th></tr></thead><tbody><tr><td>研发</td><td>80,000</td><td>90,000</td></tr><tr><td>测试</td><td>20,000</td><td>24,000</td></tr><tr><td>部署</td><td>20,000</td><td>20,000</td></tr></tbody></table><p>研发和测试引用的两份供应商报价未附在本次资料中。</p>';
  } else if (key === '会议记录.md') {
    paper.innerHTML =
      '<small>输入资料 · Markdown</small><h2>项目评审会议记录</h2><h3>会议结论</h3><p>本次交付范围已确认，会议记录中的上线时间为周五。</p><h3>行动项</h3><p>李明：验收清单与回归检查。</p><p>陈璐：发布说明与上线窗口。</p><p>王宁：接口依赖和回滚方案。</p><h3>风险</h3><p>接口联调进度尚待确认。</p>';
  } else if (key === '项目计划.xlsx') {
    paper.innerHTML =
      '<small>输入资料 · 工作表预览</small><h2>项目计划</h2><table><thead><tr><th>里程碑</th><th>时间</th></tr></thead><tbody><tr><td>内部验收</td><td>周五</td></tr><tr><td>正式上线</td><td>下周一</td></tr></tbody></table><p>时间与会议记录存在差异，需在会话中确认。</p>';
  } else {
    paper.innerHTML =
      '<small>工作区技能 · 已应用</small><h2>会议纪要</h2><h3>整理规则</h3><p>提取结论、负责人和截止时间。</p><p>来源存在冲突时先确认，保留各自出处。</p><p>按用户要求组织待办，不补写未知的负责人或日期。</p>';
  }
  state.referenceKey = key;
  panel.scrollTop = state.referenceScroll.get(key) || 0;
}
function openReference(key, pin = true) {
  if (
    !['会议记录.md', '项目计划.xlsx', '费用预算.csv', 'meeting-notes'].includes(key) &&
    !state.artifacts.has(key)
  )
    return;
  if (pin) state.previewPinned = true;
  saveReferencePosition();
  $('file-panel').hidden = false;
  $('event-panel').hidden = true;
  $('events-toggle').setAttribute('aria-expanded', 'false');
  renderReference(key);
  markChanged();
}
function openFile(pin = true) {
  if (state.file) openReference(state.file.artifactId, pin);
}
function toggleEvents(open) {
  saveReferencePosition();
  $('event-panel').hidden = !open;
  $('events-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('file-panel').hidden = true;
  markChanged();
}
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
$('play').addEventListener('click', play);
$('restart').addEventListener('click', () => {
  reset();
  play();
});
$('stop').addEventListener('click', stop);
$('speed').addEventListener('change', (e) => {
  state.speed = Number(e.target.value);
});
document.addEventListener('click', (e) => {
  if (e.target.closest('#start-scene')) play();
  const a = e.target.closest('[data-answer]');
  if (a) answer(a.dataset.request, a.dataset.answer, '人物（手动）');
  const file = e.target.closest('[data-open-file]');
  if (file) openReference(file.dataset.openFile);
  const ref = e.target.closest('[data-reference]');
  if (ref) openReference(ref.dataset.reference);
  const toggle = e.target.closest('.process-toggle');
  if (toggle) {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!open));
    toggle.nextElementSibling.hidden = open;
    state.following = false;
    markChanged();
  }
});
$('composer').addEventListener('submit', (e) => {
  e.preventDefault();
  if ($('send').disabled) return;
  const i = state.queue.findIndex(
    (e) => e.type === 'person/send' && e.data.text === $('input').value
  );
  if (i >= 0) {
    const [event] = state.queue.splice(i, 1);
    consume(event);
  }
});
$('events-toggle').addEventListener('click', () => toggleEvents($('event-panel').hidden));
$('events-close').addEventListener('click', () => toggleEvents(false));
$('file-toggle').addEventListener('click', () => openFile());
$('file-close').addEventListener('click', () => {
  saveReferencePosition();
  $('file-panel').hidden = true;
  markChanged();
});
$('export-events').addEventListener('click', () =>
  download(
    'keeco-ux-event-sample.json',
    JSON.stringify({ sample: true, liveBackend: false, events: state.logs }, null, 2),
    'application/json'
  )
);
$('artifact-select').addEventListener('change', (e) => openReference(e.target.value));
$('download-file').addEventListener('click', () => {
  const record = state.artifacts.get(state.referenceKey);
  if (record)
    download(
      record.name + '-v' + record.version + '-演示.txt',
      $('file-panel').querySelector('.paper').innerText + '\n\n固定演示资料，非实际会议记录。',
      'text/plain'
    );
});
$('locate-question').addEventListener('click', () => {
  const q = [...state.questions.values()].find((q) => !q.settled);
  if (q) {
    state.following = false;
    q.el.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'center' });
    $('jump').hidden = false;
  }
});
$('jump').addEventListener('click', () => {
  state.following = true;
  $('jump').hidden = true;
  markChanged();
});
const scroll = $('scroll');
scroll.addEventListener(
  'wheel',
  (e) => {
    state.userScrollUntil = performance.now() + 800;
    if (e.deltaY < 0) state.following = false;
  },
  { passive: true }
);
scroll.addEventListener(
  'touchstart',
  (e) => {
    state.lastTouchY = e.touches[0].clientY;
    state.userScrollUntil = performance.now() + 1400;
  },
  { passive: true }
);
scroll.addEventListener(
  'touchmove',
  (e) => {
    const y = e.touches[0].clientY;
    if (y > state.lastTouchY) state.following = false;
    state.lastTouchY = y;
    state.userScrollUntil = performance.now() + 1400;
  },
  { passive: true }
);
scroll.addEventListener('pointerdown', () => {
  state.userScrollUntil = performance.now() + 1000;
});
scroll.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'PageUp', 'Home', 'ArrowDown', 'PageDown', 'End'].includes(e.key)) {
    state.userScrollUntil = performance.now() + 800;
    if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) state.following = false;
  }
});
scroll.addEventListener('scroll', () => {
  const distance = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
  if (performance.now() < state.userScrollUntil) state.following = distance <= 48;
  $('jump').hidden = state.following || distance < 48;
});
new ResizeObserver(() => markChanged()).observe(scroll);
function frame(now) {
  const wall = Math.min(80, now - (state.frame || now));
  state.frame = now;
  const dt = wall * state.speed;
  if (state.playing) {
    state.clock += dt;
    let count = 0;
    while (state.queue.length && state.queue[0].at <= state.clock && count++ < 120) {
      consume(state.queue.shift());
      if (!state.playing) break;
    }
    for (const b of state.blocks.values()) {
      if (b.shown !== b.text) {
        const chars = Array.from(b.text),
          shown = Array.from(b.shown).length;
        const prefix = b.text.startsWith(b.shown);
        if (!prefix) {
          let same = 0;
          const old = Array.from(b.shown);
          while (same < old.length && same < chars.length && old[same] === chars[same]) same++;
          b.shown = chars.slice(0, same).join('');
        }
        const visible = prefix ? shown : Array.from(b.shown).length;
        const backlog = chars.length - visible;
        // Tail pacing catches up under bursts instead of delaying completion behind an artificial typing queue.
        b.carry += (dt / 1000) * (backlog > 80 ? 220 : backlog > 25 ? 100 : 48);
        const n = reduced ? backlog : Math.min(backlog, Math.floor(b.carry));
        if (n > 0) {
          b.shown = chars.slice(0, visible + n).join('');
          b.textNode.textContent = b.shown;
          b.carry -= n;
          markChanged();
        }
      } else b.carry = 0;
      b.textNode.classList.toggle('typing', !b.ended || b.shown !== b.text);
    }
    const waiting = [...state.questions.values()].filter(
      (q) => q.answer === null && !q.settled
    ).length;
    const active = [...state.calls.values()].filter((c) => c.status === 'running').length;
    if (state.activeTurn && !state.stopping) {
      $('system-status').textContent = waiting
        ? active
          ? '处理中 · 待回应'
          : '等你回应'
        : '处理中';
      $('live-indicator').hidden = waiting > 0 && active === 0;
    }
    $('elapsed').textContent = Math.floor(state.clock / 1000) + 's';
  }
  if (state.dirty) {
    if (state.following) {
      scroll.scrollTop = scroll.scrollHeight;
      $('jump').hidden = true;
    } else $('jump').hidden = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 48;
    state.dirty = false;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
