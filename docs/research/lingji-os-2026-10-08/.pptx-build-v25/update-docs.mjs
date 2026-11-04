import fs from 'node:fs/promises';
import path from 'node:path';
const dir = path.resolve('docs/plans');
const files = [
  '2026-10-09-lingji-os-agentic-creation-design.md',
  '2026-10-09-lingji-os-dev-execution-runtime-adr.md'
];
for (const file of files) {
  let d = await fs.readFile(path.join(dir, file), 'utf8');
  d = d
    .replaceAll('Agent Dev Runtime', 'Agent Development Runtime')
    .replaceAll('Agent Run Runtime', 'Agent Execution Runtime');
  if (file.includes('agentic-creation')) {
    const start = d.indexOf('## 状态与依据');
    const end = d.indexOf('## 定义');
    d =
      d.slice(0, start) +
      `## 状态与依据

2026-10-09。用户确认统一名称为 **Agent Development Runtime / Agent Execution Runtime**。当前研发产物限定为 **Agent、Skill、Plugin、Workflow、UI 与应用**。开发运行时由智能体实施研发，能力转化引擎归开发侧，实际研发执行、调试和评测均依赖执行运行时。

Hub 统一升级为 **灵玑 Hub**，当前包括 Agent、Skill、Plugin、Workflow、GenUI 等类别。下面记录设计边界，不代表能力已实现。

关联：[开发与执行运行时职责 ADR](2026-10-09-lingji-os-dev-execution-runtime-adr.md)。

配套图稿：[可编辑 PPT](../research/lingji-os-2026-10-08/pptx/灵玑OS-开发执行与灵玑Hub-v25.pptx) · [开发执行页预览](../research/lingji-os-2026-10-08/lingji-os-development-execution-v25-preview.png)。两页均已使用统一 Hub，原有仅 Skill 发布、其他组件另行发布的路径由本文替代。

` +
      d.slice(end);
    const a = d.indexOf('研发对象包括新组件');
    const b = d.indexOf('### 产物、状态与证据');
    d =
      d.slice(0, a) +
      `研发动作包括创建、导入、转化、组合、适配、修复和优化。研发过程中使用的测试资料、运行配置和验证证据作为配套材料管理，暂不扩展为新的一级产物类别。

## 当前产物范围

| 产物 | 开发内容 | 执行侧消费位置 | Hub 类别 |
| --- | --- | --- | --- |
| Agent | 基于灵玑 OS Harness 构建定义、行为和组件组合 | Harness、Agent 实例与任务管理 | Agent |
| Skill | 能力描述、调用实现、输入输出和使用条件 | 工具与技能服务 | Skill |
| Plugin | 扩展入口、连接器、适配器及依赖声明 | 协议与组件管理、扩展点装载 | Plugin |
| Workflow | 步骤、分支、协作、失败处理及组件组合 | 工作流执行组件、任务与状态服务 | Workflow |
| UI 与应用 | 生成式界面、交互组件与应用组合 | AtomUI、Agent-UI、客户端和应用装载机制 | GenUI 等 |

UI 与应用是研发产物分类，GenUI 是当前 Hub 中界面能力的管理类别。完整应用可组合 Agent、Skill、Plugin、Workflow 和 GenUI，不将完整应用等同于单个 GenUI 组件。

` +
      d.slice(b);
    d = d.replace(
      'Agent、Skill、Plugin、Workflow、知识包、模板、评测器等',
      'Agent、Skill、Plugin、Workflow、GenUI 等'
    );
    d = d.replace(
      '已有 Skill 评测平台继续属于执行侧的平台服务。开发侧组织验证并解释结果，通过该平台和其他类型对应的验证服务执行检查，避免维护第二套相互矛盾的质量判定。',
      '产物评测平台属于执行侧的平台服务，按产物类型调用对应验证器。开发侧组织验证并解释结果，真实评测任务由执行运行时承载。'
    );
    d = d.replace(
      '基础执行能力、身份授权和发布机制先作为受信基线存在。研发 Agent 可以提交这些组件的候选改进版本，更新仍通过相应平台发布机制，避免一边运行、一边无版本地改写自身宿主。',
      '基础执行能力、身份授权和发布机制作为受信基线存在。当前五类产物的发布不意味着可以自动改写平台宿主或更改运行权限。'
    );
    d = d.replace(
      'Skill Hub 继续负责 Skill 的评测后发布、发现与分发，并保留内部发现接口和面向整个通用应用层的服务接口。Agent、Plugin、Workflow 等复用组件注册和版本管理能力，其他产物进入工作区、资源服务或类型对应的目录。可以提供统一搜索视图，无需另建一个包容一切的 Hub。',
      '灵玑 Hub 统一负责 Agent、Skill、Plugin、Workflow、GenUI 等组件的注册、版本、评测后发布、发现与分发。保留内部组件发现接口及面向整个通用应用层的应用组件服务接口。统一管理不要求统一包格式或调用方式：各类型保留自己的验证器、装载器与消费契约。组件的实际执行继续由执行运行时的对应服务承载。'
    );
    d = d.replace(
      '7. 报告进入用户工作区；经验证的 Skill 进入 Hub；Agent、Workflow、Plugin 等进入对应的组件管理；交互和知识资产按范围交付。',
      '7. 业务报告进入用户工作区。Agent、Skill、Plugin、Workflow 和 GenUI 候选经对应评测后发布到灵玑 Hub，按各自归属和可见范围提供复用。'
    );
    const p = d.indexOf('## 分阶段实现建议');
    const q = d.indexOf('## 失败处理与成本', p);
    d =
      d.slice(0, p) +
      `## 当前实现边界

先在确认的五类产物内验证创建、调试、评测、发布、发现、使用和修复流程。知识、上下文、评测用例、环境配置等属于研发输入或配套材料，暂不增加独立 Hub 一级类别。后续扩展需另行确认范围。

验收关注产物可用性、版本兼容性、任务成功率、权限边界和研发成本；产物数量不直接等同于系统能力提升。

` +
      d.slice(q);
  } else {
    const a = d.indexOf('## 状态');
    const b = d.indexOf('## 背景');
    d =
      d.slice(0, a) +
      `## 状态

2026-10-09。用户确认名称为 **Agent Development Runtime / Agent Execution Runtime**。当前研发产物为 Agent、Skill、Plugin、Workflow、UI 与应用；灵玑 Hub 统一管理 Agent、Skill、Plugin、Workflow、GenUI 等类别。能力转化引擎归开发运行时，平台内 Agent 基于灵玑 OS Harness 构建，实际运行和调试均由执行运行时承载。

此为设计决策。组件格式、Harness 扩展点及具体调试协议仍待设计。配套两页 PPT 已更新为 [v25](../research/lingji-os-2026-10-08/pptx/灵玑OS-开发执行与灵玑Hub-v25.pptx)。当前产物定义见[开发运行时设计](2026-10-09-lingji-os-agentic-creation-design.md)。

` +
      d.slice(b);
    d = d.replace('右侧 Skill 评测及 Hub', '右侧产物评测及灵玑 Hub');
    d = d.replace(
      '产出可以是运行组件、资源资产、业务交付物或平台扩展。其研发 Agent 同样由执行运行时承载。下面四类是典型运行组件，不是产物范围的封闭枚举。',
      '当前产物为 Agent、Skill、Plugin、Workflow、UI 与应用。其研发 Agent 同样由执行运行时承载。'
    );
    d = d.replace('评测后发布到 Skill Hub', '评测后发布到灵玑 Hub');
    d = d.replace(
      '这些对象具有不同的加载与执行语义。',
      '| UI 与应用 | 开发 GenUI 界面、交互组件和应用组合 | 经 AtomUI、Agent-UI 与客户端消费，复用能力在灵玑 Hub 的 GenUI 等类别管理 |\n\n这些对象具有不同的加载与执行语义。'
    );
    d = d.replace(
      '| 技能服务 | 候选 Skill 管理、Skill 评测平台、Skill Hub 及其内部发现和应用服务接口 |',
      '| 产物评测与灵玑 Hub | 候选产物、按类型评测、Agent/Skill/Plugin/Workflow/GenUI 注册与发布、内部组件发现和应用组件服务接口 |'
    );
    d = d
      .replaceAll('Skill 评测与 Hub', '产物评测与灵玑 Hub')
      .replace('Skill Hub 中可安装的 Skill 包', '灵玑 Hub 中可安装的组件包');
    d = d
      .replace('C[候选 Skill]', 'C[候选产物]')
      .replace('E[Skill 评测平台]', 'E[产物评测平台]')
      .replace('H[Skill Hub]', 'H[灵玑 Hub]')
      .replace('提交 Skill 产物', '提交候选产物');
    d = d.replace(
      'Hub 保持内部技能发现与面向整个通用应用层的服务接口，执行中的技能调用由工具与技能服务承载。',
      '灵玑 Hub 提供内部组件发现和面向整个通用应用层的组件服务接口，包含 Agent、Skill、Plugin、Workflow、GenUI。各类型由对应的运行服务装载和消费。'
    );
    d = d.replace(
      '上面的发布链专指 Skill。Agent、Plugin、Workflow 经各自验证后进入组件注册与版本管理；不默认把所有开发产物都发布到 Skill Hub。开发侧发起各类验证，真实执行过程均复用执行运行时。',
      '上面的发布链覆盖当前组件类别。统一 Hub 提供公共注册、版本、可见范围和发布管理，各类型保留独立验证器、包格式与装载器。UI 与应用可以组合多类组件，GenUI 不等于完整应用。开发侧发起验证，真实执行过程复用执行运行时。'
    );
    d = d.replaceAll('右侧技能区域', '右侧 Hub 区域');
  }
  await fs.writeFile(path.join(dir, file), d);
}
