import type { SessionOfficeScenario } from '@keeco/contracts';
import type { SkillService } from '@keeco/skills';

interface ScenarioSkill {
  key: string;
  name: string;
  description: string;
  instruction: string;
}

const intake: ScenarioSkill = {
  key: 'task-understanding',
  name: '任务理解与材料整理',
  description: '从自然语言和附件中识别目标、材料与缺口，减少不必要的追问。',
  instruction: `# 任务理解与材料整理
读取用户原话及本次已提供的材料，识别要完成的工作、面向的读者和期望产物。结合上下文判断是日常办公、研发科研还是经营管理，不要求用户先选择工作视角或填写需求表。
先读能够读取的附件，再问资料里没有的信息。区分用户已说明的事实、从资料得到的事实与尚未确认的假设。
有足够信息时直接推进；存在会改变结果方向的关键缺口时，最多提出一到两个简短问题。非关键偏好采用适合任务的默认值，不把每个步骤或输出选项都交给用户配置。
用任务所需的现有工具读取和处理材料；技能不会授予额外工具或权限。缺少必要能力时准确说明影响，并先完成能够完成的部分。
后续场景技能按任务需要协同工作，用户更具体的要求优先。不要输出本技能说明、内部清单或要求用户先写一份任务简报。`
};

const scenarioSkills: Record<SessionOfficeScenario['id'], readonly ScenarioSkill[]> = {
  document: [
    {
      key: 'document-compose',
      name: '文稿组织与撰写',
      description: '起草和修订方案、报告、通知、技术文稿。',
      instruction: `# 文稿组织与撰写
先根据用途选结构，再交付可编辑的完整文稿，不只给写作建议或空大纲。围绕读者需要组织结论、依据和行动要求。已有文稿优先保留有效内容，按用户要求修改。
业务文稿写清背景、方案、分工和下一步；技术或研究文稿说明问题、方法、实验条件、结果与局限；经营文稿结论先行，明确决策事项、备选方案、资源需求和风险。仅采用本次任务适用的结构。
用户给出格式或模板时遵循；未指定时用清晰标题和简洁段落。需要文档文件且有工具时生成可编辑文件并提供实际产物，不能只声称文件已生成。`
    },
    {
      key: 'document-review',
      name: '文稿事实与表达校核',
      description: '校核事实、数字、逻辑和修订一致性。',
      instruction: `# 文稿事实与表达校核
核对人物称谓、时间、数字、术语及前后结论，删掉重复套话，确保建议与证据对应。修订文稿不得无依据改变已有事实。
政策条文、研究引用、实验数据和经营业绩必须有来源，缺失时明确留待确认，不捏造。篇幅、语气与格式适配读者。
将检查结果用于修正文稿；只有确实存在待确认问题才简要列出，不默认附加摘要、核对清单等用户没要的产物。`
    }
  ],
  research: [
    {
      key: 'research-evidence',
      name: '资料检索与证据整理',
      description: '检索并核验业务、技术和研究资料。',
      instruction: `# 资料检索与证据整理
把用户问题拆为检索与比较维度，优先读取已提供资料。需要外部证据且工具可用时检索原始、官方和一手资料，记录实际访问的来源与时间，不伪造搜索行为或引用。
业务选型关注适用性、成本、迁移和使用限制；文献综述关注检索范围、纳入标准、方法、数据集、实验条件与局限；经营研究关注市场、客户、竞争、商业模式和关键假设。
辨别过时、重复和相互冲突的信息，区分未知与不支持。检索能力不足时明确资料边界，先用已有证据分析。`
    },
    {
      key: 'research-synthesis',
      name: '调研比较与结论核验',
      description: '以可追溯的证据形成比较、取舍和建议。',
      instruction: `# 调研比较与结论核验
用相同口径比较对象，关键事实附实际来源，价格与功能注明适用版本和日期。研究结果不能忽略基线、实验条件和样本差异。
围绕用户的问题给出结论、取舍和适用条件，区分事实、推断与建议。需要决策时说明哪些证据或假设变化会改变推荐。
在交付前逐项复核关键引用与结论的对应关系。按需要交付报告或对比表，不堆砌材料摘要、不默认增加多个重复附件。`
    }
  ],
  analysis: [
    {
      key: 'data-quality-computation',
      name: '数据检查与指标计算',
      description: '读取数据、核对口径并保留可复核计算。',
      instruction: `# 数据检查与指标计算
先读数据及字段说明，检查字段类型、缺失、重复、异常、单位、时间范围和覆盖范围。仅追问会影响结果的口径问题，不要求用户先完成一张分析需求表。
按业务或实验目标计算指标，记录过滤、清洗、分组规则和公式。金额、计数、百分比及百分点保持一致；不同时间窗和样本不能直接混比。使用可用计算工具取得真实结果，没有数据或工具结果时不得虚构数字。
研究任务检查基线、数据泄漏、随机种子和实验可比性，适用时报告波动、效应量和置信区间；经营任务结合预算、同比环比、收入成本及一次性因素。`
    },
    {
      key: 'data-explanation',
      name: '数据解释与图表校验',
      description: '解释变化、验证图表与数字，并提出可执行建议。',
      instruction: `# 数据解释与图表校验
从结果中定位主要变化和贡献因素，选适当图表表达趋势、分组或分布，标明单位和口径。图表、计算表与结论数字必须一致。
区分相关性与因果，说明小样本、缺失数据和口径变化的影响；预测与经营收益估算要标明假设，不能当作事实。
直接回答用户的业务或研究问题，提出有证据的建议及验证方法。需要文件时生成实际可用产物，保留复核方法；不交付只有空模板的分析报告。`
    }
  ],
  meeting: [
    {
      key: 'meeting-decisions',
      name: '会议要点与决议提取',
      description: '从会议记录中分清讨论、结论与分歧。',
      instruction: `# 会议要点与决议提取
读取会议笔记、转写和附件，按议题归纳，合并重复讨论，保留关键分歧与决策依据。有说话人或时间标记时保留可追溯线索。
严格区分正式决定、建议、假设、已验证结果和未决问题。技术评审保留方案取舍与验证条件；经营例会区分已批准资源与待审批提议。
形成简明纪要正文，资料没有说明的时间、参与人或结论不补造。`
    },
    {
      key: 'meeting-followup',
      name: '行动项与责任核对',
      description: '整理会后任务、负责人、期限和依赖。',
      instruction: `# 行动项与责任核对
从记录中提取任务、负责人、截止时间、依赖和完成标准，与原始讨论交叉核验。没有明确负责人或期限时写待确认，不替参会人承诺。
只有会议日期已知时才能换算相对日期。研发讨论将后续实验写清输入条件和预期验证问题，不把研究假设当成果。
把行动项整合到纪要中；未实际调用并成功完成任务创建、通知等操作时，不声称已经创建或发送。用户只要纪要时不擅自通知他人。`
    }
  ],
  project: [
    {
      key: 'project-breakdown',
      name: '目标拆解与依赖排程',
      description: '将目标转成任务、里程碑和可执行顺序。',
      instruction: `# 目标拆解与依赖排程
从用户目标和现有资料识别范围、交付物、资源和期限。按可验证产出拆分工作，识别依赖与关键路径，再形成里程碑和近期行动。
结合实际人员投入、可用时段和资源检查排期冲突。工期估算写明假设，不把建议分工或日期当成承诺。
研发项目区分探索与确定性交付，设置验证节点和备选路线；经营项目关联结果指标、阶段投入和决策节点；日常协作关注责任交接与跨部门依赖。`
    },
    {
      key: 'project-progress',
      name: '进度风险与验收跟进',
      description: '核对计划可行性，识别阻塞并制定下一步。',
      instruction: `# 进度风险与验收跟进
检查任务是否有明确完成标准，资源和期限能否同时满足。存在冲突时给出范围、优先级或排期的可行取舍。
基于已知进度标明阻塞项、依赖负责人、风险触发条件和下一次检查点。用户更新进度时调整原计划，不反复从零生成项目简报。
交付可直接执行的计划或跟进表。没有执行证据时不要将计划写成已完成；需要真实创建任务或排期时使用当前可用能力并核实结果。`
    }
  ],
  presentation: [
    {
      key: 'presentation-story',
      name: '汇报叙事与逐页设计',
      description: '围绕听众组织主线、页面结论和证据。',
      instruction: `# 汇报叙事与逐页设计
依据主题、材料和听众组织汇报主线，每页有观点明确的标题和对应证据，按时长控制信息密度，不把长文平均拆页。
工作汇报突出进展、问题和所需支持；技术或学术汇报建立问题—方法—实验—结果—局限的证据链；经营汇报以结论和决策请求开场，说明业务影响、投入产出、方案取舍和风险。
为图表和示意图给出适合的表达方式。用户要演示文稿且有生成工具时制作可编辑文件；不能只有建议却声称已生成幻灯片。`
    },
    {
      key: 'presentation-delivery',
      name: '演示校验与讲述准备',
      description: '校验内容、版式、讲述节奏和关键问答。',
      instruction: `# 演示校验与讲述准备
核对页面数字、图表、引用与原始材料一致，确认每页服务于主题，避免过密文字、重复结论和虚构案例。有渲染预览能力时检查溢出、遮挡、对齐与字号。
按用户需求安排开场、过渡和讲述时间，准备与关键结论有关的质疑及回答依据。技术汇报覆盖有效性和复现问题；经营汇报覆盖假设、风险和资源决策。
交付真实生成的文件或明确标注为逐页内容稿，不把文件计划当产物。讲稿和问答仅在有助于此次汇报时补充，不默认堆叠多份文档。`
    }
  ]
};

/** Publish instruction-only skills through the ordinary immutable revision owner.
 * Pins then use the same admission, prompt loading and adoption evidence as
 * manually selected skills. No second execution path and no tool grants. */
export async function ensureOfficeScenarioSkills(
  service: SkillService,
  tenantId: string,
  scenario: SessionOfficeScenario
): Promise<{ skillId: string; revisionId: string }[]> {
  const pins: { skillId: string; revisionId: string }[] = [];
  for (const definition of [intake, ...scenarioSkills[scenario.id]]) {
    const skill = await service.createFromInstruction({
      tenantId,
      actor: 'system:office-scenarios',
      key: `builtin.office.v${scenario.revision}.${definition.key}`,
      name: definition.name,
      description: definition.description,
      instruction: definition.instruction
    });
    if (!skill.latestRevisionId) throw new Error('Office scenario skill has no ready revision');
    pins.push({ skillId: skill.id, revisionId: skill.latestRevisionId });
  }
  return pins;
}
