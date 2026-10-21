import { workManagementIds } from '@keeco/plugins/builtin/work-management';

/** User-facing copy only. Tool prompts, schemas and execution identity stay with
 * their owners. Both personal authorization and enterprise policy use this copy. */
const copy: Record<string, readonly [string, string]> = {
  'agent.capabilities': [
    '发现可用工具',
    '让智能体查找完成任务所需的工具，了解当前能使用哪些能力。'
  ],
  'agent.finish': ['完成任务并交付结果', '核对任务完成情况，向你提交最终答复和成果。'],
  'agent.plan': ['制定与更新任务计划', '把任务拆成步骤，并在执行过程中更新进度。'],
  'agent.result': ['读取任务执行结果', '查看工具已经返回的结果，为后续处理提供依据。'],
  'genui.catalog': ['查找交互组件', '选择用于展示结果、收集输入的界面组件。'],
  'genui.publish': ['展示交互界面', '在会话中展示可操作的表单、卡片或其他交互内容。'],
  'intent.suggest': [
    '推荐会话与项目入口',
    '查找合适的会话或项目，提供由你点击确认的打开或创建建议。'
  ],
  'session.continuation': ['推荐后续会话', '查找你有权访问的会话，提供继续工作的入口。'],
  'session.attachment.read': ['读取会话附件', '读取你提供的附件内容，包括文档结构和 PDF 页面。'],
  'session.delegate': ['分派协作子任务', '将明确的子任务交给其他智能体，沿用当前任务的权限范围。'],
  'session.delegations': ['查看协作任务进度', '查看已分派子任务的状态和已完成的结果。'],
  'session.evidence.read': ['查阅历史操作依据', '读取仍有权访问的历史操作记录，核对原始结果。'],
  'session.model.embed': ['使用向量模型', '调用你已获准的模型，将内容转换为用于检索和比较的向量。'],
  'session.model.media': [
    '生成和处理多媒体',
    '使用已获准的模型生成图片、处理语音或完成其他媒体任务。'
  ],
  'session.prompt': ['了解你的偏好与目标', '在合适的时候向你提问，帮助后续协作更符合你的目标。'],
  'session.question': ['向你提问与确认', '在会话中提出问题，等待你的答复后继续任务。'],
  'session.resource.link': ['关联会话资料', '将已有且有权访问的资料版本关联到当前会话。'],
  'session.resource.read': ['读取会话资料', '读取已关联到当前会话的资料，保持所引用的版本一致。'],
  'session.surface.publish': ['展示会话交互内容', '在会话里展示表单、图表等内容，支持查看和交互。'],
  'session.title': [
    '自动整理当前会话名称',
    '为当前会话生成简短标题，不会覆盖你已选定或通过管理功能设置的名称。'
  ],
  'session.office': ['处理会话中的办公文档', '读取和编辑当前会话中获准使用的文档及选中内容。'],
  'files.list': ['浏览文件与目录', '查看个人资料中的文件和目录，按名称查找资料。'],
  'files.read': ['查看文件信息', '查看文件信息和文本预览，方便选择要处理的资料。'],
  'files.manage': [
    '整理文件与目录',
    '创建、复制、移动、重命名或删除个人资料中的文件和目录。删除目录会同时移除其中的内容。'
  ],
  'project.files.list': ['浏览项目文件', '查看项目中的文件与目录，找到需要处理的资料。'],
  'project.files.read': ['读取项目文件', '读取当前项目内有权访问的文件内容。'],
  'project.files.search': ['搜索项目内容', '按关键词查找项目中的文件和内容。'],
  'project.files.observe': [
    '检查项目目录版本',
    '读取文件或目录的当前版本，用于条件移动、复制和删除。'
  ],
  'project.files.mkdir': ['新建项目文件夹', '在当前项目中创建空文件夹，不覆盖已有路径。'],
  'project.files.move': [
    '移动项目文件与目录',
    '移动或重命名当前项目文件和目录，遵守源版本和目标冲突检查。'
  ],
  'project.files.copy': ['复制项目文件与目录', '复制已保存内容及空目录，保留原文件，不覆盖目标。'],
  'project.process.review': ['查看项目执行记录', '读取命令结果、源码依据和同步状态，不启动或重放命令。'],
  'project.files.remove_node': [
    '删除项目文件与目录',
    '删除指定文件或整个目录及其中内容，遵守源版本与任务确认约束。'
  ],
  'project.files.remove': [
    '删除项目文件',
    '移除指定项目文件；实际执行仍受文件权限和任务确认约束。'
  ],
  'project.git.commit': ['提交项目代码', '将选定的代码变更保存为一次版本提交。'],
  'project.git.review': ['检查 Git 操作', '读取暂存区、提交范围、分支、冲突或进行中操作的最新状态。'],
  'project.git.index_update': ['调整暂存区', '按已核对的版本暂存或取消暂存指定文件。'],
  'project.git.commit_staged': ['提交已暂存内容', '按已核对的暂存范围和身份创建提交，不自动暂存或推送。'],
  'project.git.branch_change': ['创建与切换分支', '按已核对的状态创建或切换本地分支，保留未提交修改。'],
  'project.git.conflict_resolve': ['确认冲突处理', '核对已保存文件并将指定冲突标记为解决。'],
  'project.git.operation': ['继续或取消 Git 操作', '按最新状态继续或明确取消合并、变基等进行中的操作。'],
  'project.git.diff': ['查看代码变更', '比较文件修改前后的差异。'],
  'project.git.log': ['查看提交历史', '查阅项目的版本提交记录。'],
  'project.git.status': ['查看代码状态', '了解项目中已修改、已暂存和未跟踪的文件。'],
  'project.material.read': ['读取项目资料', '查阅当前任务有权使用的项目参考资料。'],
  'project.sessions.search': ['查找项目会话', '在有权访问的项目范围内查找相关会话。'],
  'memory.read': ['读取已保存的记忆', '查找当前有权使用的记忆，结合已有信息提供帮助。'],
  'memory.write': ['保存与更新记忆', '将适合保留的信息写入记忆，供后续有权访问的任务使用。'],
  'web.search': ['搜索互联网', '按关键词查找公开网页与相关信息。'],
  'web.fetch': ['读取网页内容', '访问指定网页并提取可读取的正文内容。'],
  'research.fetch': ['收集研究资料', '读取研究所需的网页资料，为分析提供来源依据。'],
  'report.html': ['生成网页报告', '把研究结果整理为可查看的网页报告。'],
  'automation.catalog': ['查找可用于自动化的智能体', '查看可用于创建定时任务的智能体。'],
  'automation.create': ['创建定时任务', '按确认的时间与执行内容创建自动化任务。'],
  'automation.list': ['查看定时任务', '查阅当前有权访问的自动化任务。'],
  'skill.read': ['读取技能说明', '查看技能的使用方法和要求，帮助智能体正确执行。'],
  'computer.open': ['连接计算机', '连接已配置且获准使用的计算机环境。'],
  'computer.observe': ['查看计算机屏幕', '观察当前计算机屏幕及可操作内容。'],
  'computer.act': ['操作计算机', '通过点击、键盘输入等动作操作获准的计算机。'],
  'computer.close': ['结束计算机连接', '结束当前计算机操作并释放相关资源。']
};
const office: Record<string, readonly [string, string]> = {
  capabilities: ['查看文档处理能力', '了解当前可用的文档格式和编辑操作。'],
  compose: ['编排文档内容', '组织文档的文字、图片及其他内容。'],
  confirm: ['确认文档修改方案', '确认待处理的文档修改方案，沿用原有确认权限。'],
  create: ['新建办公文档', '创建文档、表格或演示文稿。'],
  export: ['导出办公文档', '将文档导出为支持的文件格式。'],
  generatepage: ['生成文档页面', '根据已确定的要求生成指定页面内容。'],
  inspect: ['读取文档内容与结构', '查看文档正文、表格、页面和选中范围。'],
  listproposals: ['查看文档修改方案', '查阅文档待确认的修改建议。'],
  open: ['打开办公文档', '打开你有权访问的文档以便查看或处理。'],
  propose: ['提出文档修改方案', '准备文档修改建议，供后续确认和处理。'],
  reject: ['拒绝文档修改方案', '拒绝尚未应用的文档修改建议。'],
  render: ['预览文档页面', '生成文档的页面预览，查看版式与内容。'],
  startgeneration: ['开始生成文档', '根据确定的要求启动文档生成。'],
  transact: ['编辑办公文档', '按指定范围修改文档，保留版本与冲突检查。'],
  undo: ['撤销文档修改', '撤销符合条件的文档修改。'],
  updateoutline: ['调整文档大纲', '修改文档章节与内容安排。']
};
for (const [operation, text] of Object.entries(office)) copy[`office.${operation}`] = text;
const skills: Record<string, readonly [string, string]> = {
  create_candidate: ['创建技能候选版本', '为技能准备一个待评测的候选版本。'],
  create_evaluation_suite: ['创建技能评测集', '整理用于检验技能效果的评测任务。'],
  create_skill: ['新建技能', '创建技能记录并开始编写。'],
  evaluate_candidate: ['评测技能候选版本', '运行评测，检查候选技能的表现。'],
  get_candidate: ['读取技能候选版本', '查看候选版本的内容和状态。'],
  get_evaluation_suite: ['读取技能评测集', '查阅评测任务及评判要求。'],
  get_optimization_report: ['查看技能优化报告', '了解优化过程和已产生的结果。'],
  get_skill: ['查看技能信息', '读取技能的基本信息。'],
  get_skill_draft: ['读取技能草稿', '查看技能当前尚未发布的草稿。'],
  get_skill_revision: ['读取技能历史版本', '查看指定版本的技能内容。'],
  list_evaluation_reports: ['查看技能评测报告', '查阅已有评测结果和记录。'],
  list_skills: ['查找技能', '查找当前资源范围内可管理的技能。'],
  optimize_skill: ['启动技能优化', '根据确定的要求执行技能优化。'],
  request_skill_upgrade: ['申请技能升级', '提交技能版本升级请求，保留原有确认流程。'],
  save_skill_draft: ['保存技能草稿', '保存尚未发布的技能修改。'],
  update_skill: ['修改技能信息', '更新技能的基本信息。']
};
for (const [operation, text] of Object.entries(skills)) copy[`skills-admin.${operation}`] = text;
for (const [kind, label] of [
  ['agent', '智能体'],
  ['skill', '技能']
] as const) {
  for (const [operation, action, summary] of [
    ['catalog', '查找创建资源', `查看创建${label}所需且当前可用的工具与资源。`],
    ['create', '保存创建草稿', `将${label}的创建要求保存为草稿，尚不发布。`],
    ['prepare_publication', '准备发布确认', `整理${label}的发布信息，交由你确认。`],
    ['read', '查看创建进度', `查看${label}草稿、测试和发布准备的状态。`],
    ['record_requirements', '记录创建要求', `整理你对${label}的功能、行为和使用范围的要求。`],
    ['revise', '修订创建草稿', `根据反馈修改${label}创建草稿。`],
    ['test', '测试创建草稿', `测试${label}草稿并返回结果，测试不代表已发布。`]
  ])
    copy[`${kind}_creator_${operation}`] = [`${label} · ${action}`, summary!];
  for (const [operation, action, summary] of [
    ['catalog', '查看优化资源', `查找可用于${label}优化的资源。`],
    ['configure', '配置优化任务', `为${label}设置优化目标与执行条件。`],
    ['read', '查看优化进度', `读取${label}优化任务的进度和已完成结果。`],
    ['record_requirements', '记录优化要求', `整理你希望${label}改善的能力与表现。`]
  ])
    copy[`${kind}_optimize_${operation}`] = [`${label} · ${action}`, summary!];
}
for (const [kind, label] of [
  ['agent', '智能体'],
  ['workflow', '工作流']
] as const) {
  for (const [operation, action, summary] of [
    ['list', `查找${label}草稿`, `查找当前有权管理的${label}。`],
    ['read', `读取${label}草稿`, `查看${label}的配置内容和草稿版本。`],
    ['create', `创建${label}草稿`, `新建${label}草稿，保存后不会自动发布或运行。`],
    ['update_draft', `修改${label}草稿`, `修改${label}的内容，保存时检查版本冲突。`],
    ['validate', `校验${label}草稿`, `检查${label}草稿是否符合规范，并列出需要修正的问题。`]
  ])
    copy[`${kind}-authoring.${operation}`] = [action!, summary!];
}
export function capabilityPresentation(
  id: string,
  display?: { provider: string; operation: string; summary?: string }
) {
  if (copy[id]) return { title: copy[id][0], description: copy[id][1] };
  if (display?.summary && workManagementIds.has(id))
    return { title: display.operation, description: display.summary };
  // Browser and future owners can supply product copy without duplicating it.
  if (display?.summary)
    return { title: `${display.provider} · ${display.operation}`, description: display.summary };
  return {
    title: display ? `${display.provider} · ${display.operation}` : '扩展工具',
    description: '使用已安装工具提供的能力；调用时仍需满足资源权限和当前会话规则。'
  };
}
