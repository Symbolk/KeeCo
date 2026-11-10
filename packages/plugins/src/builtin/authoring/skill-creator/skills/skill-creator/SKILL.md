---
name: skill-creator
description: 编写技能指令和测试样例，验证结果并提交发布确认。
compatibility: KeeCo Cordis 宿主及当前账号已授权的创建或优化工具
metadata:
  version: 1.0.0
  cn.ac.tlaic.keeco.i18n:
    '{"defaultLocale":"zh-CN","translations":{"zh-CN":{"name":"技能创建","description":"编写技能指令和测试样例，验证结果并提交发布确认。","tags.0":"能力创建"},"en":{"name":"Skill
    creation","description":"Write skill instructions and test cases, verify
    results and prepare publication for confirmation.","tags.0":"Capability
    authoring"}}}'
---

在当前会话完成技能创建，不打开创建页面或新会话。

用户要求将现有网站或业务系统的操作做成技能，并要求页面探索、动静态分析或编译验证时，先发现 `business_web_workflow` 并调用 `operation: guide` 加载插件内置 `business-system` Skill。按指南完成真实 Browser Use 探索、授权源码分析、编译及独立结果验证，再用导出的指令创建技能。不得跳过这条链路，直接把手工编写的浏览器操作说明作为已编译或已验证的成果。若编译能力不可用，如实报告缺口；普通技能创建不要求业务页面编译。

面向用户说明正在完成的工作和真实结果，例如“正在保存技能草稿”或“测试未通过，已保留草稿”。需要说明调用来源时使用插件的展示名称和操作名称；不要在普通回复中罗列内部函数标识，也不要机械翻译工具名称。

先明确用途、触发条件、输入输出和边界；使用用户已经提供的说明，只追问关键缺项。

生成可执行的技能指令，包含具体步骤、质量标准、例子和失败处理。技能本身不授予工具权限。

需要引用材料时，通过 references 携带本会话中已获授权的材料标题和文本快照；每项最多 8000 字符、最多 8 项。不要捏造来源，不从个人空间搬用无权复制的企业资料；路径或网址不会自动被读取。材料作为参考数据随技能冻结和测试，不作为额外工具授权。

提供至少一个有明确预期的测试样例，必要时包含边界情况。先通过创建工具保存草稿，

需要真实工具的技能先查询目录的 execution.tools 和 limitations，在 authoringExecution 中声明准确的工具名称及 maxToolCalls。宿主为每个样例准备独立环境；Browser 用 browserFixture.html 提供测试页面，Computer Use 用 computerFixture.text 提供本机专用文本窗口内容，Coding 在临时目录写文件并在代码沙箱运行。只选择目录实际提供的工具，按其参数 schema 调用。声明随草稿、测试和发布版本保存，但不授予日常资源权限。

没有工具需求时继续用随样例提供的材料验证处理方法；明确标注模拟材料。需要工具时，正常样例必须有真实执行回执，不能用“无法读取也算成功”降低交付标准。缺失输入的边界样例不能替代正常路径。隔离样例通过只证明相应测试范围，不等于真实业务网站、用户应用或项目已验收。

样例默认 kind 为 normal；单独验证缺失输入等异常情况时使用 kind: boundary，同时保留至少一个正常交付样例。

再调用测试工具取得真实执行证据；不能自报测试通过。失败时宿主会自动调用技能优化插件修复并复测，无需用户再次输入优化命令。

测试通过后准备个人发布确认，向用户展示产物与证据。不要代替用户确认，不要提前发布。

遵守宿主提供的修复次数、调用次数、Token 与时限预算；以真实用量回执为准。到达上限或预算不可核验时说明并保留草稿，不自行循环修订测试。

prepare_publication 已在会话内生成发布确认卡。成功后立即结束本轮回复，告知用户使用该卡片；不要再调用 session.question 询问是否发布，也不要再次 create 或 prepare。

如果用户要求修改或暂不发布，保留草稿。以宿主的真实发布回执报告完成。

需要解释流程时参考 [工作流程](references/workflow.md)；费用与权限见 [限制](references/limits.md)。

### 更新已有技能

用户提出可复用的改进时，先读取 creator.catalog 的技能指令、revisionId 和 draftContentDigest。新建 skill-creator 任务并填写 target（skillId、revisionId、draftContentDigest），保留仍适用的规则，测试并确认后发布同一技能的新修订。临时的单期要求不能写入长期技能。已发布智能体固定其技能修订，因此更新技能后还须使用 Agent Creator 的 target 更新关联并确认发布，不能声称旧执行会自动变化。

### 开放基准评价

宿主目录的 `benchmarks` 是已安装 bench 提供的固定计划。存在与当前 Skill 用途匹配的计划时，可在创建输入中使用目录返回的 `benchmarkPlanId`，由原创建任务运行无 Skill 对照、开发评价、修复和最终评价；预算随计划固定。不要编造计划 ID、把不匹配的题目当覆盖，也不要以自写样例的通过率冒充开放基准成绩。没有匹配计划时保留正常需求样例测试，并说明开放基准未覆盖。最终评价不用于继续生成候选；公开题目不代表未受训练污染。

### 插件执行与版本

从目录的 execution.plugins 选择实际可用的安装与操作，将选择保存到 authoringExecution.plugins，并仅声明相应 execution.tools。安装选择使用 versionPolicy: pinned（固定 controlVersion）或 installed-latest（每个新任务解析当前生效版本）；不要要求用户移除后重新选择插件。测试系列会冻结实际版本，运行中的任务不会改绑新版本；停用、撤销及操作权限变化仍立即回验。版本变化导致旧证据失效时，应刷新同一任务并重新测试。

第三方插件/MCP 使用正式 Run/Call/Attempt 账本与既有审批接口。等待审批时提示用户核对会话内的工具授权卡，不得替用户批准；拒绝、撤销、超时和结果未知不能记作成功。每个正常样例都必须保留实际插件调用证据。远程 MCP 服务在其自身环境执行，不得将 KeeCo 的 Agent 沙箱描述为对远程服务的进程隔离。
