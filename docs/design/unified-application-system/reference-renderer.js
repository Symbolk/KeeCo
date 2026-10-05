// Source-backed review renderer. This is a prototype adapter, not a replacement business page.
function appGlyph(app) {
  return `<span class="desktop-application-artwork desktop-application-symbol" data-icon-tone="${app.tone}">${app.iconSvg}</span>`;
}
function referencePanel(w) {
  const app = apps.get(w.app),
    p = page(w);
  openPanel('现状依据与本页改造边界');
  $('panelbody').innerHTML =
    `<div class="reference-panel"><span class="pill">${esc(p.review)}</span><h3>${esc(app.name)} / ${esc(p.label)}</h3><p>现有路由：<code>${esc(p.path)}</code></p><p>复用组件：<code>${esc(p.source)}</code></p><p>源码快照：<code>${p.hash}</code></p><h3>保留</h3><p>现有业务字段、分区、请求链、权限、操作入口与异常状态。后台页面当前未做登录态视觉验收。</p><h3>此次只调整</h3><p>宿主统一控制最小化 / 最大化 / 尺寸 / 实例；导航按窗口容器收敛；卡片从同一实例恢复。正文以现有组件适配，不按通用模板重写。</p><h3>现有代码中的界面文案</h3><div class="field-chips">${p.labels.map((t) => `<span>${esc(t)}</span>`).join('') || '<span>文案由子组件 / i18n 定义，需追踪具体组件</span>'}</div><p><a href="${esc(p.path)}" target="_blank" rel="noopener">打开现有页面 ↗</a>（使用真实系统权限）</p>${app.id === 'settings' ? '<h3>现有设置首页 · 未登录会话</h3><img class="baseline" src="baseline-settings.png" alt="当前系统设置首页截图">' : ''}<h3>当前桌面视觉基线 · 未登录会话</h3><img class="baseline" src="baseline-desktop.png" alt="当前系统桌面截图"></div>`;
  $('dismiss').focus();
}
function sectionButton(label, index) {
  return `<button data-setting="${index}">${label}<span>›</span></button>`;
}
function settingsBody(w) {
  const part = new URL(page(w).path, 'http://localhost').searchParams.get('section');
  if (part === 'overview')
    return `<div class="current-account"><span class="glyph">${apps.get('personal.center').iconSvg}</span><div><small>当前账号</small><h3>尚未登录</h3><small>登录后可同步账号与协作设置</small></div><button data-setting="4">账号与安全 ›</button></div><div class="settings-caption"><h3>常用设置</h3><small>选择一个类别继续</small></div><div class="settings-tiles">${sectionButton('外观<br><small>Web · 简体中文</small>', 1)}${sectionButton('协作<br><small>默认模型：自动选择</small>', 2)}${sectionButton('渠道绑定<br><small>连接消息与工作空间</small>', 3)}${sectionButton('账号与安全<br><small>身份、密码与登录</small>', 4)}${sectionButton('关于 KeeCo', 5)}</div>`;
  if (part === 'appearance')
    return `<section class="existing-panel"><h3>应用风格</h3><p class="lead">桌面与业务页面共用这一风格，切换后立即生效。</p><small>电脑端</small><div class="style-choices">${['Web', '跟随系统', 'Windows', 'macOS'].map((s) => `<button data-preview-style="${s.toLowerCase()}">${s}</button>`).join('')}</div><small>移动端</small><div class="style-choices">${['跟随系统', 'Android', 'iOS'].map((s) => `<button data-preview-style="${s.toLowerCase()}">${s}</button>`).join('')}</div></section>${[
      ['界面语言', ['简体中文', '繁體中文', 'English', '日本語', '한국어']],
      ['主题模式', ['跟随系统', '明亮', '暗色']],
      ['色彩主题', ['KeeCo 默认', '深海', '酷日暖阳', '森林', '落日霞光', '青花瓷']],
      ['字体', ['黑体', '微软雅黑', '宋体']],
      ['字体大小', ['小', '标准', '大', '超大']]
    ]
      .map(
        ([title, values]) =>
          `<section class="existing-panel"><h3>${title}</h3><div class="field-chips">${values.map((v) => `<span>${v}</span>`).join('')}</div></section>`
      )
      .join('')}`;
  return existingStructure(page(w));
}
function existingStructure(p) {
  return `<section class="existing-panel"><h3>继续使用现有业务页面</h3><p class="lead">此处是组件结构索引，不是已经完成的页面重绘。当前没有登录态截图，暂不虚构表单、业务数据或操作成功状态。</p><div class="field-chips">${
    p.labels
      .slice(0, 12)
      .map((t) => `<span>${esc(t)}</span>`)
      .join('') || '<span>字段与分区由现有子组件提供</span>'
  }</div><div class="reuse-note">实施：${esc(p.source.split('/').at(-1))} → 宿主窗口 / 容器适配 → 原页面回归</div></section>`;
}
function renderContent(w) {
  const app = apps.get(w.app),
    p = page(w),
    el = $(w.id),
    side = el.querySelector('.side');
  side.hidden = app.pages.length === 1;
  side.innerHTML =
    `<label>${app.id === 'files' ? '工作空间' : app.id === 'settings' ? '<strong>设置</strong><small>按你的习惯配置 KeeCo</small>' : esc(app.name)}</label>` +
    app.pages
      .map(
        (p, i) =>
          `<button data-page="${i}" class="${w.page === i ? 'selected' : ''}">${app.sectionIcons?.[i] || ''}${esc(p.label)}${p.pending ? '<small>待接通</small>' : ''}</button>`
      )
      .join('');
  if (app.id === 'settings') {
    const search = document.createElement('input');
    search.className = 'settings-search';
    search.placeholder = '搜索设置';
    search.setAttribute('aria-label', '搜索设置');
    search.oninput = () =>
      side
        .querySelectorAll('[data-page]')
        .forEach((b) => (b.hidden = !b.textContent.includes(search.value)));
    side.querySelector('label').after(search);
  }
  side.querySelectorAll('button').forEach(
    (b) =>
      (b.onclick = () => {
        w.page = +b.dataset.page;
        w.filter = '';
        renderContent(w);
        sync();
      })
  );
  const picker =
    app.pages.length > 1
      ? `<select class="pager" aria-label="当前应用页面">${app.pages.map((p, i) => `<option value="${i}" ${i === w.page ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>`
      : '';
  let header = `<div class="pagetop"><h2>${esc(p.label)}</h2><span class="demo">${p.pending ? '待接通' : p.visual ? '现状校准稿' : '源码结构参照'}</span></div>`,
    body = '';
  if (p.pending)
    body = `<div class="empty"><span class="glyph" style="margin:auto">i</span><h3>${esc(p.label)} · 尚未接通</h3><p>沿用 EnterpriseCapabilityPendingPage。<br>不把尚未接入的能力画成已完成的业务界面。</p></div>`;
  else if (app.id === 'files') {
    header = '';
    body = `<div class="file-command"><strong>⌂　${w.page === 0 ? '我的文件' : p.label}</strong><div><button data-file-layout="grid" aria-label="平铺视图">▦</button><button data-file-layout="list" aria-label="列表视图">☷</button></div></div><div class="toolbar"><input class="filter" aria-label="筛选示例条目" placeholder="搜索文件名称（仅交互样本）"><span class="demo">样本数据</span></div><div class="file-content"><div class="file-items ${w.fileLayout || 'grid'} filterrows">${['项目资料', '产品设计说明.md', '团队工作记录.docx', '本周交付成果'].map((n, i) => `<button class="file-entry filterrow" data-file="${i}"><span class="file-art">${icon(i === 0 || i === 3 ? 'folder' : 'restore')}</span><strong>${n}</strong><small>${i === 0 || i === 3 ? '文件夹' : '文档'} · 示例</small></button>`).join('')}</div><aside class="file-inspector"><h3>详情</h3><p>${esc(w.selection || '选择文件查看详细信息')}</p><small>保留现有目录、视图切换与详情面板。此处文件为交互样本。</small></aside></div>`;
  } else if (app.id === 'settings') {
    const descriptions = [
      '查看当前配置，快速进入常用设置。',
      '调整桌面风格、语言、主题和文字显示。',
      '为新协作设定模型、执行权限和语音输入。'
    ];
    header += `<p class="lead">${descriptions[w.page] || '沿用现有设置分区与业务内容。'}</p>`;
    body = settingsBody(w);
  } else if (p.path === '/tenant/endpoints')
    body = `<div class="toolbar"><button class="primary" disabled>新增供应商</button><span class="demo">布局参照 · 无真实数据</span></div><section class="existing-panel provider-sample"><h3>供应商名称 <span class="pill">字段位置示意</span></h3><div class="provider-fields">${['标识', '凭据', '关联模型', '连接地址'].map((t) => `<div><small>${t}</small><p>—</p></div>`).join('')}</div><div class="field-chips"><span>配置</span><span>协议检测</span><span>模型列表检测</span></div><p class="lead">保留供应商卡片、配置抽屉和检测流程；不改造成通用条目表格。</p></section>`;
  else if (p.path === '/tenant/users')
    body = `<div class="existing-panel"><div class="toolbar"><input class="filter" aria-label="筛选示例条目" placeholder="搜索账号或姓名"><span class="pill">全部状态</span><button disabled>查询</button><button disabled>重置</button></div></div><section class="existing-panel"><div class="settings-caption"><h3>用户管理</h3><button class="primary" disabled>创建用户</button></div><div class="table-wrap"><table><thead><tr>${['账号', '用户', '团队', '角色', '状态', '登录安全', '最近登录', '操作'].map((t) => `<th>${t}</th>`).join('')}</tr></thead><tbody><tr><td colspan="8">仅展示现有列结构 · 未连接用户查询</td></tr></tbody></table></div></section>`;
  else if (p.path === '/tenant/usage')
    body = `<section class="existing-panel"><div class="settings-caption"><h3>本租户 <small>租户维度</small></h3><span class="pill">本周</span></div><div class="grid">${['Token 用量', '费用', '请求数'].map((t) => `<div class="tile"><span>${t}</span><b>—</b><small>未连接真实统计</small></div>`).join('')}</div><div class="chart-empty">沿用 UsageInsightBoard 趋势区<br><small>保留指标 / 期间 / 日期切换及导出契约</small></div>${['智能体分布', '模型用量', 'API Key 用量'].map((t) => `<div class="settingsrow"><strong>${t}</strong><small>待真实数据</small></div>`).join('')}</section>`;
  else if (app.id === 'collaboration')
    body = `<div class="empty"><h3>与 KeeCo 协作</h3><p>保留现有消息、任务和产物组件；此处只验证窗口与输入草稿关系。</p></div><div class="composer"><input class="draft" aria-label="示例任务草稿" placeholder="有什么想法？尽管问我…"><div class="settings-caption"><span>＋　♧</span><span>自动选择　↑</span></div></div>`;
  else body = existingStructure(p);
  const target = el.querySelector('.page');
  target.dataset.application = app.id;
  target.innerHTML =
    picker +
    header +
    body +
    `<footer class="reference-strip"><span>${esc(p.review)}</span><button class="reference-button">设计依据</button><a href="${esc(p.path)}" target="_blank" rel="noopener">现有页面 ↗</a></footer>`;
  target.querySelector('.reference-button').onclick = () => referencePanel(w);
  const pager = target.querySelector('.pager');
  if (pager)
    pager.onchange = () => {
      w.page = +pager.value;
      w.filter = '';
      renderContent(w);
      sync();
    };
  const filter = target.querySelector('.filter');
  if (filter) {
    filter.value = w.filter;
    filter.oninput = () => {
      w.filter = filter.value;
      target
        .querySelectorAll('.filterrow')
        .forEach(
          (row) => (row.hidden = !row.textContent.toLowerCase().includes(w.filter.toLowerCase()))
        );
    };
    filter.oninput();
  }
  const draft = target.querySelector('.draft');
  if (draft) {
    draft.value = w.draft;
    draft.oninput = () => {
      w.draft = draft.value;
      w.dirty = !!w.draft;
      sync();
    };
  }
  target.querySelectorAll('[data-setting]').forEach(
    (b) =>
      (b.onclick = () => {
        w.page = +b.dataset.setting;
        renderContent(w);
        sync();
      })
  );
  target.querySelectorAll('[data-preview-style]').forEach(
    (b) =>
      (b.onclick = () => {
        const val = b.dataset.previewStyle;
        if (['web', 'windows', 'macos', 'android', 'ios'].includes(val)) {
          $('style').value = val;
          $('style').dispatchEvent(new Event('change'));
        } else notify('跟随系统策略沿用真实设置；原型不修改账户偏好');
      })
  );
  target.querySelectorAll('[data-file-layout]').forEach(
    (b) =>
      (b.onclick = () => {
        w.fileLayout = b.dataset.fileLayout;
        renderContent(w);
      })
  );
  target.querySelectorAll('[data-file]').forEach(
    (b) =>
      (b.onclick = () => {
        w.selection = b.querySelector('strong').textContent;
        renderContent(w);
      })
  );
}
