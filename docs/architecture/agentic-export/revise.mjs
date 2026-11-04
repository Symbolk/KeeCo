import fs from 'node:fs';
const file = 'docs/architecture/agentic-guide.html';
let html = fs.readFileSync(file, 'utf8');
const sections = [...html.matchAll(/<section class="slide[\s\S]*?<\/section>/g)].map((m) => m[0]);
if (sections.length !== 9) throw Error('Expected original 9 slides');
sections[1] = sections[1]
  .replace(
    'Agent 组织任务，<span class="accent">Skill 沉淀方法。</span>',
    '先分清职责，<span class="accent">再组合能力。</span>'
  )
  .replace(
    '<strong>KeeCo 宿主</strong><span>权限校验</span><span>实际执行</span><span>数据与版本</span>',
    '<strong>Tool 执行操作</strong><span>Plugin 提供工具与服务</span><span>KeeCo 校验权限</span>'
  );
sections[2] = sections[2]
  .replace(
    '从需求到发布，<span class="accent">四步完成。</span>',
    '把需求变成草稿，<span class="accent">通过测试再发布。</span>'
  )
  .replace('草稿保存 → 测试通过 → 发布回执', '测试失败，进入修复；测试通过，再确认发布。');
sections[4] = sections[4].replace(
  '测试失败后，<span class="accent">系统怎样自动修？</span>',
  '创建遇到失败，<span class="accent">先修复，再复测。</span>'
);
sections[3] = sections[3]
  .replace(
    '完成任务，与证明提升，<span class="accent">分开判断。</span>',
    '草稿能用之后，<span class="accent">怎样判断改得更好？</span>'
  )
  .replace('回答：这份草稿能不能用', '创建阶段：验证任务能否完成')
  .replace('回答：修改是否确实更好', '优化阶段：验证修改是否带来提升');
sections[5] = sections[5].replace(
  '候选可以自动迭代，<span class="accent">采用必须有依据。</span>',
  '用同一套标准，<span class="accent">比较原版与候选。</span>'
);
sections[6] = `<section class="slide" id="s7" aria-label="从开发到执行" aria-hidden="true" inert><div class="section-tag runtime-tag">灵玑 OS • Agent Development Runtime / 交付运行</div><h2>确认能力与版本，<span class="accent">交给执行运行时。</span></h2><div class="principles"><article><span class="principle-num">01</span><h3>确认后交付</h3><p>创建通过后确认发布<br>优化有提升才采用</p></article><article><span class="principle-num">02</span><h3>按权限运行</h3><p>宿主校验资源访问<br>任务保留执行版本绑定</p></article><article><span class="principle-num">03</span><h3>反馈带回开发</h3><p>保留结果与失败证据<br>作为后续修正的依据</p></article></div><div class="closing">进入日常使用：<span class="accent">记住偏好，按时执行。</span></div></section>`;
sections[7] = sections[7].replace(
  '记住你的偏好，<span class="accent">让协作更贴合你。</span>',
  '每次使用，<span class="accent">带上已确认的偏好。</span>'
);
sections[8] = sections[8]
  .replace(
    '到了时间，<span class="accent">让任务自动开始。</span>',
    '重复的任务，<span class="accent">交给定时执行。</span>'
  )
  .replace(
    '<strong>按你的节奏</strong><span>单次</span><span>每日</span><span>每周</span><span>每月</span>',
    '<strong>把机制放进场景</strong><span>以「Agent 行业报告」为例 →</span>'
  );
const last = `<section class="slide" id="s10" aria-label="视频案例：Agent 行业报告" aria-hidden="true" inert><div class="section-tag runtime-tag">KeeCo • 视频案例 / Agent 行业报告</div><h2>把行业信息，<span class="accent">变成有依据的产品判断。</span></h2><p class="sub">围绕指定国内来源，关注论文、产品能力与框架更新。</p><div class="case-layout"><article class="case-method"><div class="case-label">七个 Skill，完成研究链路</div><div class="case-row"><span>采集与筛选</span><p>资料采集与来源记录 → 相关性筛选与事件去重</p></div><div class="case-row"><span>解读与研判</span><p>论文初读 → 重点论文精读<br>产品、框架与落地案例研判</p></div><div class="case-row"><span>形成报告</span><p>行业研判与报告撰写 → HTML 呈现</p></div></article><article class="case-report"><div class="case-label">报告目标</div><h3>先看值得关注的判断</h3><p>再展开证据与原文链接</p><p>说清限制与不确定性</p><div class="case-result">能直接打开的 HTML 报告</div></article></div><div class="case-status"><strong>视频实际进度</strong><span>草稿创建 → 测试 → 修正；尚未完成报告交付。</span></div></section>`;
const ordered = [
  sections[0],
  sections[1],
  sections[2],
  sections[4],
  sections[3],
  sections[5],
  sections[6],
  sections[7],
  sections[8],
  last
].map((s, i) => s.replace(/id="s\d+"/, `id="s${i + 1}"`));
html = html.replace(
  /<section class="slide[\s\S]*?<\/section>(?:\s*<section class="slide[\s\S]*?<\/section>)*/,
  ordered.join('\n')
);
html = html.replace('01 / 09', '01 / 10');
const css = `
/* Narrative revision: repair before evaluation; execution handoff before use. */
@media(min-width:700px){#s3 h2,#s5 h2,#s6 h2,#s7 h2,#s10 h2{font-size:60px}#s3 .statement{font-size:32px}}
#s10 .sub{margin-top:12px;font-size:29px}.case-layout{display:grid;grid-template-columns:1.45fr 1fr;gap:32px;margin-top:32px}.case-method,.case-report{padding:28px 32px;background:#f5f8ff;border-radius:16px}.case-report{background:#f7f4fc}.case-label{font-size:28px;font-weight:550;color:var(--blue);margin-bottom:23px}.case-row{display:grid;grid-template-columns:130px 1fr;gap:16px;margin-top:19px;align-items:start}.case-row span{font-size:25px;color:var(--muted);padding-top:3px}.case-row p{font-size:27px;line-height:1.7}.case-report h3{font-size:34px;font-weight:550;margin:26px 0}.case-report p{font-size:29px;color:var(--muted);line-height:1.85}.case-result{border-top:1px solid #dcd5ed;margin-top:23px;padding-top:22px;color:var(--purple);font-size:28px}.case-status{display:flex;gap:27px;align-items:center;margin-top:27px;font-size:25px;color:var(--muted)}.case-status strong{font-weight:550;color:var(--blue)}
@media(max-width:699px){#s10 .sub{font-size:20px}.case-layout{grid-template-columns:1fr;margin-top:25px;gap:22px}.case-method,.case-report{padding:23px}.case-label{font-size:23px}.case-row{grid-template-columns:1fr;gap:5px}.case-row span{font-size:18px}.case-row p{font-size:20px}.case-report h3{font-size:26px}.case-report p{font-size:22px}.case-result{font-size:21px}.case-status{display:block;font-size:19px;line-height:1.8}.case-status strong{display:block;margin-bottom:8px}}
`;
html = html.replace('</style>', css + '</style>');
html = html.replace(
  '<li>分层、插件职责与当前范围',
  '<li>视频案例与完成边界<br><code>docs/sucai/keeco-film/顺序修订版剪辑说明.md<br>docs/sucai/keeco-film/新版操作提示词.md</code></li><li>分层、插件职责与当前范围'
);
fs.writeFileSync(file, html);
console.log('Updated 10-slide narrative.');
