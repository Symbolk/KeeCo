// Interactive design examples only. No external calls or permission mutations.
const capState = {
  selected: new Set(),
  resources: new Set(),
  resourceDraft: null,
  sourceEnabled: false,
  query: '',
  domain: '全部领域',
  identity: '全部身份'
};
const capDomains = ATLAS_DATA.capabilityDomains,
  capPermissions = ATLAS_DATA.capabilityPermissions;
function capHeader(active = '能力', action = '') {
  return (
    `<div class="cap-header">${productHead('飞书', '日程、消息、通知、组织与身份接入', action, 'U03', 'link')}</div>` +
    tabs(
      [
        ['能力', 'E01'],
        ['权限', 'E02'],
        ['账号与安装', 'E09'],
        ['平台配置', 'E08'],
        ['信息', 'U06']
      ],
      active
    ) +
    `<div class="installation-context"><span class="small muted">当前安装</span>${btn('个人自建应用 · 本机', 'E09', '', 'chevron')}<span class="context-version">1.4.0 · 已安装</span></div>`
  );
}
function capRelationRows(items, store = false) {
  return `<div class="cap-relations"><div class="cap-relation-heading"><span>应用能力</span><span>用于</span><span>${store ? '提供方式' : '调用身份'}</span><span>${store ? '版本支持' : '当前状态'}</span></div>${items.map((d) => `<${store ? 'div' : 'button'} class="cap-relation" data-domain-key="${d.key}" ${store ? '' : 'data-go="' + d.go + '"'}><span class="domain-object">${appIcon(d.name, d.icon)}<span><strong>${d.name}</strong><span class="item-desc">${d.operations}</span></span></span><span class="domain-target"><span>${ico('arrow')} ${d.target}</span><small>${d.role}</small></span><span class="domain-identity">${store ? d.role : d.identity}</span><span class="domain-state">${badge(store ? '支持' : d.status, /待|管理员/.test(d.status) && !store ? 'warn' : 'neutral')}${store ? '' : ico('chevron')}</span></${store ? 'div' : 'button'}>`).join('')}</div>`;
}
function unavailableDomains(store = false) {
  return `<details class="other-domains"><summary>其他领域 · 当前版本未提供</summary><div class="unavailable-domains">${capDomains
    .filter((d) => !d.supported)
    .map(
      (d) =>
        `<${store ? 'div' : 'button'} ${store ? 'class="unavailable-static"' : 'data-go="E06"'}><span>${ico(d.icon)} ${d.name}</span><span>${ico('arrow')} ${d.target}</span></${store ? 'div' : 'button'}>`
    )
    .join('')}</div></details>`;
}
function multiDomainStore(s) {
  return (
    `<div class="cap-header">${productHead('飞书', '日程、消息、通知、组织与身份接入', btn('安装', 'S47', 'primary'), 'U01', 'link')}</div>` +
    productFacts([
      ['类别', '外部应用'],
      ['发布者', 'KeeCo'],
      ['版本', '1.4.0'],
      ['此设备', '按能力支持']
    ]) +
    section(
      '本版本能力',
      capRelationRows(
        capDomains.filter((d) => d.supported),
        true
      )
    ) +
    unavailableDomains(true) +
    section(
      '权限与数据',
      '<p>按具体能力选择调用身份与资源范围。安装不授予业务权限；外部内容保留原处，本地新建内容默认保存在本机。</p>'
    ) +
    `<details class="other-domains"><summary>日程与消息预览</summary>${appPreview().replace(/<button data-preview="documents"[\s\S]*?<\/button>/, '')}</details>`
  );
}
function capPermissionRows() {
  return capPermissions
    .map(
      (p) =>
        `<tr data-cap-row data-domain="${p.domain}" data-identity="${p.identity}"><td><input type="checkbox" aria-label="选择${p.name}" data-cap-select="${p.key}" ${capState.selected.has(p.key) ? 'checked' : ''} ${p.eligible ? '' : 'disabled'}></td><td><strong>${p.name}</strong><span class="item-desc">${p.domain}</span></td><td>${p.identity}</td><td>${badge(p.platform, /待/.test(p.platform) ? 'warn' : 'neutral')}<span class="item-desc">${p.grant}</span></td><td>${p.resource}</td><td>${btn('范围', '' + p.go)}</td></tr>`
    )
    .join('');
}
function capabilityView(s) {
  const v = s.variant;
  if (v === 'overview')
    return (
      capHeader('能力', btn('管理权限', 'E02', 'primary')) +
      capRelationRows(capDomains.filter((d) => d.supported)) +
      unavailableDomains()
    );
  if (v === 'permissions')
    return (
      capHeader('权限') +
      `<div class="toolbar cap-permission-tools"><label class="searchbox">${ico('search')}<input aria-label="搜索权限" placeholder="搜索操作或领域" data-cap-query value="${esc(capState.query)}"></label><select aria-label="能力领域" data-cap-domain>${['全部领域', ...new Set(capPermissions.map((p) => p.domain))].map((x) => `<option ${x === capState.domain ? 'selected' : ''}>${x}</option>`).join('')}</select><select aria-label="调用身份" data-cap-identity>${['全部身份', '用户身份', '应用身份'].map((x) => `<option ${x === capState.identity ? 'selected' : ''}>${x}</option>`).join('')}</select><span class="grow"></span><button class="action primary" data-go="E07" data-cap-request ${capState.selected.size ? '' : 'disabled'}>申请所选权限${capState.selected.size ? ' · ' + capState.selected.size : ''}</button></div><div class="table-wrap cap-permission-table"><table class="data-table"><thead><tr><th><span class="small muted">选择</span></th><th>操作 / 系统应用</th><th>调用身份</th><th>平台 / 使用前提</th><th>资源范围</th><th></th></tr></thead><tbody>${capPermissionRows()}</tbody></table></div><div class="cap-empty" data-cap-empty hidden>没有符合条件的权限<button class="action" data-cap-clear>清除条件</button></div>`
    );
  if (v === 'calendar')
    return (
      capHeader('能力') +
      capBreadcrumb('日历与日程', '日程', '来源') +
      `<div class="product-columns"><div class="product-main">${section(
        '本版本操作',
        table(
          ['操作', '身份', '权限状态'],
          [
            ['读取日历列表', '用户身份', badge('待用户授权', 'warn')],
            ['读取日程', '用户身份', badge('待用户授权', 'warn')]
          ]
        )
      )}${section(
        '资源范围',
        kv([
          ['外部安装', '个人自建应用'],
          ['外部账号', '尚未授权'],
          ['日历', '授权后由你选择'],
          ['时间范围', '由具体读取操作限定']
        ])
      )}<div class="form-actions"><button class="action primary" data-cap-calendar-request>申请读取权限</button></div></div><aside class="product-aside">${section('系统去向', '<p>作为“日程”的外部来源。修改其他来源的日程不经过此安装。</p>' + btn('查看日程来源', 'E10', '', 'arrow'))}${section('版本边界', '<p class="muted">当前版本提供读取，不包含创建、修改或删除飞书日程。</p>')}${section('外部权限', `<details class="scope-details"><summary>查看权限代码</summary><code>calendar:calendar:read</code><code>calendar:calendar.event:read</code></details>`)}</aside></div>`
    );
  if (v === 'messages')
    return (
      capHeader('能力') +
      capBreadcrumb('消息与卡片', '会话与消息 / 通知', '入口与送达') +
      `<div class="product-columns"><div class="product-main">${section(
        '操作与去向',
        table(
          ['操作', '系统应用', '范围'],
          [
            ['接收机器人消息', '会话与消息', '已绑定的会话与发送者'],
            ['发送消息、更新卡片', '会话与消息', '指定会话；此安装已发送的卡片'],
            ['发送通知', '通知', '指定用户或群']
          ]
        )
      )}${section(
        '使用前提',
        checkRows([
          ['应用身份', '个人自建应用的机器人', '已核验'],
          ['平台权限', '按所选操作开通并发布', '已开通'],
          ['消息入口', '事件订阅与宿主接收', '待配置'],
          ['送达范围', '没有默认目的地', '未选择']
        ])
      )}<div class="form-actions">${btn('检查平台配置', 'E08', 'primary')}</div></div><aside class="product-aside">${section('调用身份', '<p>使用应用身份。授权某个用户的日历不会替机器人开通消息权限。</p>')}${section('使用边界', '<p class="muted">原生卡片按钮交互尚未提供。应用可接收机器人相关消息，不代表可读取任意历史会话。</p>')}${section('权限代码', `<details class="scope-details"><summary>查看消息权限</summary><code>im:message:send_as_bot</code><code>im:message.p2p_msg:readonly</code><code>im:message.group_at_msg:readonly</code><p>接收权限按单聊或群消息入口择需，不默认同时申请全部入口。</p></details>`)}</aside></div>`
    );
  if (v === 'contacts')
    return (
      `<div class="cap-header">${productHead('飞书 · 研发中心', '企业外部安装 · 组织与通讯录', '', 'E01', 'users')}</div>` +
      capBreadcrumb('组织与通讯录', '成员与通讯录', '企业来源') +
      `<div class="product-columns"><div class="product-main">${section(
        '数据范围',
        kv([
          ['调用身份', '企业应用身份'],
          ['外部可访问范围', '研发部门'],
          ['KeeCo 开放范围', '研发一组、研发二组'],
          ['同步字段', '部门、成员姓名与所需邮箱'],
          ['同步状态', badge('等待管理员配置', 'warn')]
        ])
      )}${section(
        '需要核对',
        checkRows([
          ['外部企业映射', '管理员已明确绑定', '已核验'],
          ['字段权限', '部门、姓名、邮箱逐项确认', '待确认'],
          ['成员可用范围', '外部范围与企业开放范围取交集', '待确认']
        ])
      )}</div><aside class="product-aside">${section('同步结果', '<p>同步组织和成员关系。未能证明归属的成员进入待关联，不隐式新建另一个账号。</p>')}${section('个人数据', '<p class="muted">企业来源不覆盖个人联系人；退出企业只关闭该来源的访问。</p>')}</aside></div>`
    );
  if (v === 'unsupported')
    return (
      capHeader('能力') +
      notice(
        '当前版本未提供这些领域',
        '外部平台开通权限后，仍需对应的 KeeCo 能力版本。重复授权不能解决版本缺口。',
        'warn'
      ) +
      `<div class="table-wrap"><table class="data-table"><thead><tr><th>领域</th><th>系统去向</th><th>关系</th><th>版本支持</th></tr></thead><tbody>${capDomains
        .filter((d) => !d.supported)
        .map(
          (d) =>
            `<tr><td><strong>${d.name}</strong><span class="item-desc">${d.operations}</span></td><td>${d.target}</td><td>${d.role}</td><td>当前版本未提供</td></tr>`
        )
        .join(
          ''
        )}</tbody></table></div><div class="form-actions">${btn('查看版本', 'U06', 'outline')}</div>`
    );
  if (v === 'request') return capHeader('权限') + capRequestModal();
  if (v === 'platform')
    return (
      capHeader('平台配置') +
      section(
        '前提与状态',
        checkRows([
          ['KeeCo 能力版本', '读取日程、消息与卡片、组织同步', '已安装'],
          ['外部生效版本', '1.4 · 保留原有生效权限', '已发布'],
          ['外部候选版本', '1.5 · 新增云文档权限', '审核中'],
          ['用户身份授权', '日历读取尚未确认', '待授权'],
          ['数据范围', '日历、会话目的地、组织分别限定', '待配置'],
          ['消息事件', '接收入口与宿主状态分别检查', '待配置']
        ])
      ) +
      `<div class="product-columns section"><div>${section(
        '权限变化',
        table(
          ['候选变更', '当前影响'],
          [
            ['新增云文档读取', '尚未生效；当前 KeeCo 版本也未提供适配'],
            ['既有消息权限', '不由候选状态推断失效，按已发布版本核对']
          ]
        )
      )}</div><aside class="product-aside">${section('处理入口', '<div class="stack">' + btn('日程用户授权', 'E03', '', 'calendar') + btn('消息与事件前提', 'E04', '', 'chat') + btn('企业数据范围', 'E05', '', 'users') + '</div>')}</aside></div>`
    );
  if (v === 'identities')
    return (
      capHeader('账号与安装') +
      section(
        '外部安装',
        rows([
          ['个人自建应用', '本机所有者 · 当前安装', '管理中', 'E02', 'link'],
          ['研发中心应用', '企业提供 · 仅限获开放资源', '管理员配置', 'E05', 'users']
        ])
      ) +
      section(
        '调用身份',
        table(
          ['身份', '用途', '范围'],
          [
            ['用户身份', '读取本人授权的日历', '本人授权 ∩ 选定日历'],
            ['应用身份', '机器人消息、通知、组织同步', '平台权限 ∩ 数据范围 ∩ KeeCo 开放范围']
          ]
        )
      ) +
      section(
        '身份登录',
        `<div class="readiness">${ico('key')}<div><h2>用飞书登录 Web</h2><p>由 Web 身份配置管理。登录只验证账号归属，不授予日历、消息、通讯录等业务权限。</p></div></div>`
      )
    );
  if (v === 'sources')
    return (
      `<div class="cap-header">${productHead('日程', '系统应用 · 本地与外部来源', btn('添加来源', 'S02', 'outline'), 'S01', 'calendar')}</div>` +
      tabs(
        [
          ['来源', 'E10'],
          ['默认去向', 'S15']
        ],
        '来源'
      ) +
      section(
        '已选择的来源',
        rows([
          ['本地日程', '本机所有者 · 新建默认保存到这里', '已开启', 'S15', 'calendar'],
          [
            '飞书 · 个人自建应用',
            capState.resources.size ? [...capState.resources].join('、') : '尚未选择日历',
            capState.sourceEnabled ? '已开启' : capState.resources.size ? '未开启' : '待选择范围',
            'E15',
            'link'
          ],
          ['腾讯会议', '会议安排 · CLI 或 CalDAV', '待配置', 'E11', 'video'],
          ['CalDAV', '服务账号 · 按日历选择', '未添加', 'S78', 'calendar']
        ])
      ) +
      section(
        '来源管理',
        `<div class="actions">${btn('查看飞书日程能力', 'E03', '', 'arrow')}${capState.resources.size && !capState.sourceEnabled ? '<button class="action primary" data-cap-enable>开启选定的飞书来源</button>' : ''}</div>`
      ) +
      section(
        '内容归属',
        '<p class="muted">外部日程保留原来源。本版本飞书来源为只读，不将本地修改冒充外部写回。</p>'
      )
    );
  if (v === 'tencent')
    return (
      `<div class="cap-header">${productHead('腾讯会议', '会议安排来源', '', 'S02', 'video')}</div>` +
      capBreadcrumb('读取会议安排', '日程', '来源') +
      section(
        '接入方式',
        table(
          ['方式', '当前能力', '前提', ''],
          [
            ['CLI', '读取会议日程', '桌面宿主、兼容版本、登录有效', btn('查看宿主', 'S69')],
            ['CalDAV', '日历列表与日程读取', '服务地址、授权与具体日历', btn('设置日历', 'S78')]
          ]
        )
      ) +
      section(
        '能力边界',
        kv([
          ['会议创建与修改', '本版本未确认提供'],
          ['会议录音、转写与纪要', '不由日历读取权限推导可用'],
          ['方式切换', '显式选择，不在失败后静默切换授权方式']
        ])
      ) +
      section(
        '系统关系',
        table(
          ['系统应用', '关系', '状态'],
          [
            ['日程', '读取会议时间与安排', btn('查看来源', 'E10')],
            ['会议', '会议内容来源需独立版本支持', '当前版本未提供']
          ]
        )
      )
    );
  if (v === 'providers')
    return (
      head('外部应用能力', '', btn('返回目录', 'S02'), 'S02') +
      table(
        ['外部应用', '系统去向', '身份与范围', '边界'],
        ATLAS_DATA.providerCoverage.map(([name, targets, identity, boundary]) => [
          name,
          targets,
          identity,
          boundary
        ])
      )
    );
  if (v === 'resources') {
    capState.resourceDraft ??= new Set(capState.resources);
    return (
      capHeader('能力') +
      capBreadcrumb('日历资源范围', '日程', '来源') +
      section(
        '当前授权',
        kv([
          ['外部安装', '个人自建应用'],
          ['外部账号', '林知'],
          ['允许操作', '读取日历列表、读取日程']
        ])
      ) +
      section(
        '选择日历',
        `<div class="resource-choices">${['我的日历', '项目周会', '家庭安排'].map((name) => `<label><input type="checkbox" data-cap-resource="${name}" ${capState.resourceDraft.has(name) ? 'checked' : ''}><span><strong>${name}</strong><span class="item-desc">仅允许读取</span></span></label>`).join('')}</div><p class="small muted">未选中的日历不会作为此来源提供。选择资源不会开启其他飞书领域。</p><div class="form-actions"><button class="action" data-cap-resource-cancel>取消</button><button class="action primary" data-cap-resource-save ${capState.resourceDraft.size ? '' : 'disabled'}>保存资源范围</button></div>`
      )
    );
  }
  if (v === 'authorized')
    return (
      capHeader('能力') +
      notice('日历读取范围已保存', '来源尚未开启，其他飞书领域不受影响。', 'ok') +
      kv([
        ['外部账号', '林知'],
        ['已选日历', [...capState.resources].join('、') || '我的日历（范围示例）'],
        ['操作', '读取日历列表、读取日程'],
        ['系统去向', '日程'],
        ['来源状态', '未开启']
      ]) +
      `<div class="form-actions">${btn('管理日程来源', 'E10', 'primary')}</div>`
    );
  return capHeader('能力');
}
function capBreadcrumb(name, target, role) {
  return `<div class="cap-breadcrumb"><strong>${name}</strong>${ico('arrow')}<span>${target}</span><span class="muted">${role}</span></div>`;
}
function checkRows(rows) {
  return `<div class="cap-checks">${rows.map(([name, detail, state]) => `<div><span class="grow"><strong>${name}</strong><span class="item-desc">${detail}</span></span>${badge(state, /待|审核/.test(state) ? 'warn' : 'neutral')}</div>`).join('')}</div>`;
}
function capRequestModal() {
  const items = capPermissions.filter((p) =>
    capState.selected.size ? capState.selected.has(p.key) : p.eligible
  );
  return `<div class="overlay"><section class="modal" role="dialog" aria-modal="true" aria-label="申请所选权限"><div class="modal-head"><h2>申请所选权限</h2><button class="icon-button" aria-label="关闭弹窗" data-go="E02">${ico('close')}</button></div>${kv(
    [
      ['外部安装', '个人自建应用'],
      ['调用身份', '用户身份'],
      ['系统去向', '日程']
    ]
  )}<div class="request-items">${items.map((p) => `<div data-request-item><strong>${p.name}</strong><code>${p.scope}</code></div>`).join('')}</div><p class="muted">仅申请以上权限。具体账号和实际授予结果由飞书确认，返回后另选日历范围。</p><label class="check-consequence"><input type="checkbox" data-confirm>已核对本次申请范围</label><footer class="modal-foot">${btn('取消', 'E02')}${btn('前往飞书授权', 'S22', 'primary requires-confirmation')}</footer></section></div>`;
}
function capFilter() {
  const root = document.querySelector('#viewport');
  if (!root) return;
  let visible = 0;
  root.querySelectorAll('[data-cap-row]').forEach((row) => {
    row.hidden = !(
      row.textContent.toLowerCase().includes(capState.query.toLowerCase()) &&
      (capState.domain === '全部领域' || row.dataset.domain === capState.domain) &&
      (capState.identity === '全部身份' || row.dataset.identity === capState.identity)
    );
    if (!row.hidden) visible++;
  });
  const empty = root.querySelector('[data-cap-empty]');
  if (empty) empty.hidden = visible !== 0;
}
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.matches('[data-cap-select]')) {
    t.checked
      ? capState.selected.add(t.dataset.capSelect)
      : capState.selected.delete(t.dataset.capSelect);
    const b = document.querySelector('#viewport [data-cap-request]');
    b.disabled = capState.selected.size === 0;
    b.textContent = '申请所选权限' + (capState.selected.size ? ' · ' + capState.selected.size : '');
  }
  if (t.matches('[data-cap-resource]')) {
    t.checked
      ? capState.resourceDraft.add(t.dataset.capResource)
      : capState.resourceDraft.delete(t.dataset.capResource);
    document.querySelector('#viewport [data-cap-resource-save]').disabled =
      capState.resourceDraft.size === 0;
  }
  if (t.matches('[data-cap-domain]')) capState.domain = t.value;
  if (t.matches('[data-cap-identity]')) capState.identity = t.value;
  capFilter();
});
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-cap-query]')) {
    capState.query = e.target.value;
    capFilter();
  }
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-cap-resource-cancel]')) {
    capState.resourceDraft = null;
    window.ATLAS.draw('E10', { keepSize: true });
  }
  if (e.target.closest('[data-cap-resource-save]')) {
    capState.resources = new Set(capState.resourceDraft);
    capState.resourceDraft = null;
    capState.sourceEnabled = false;
    window.ATLAS.draw('E16', { keepSize: true });
  }
  if (e.target.closest('[data-cap-calendar-request]')) {
    capState.selected = new Set(['calendar-list', 'calendar-read']);
    window.ATLAS.draw('E07', { keepSize: true });
  }
  if (e.target.closest('[data-cap-enable]')) {
    capState.sourceEnabled = true;
    window.ATLAS.draw('E10', { keepSize: true });
  }
  if (e.target.closest('[data-cap-clear]')) {
    capState.query = '';
    capState.domain = '全部领域';
    capState.identity = '全部身份';
    window.ATLAS.draw('E02', { keepSize: true });
  }
});
