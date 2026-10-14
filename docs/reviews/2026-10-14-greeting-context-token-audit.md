# Greeting 输入上下文排查（2026-10-14）

结论：本次输入膨胀由全量工具定义和强制完成轮次叠加造成。生产调用账本与网关 Trace 均证明，Claude 两次请求输入 49,020 + 49,336 = 98,356 tokens，输出 29 + 93 = 122。不是把“你好”本身算成 9.8 万 tokens，也没有发现该数字的前端重复累计。

## 样本与边界

- [生产会话](https://platform.tlaic.ac.cn/session/01a13811-3a5d-769f-9289-49d2c2b6c811)；Claude 运行开始时间为北京时间 2026-10-14 09:41:08。
- 部署容器镜像：`keeco:master-92448d67`；两个运行均记录为 `legacy` 执行路径。
- 使用连接级 `default_transaction_read_only=on`、只读 repeatable-read 事务及语句超时查询既有事实。没有触发模型、写生产数据或修改服务。
- [只读脚本](../../.local/context-audit-20261014/audit-production.mjs)、[结构化证据](../../.local/context-audit-20261014/report.json)只保存结构、长度、工具名和计量元数据，不保存原始对话或凭据。
- 以下组件统计为运行时 JSON 字符或 UTF-8 字节，不是各组件精确 token 数。供应商仅提供请求总 tokens，未做真实供应商删减对照实验。

## 一轮输入的完整组成

Claude 第一次调用共有 79 个工具、2 段系统指令、9 条 transcript 消息。运行时模型输入总计 121,971 UTF-8 JSON 字节。

| 组成             |    字节 | 说明                                                     |
| ---------------- | ------: | -------------------------------------------------------- |
| 工具定义         | 116,305 | 79 个，95.35% 的输入字节；紧凑 JSON 为 99,393 字符       |
| 系统指令         |   2,692 | 执行规则及当前服务器时间；没有加载技能正文               |
| user 角色内容    |   1,614 | 包含个人记忆引用、记忆写入策略、历史用户输入和本次“你好” |
| 历史工具结果     |     484 | 一条 session.prompt 结果                                 |
| 历史工具调用参数 |     214 | session.prompt 调用                                      |
| assistant 内容   |     158 | 历史回复及一条空优化任务状态提示                         |
| 序列化与元数据   |     504 | 消息外层与字段开销                                       |

9 条消息按顺序：个人记忆引用、记忆写入策略、历史 hi、历史 session.prompt 调用、该工具结果、历史回复、历史“你好”、历史优化状态提示、本次“你好”。

个人记忆 contributor 原始材料 742 字符、写入策略 91 字符；包装后的消息正文分别 980 和 270 字符。任务延续、工作状态、Office 资源、交心、项目上下文和项目工作区这 6 个 contributor 在本次首次 Claude 请求中均为空。context.pack 的引用和 measurement 属于账本校验/诊断元数据，不应再作为一份模型消息重复计入。

追踪字段 skillCount=2 来自 instructions.length，实际为执行规则和时间两段；这个字段名不能用于判断加载了多少技能。对应 [tracing.ts](../../packages/model-gateway/src/tracing.ts:159)。

## 为什么调用两次

| 调用           | 输入 tokens | 输出 tokens |  网关耗时 | 作用                                                   |
| -------------- | ----------: | ----------: | --------: | ------------------------------------------------------ |
| Claude 第 1 次 |      49,020 |          29 | 10,397 ms | 已返回 22 字符的问候正文，无工具调用                   |
| Claude 第 2 次 |      49,336 |          93 | 12,693 ms | 运行器插入 969 字符完成检查点后，模型调用 agent.finish |
| 合计           |      98,356 |         122 | 23,090 ms | 对应截图约 24 秒                                       |

[service.ts](../../packages/agent-runtime/src/service.ts:883)在绑定中有 agent.finish 时设置 requireCompletion；[driver.ts](../../packages/agent-runtime/src/domain/driver.ts:215)让无工具的最终文本再次进入模型阶段，插入完成检查点。整个工具集合随第二次请求再次发送，第二次输入占本轮总输入 50.16%。这只描述本样本的重复轮次成本，不承诺后续改动后每个任务都节省一半。

前一轮 DeepSeek 同样携带 79 个工具，三次模型输入为 31,814 / 32,614 / 32,844，合计 97,272，输出合计 631，也与截图一致。其流程额外包含一次 session.prompt，再回复，再经完成检查点调用 agent.finish。不是 Claude 单一模型造成的问题。

## 工具为什么全量出现

通用会话准备执行时默认使用 nativeTools，见 [session-run-port.ts](../../packages/execution-plane/src/session-run-port.ts:577)；[service.ts](../../packages/agent-runtime/src/service.ts:1642)对选中的能力逐个构造完整工具描述和参数 schema。当前代码的选择以可用/绑定能力为主，本样本没有在问候轮次按需隐藏开发、评测、Office、项目 Git 等完整定义。

最大单项：session.office 12,216 字符、session.surface.publish 8,245、agent_creator_create 4,308、skill_creator_create 3,804。创建/优化工具共 22 项、37,779 字符，加技能管理评测 16 项、8,563 字符，合计 46,342 字符，约占工具定义字符量 46.6%。这是结构体积，不是精确 token 比例；工具出现在 schema 中也不代表执行时可以绕过权限。

## 缓存和展示

- 第一次 Claude 回执：总输入 49,020，缓存写入 49,009，缓存读取 0。
- 第二次 Claude 回执：总输入 49,336，缓存写入 2,572，缓存读取 46,397。
- 因此 98,356 是包含缓存的逻辑输入总量，不能全部按未缓存输入单价计算。
- 同批网关 Trace 的缓存列仍为 0，与调用结果缓存明细不一致，应修复追踪投影。这里未计算实际账单金额。
- [LiveActivity.tsx](../../src/client/app/session/LiveActivity.tsx:106)按该轮 runIds 累加模型调用 usage；本样本合计正确，但 UI 未同时说明调用次数和缓存构成。
- 上游请求预算追踪为 count-unavailable / unknown，没有有效的发送前 tokenizer 计数；账本的保守 estimatedInputTokens 不是实际计费 token。

## 建议修复顺序

1. 支持普通纯文本回复直接结束的通用运行规则；存在未完成计划、未结算工具或必须验证的任务时继续约束完成，避免按“你好”关键词硬编码绕过。
2. 将工具发现与完整 schema 加载分离；按任务需要加载工具组，保留发现入口，后端继续校验版本绑定、权限和撤销。无需每条问候都带开发/评测/Office 全量定义。
3. 用量明细展示模型调用次数、逐次输入、缓存读写、组件体积；修正 skillCount 命名与 Trace 缓存传播。
4. 隔离测试覆盖问候单轮、需要工具/计划的任务不可提前结束、工具可发现且加载不扩权；再评估真实模型质量及总成本。历史事实保留，不以删除记忆或盲目截断历史替代修复。

以上为修改前的生产事实。后续已在工作区实现工具按需发现与普通回复直接结束，依据、边界和验证结果见[处理流程与实现说明](../plans/2026-10-14-tool-discovery-completion-design.md)，尚未发布生产。

## 79 个工具清单

### 会话与文档（13 个）

| 工具                      | 定义字符数 |
| ------------------------- | ---------: |
| `session.office`          |     12,216 |
| `session.surface.publish` |      8,245 |
| `session.prompt`          |      1,370 |
| `session.model.media`     |      1,326 |
| `session.evidence.read`   |      1,108 |
| `session.model.embed`     |        996 |
| `session.attachment.read` |        971 |
| `session.title`           |        765 |
| `session.delegate`        |        609 |
| `session.resource.read`   |        579 |
| `session.resource.link`   |        570 |
| `session.question`        |        533 |
| `session.delegations`     |        287 |

### 智能体创建（7 个）

| 工具                                | 定义字符数 |
| ----------------------------------- | ---------: |
| `agent_creator_create`              |      4,308 |
| `agent_creator_record_requirements` |      1,962 |
| `agent_creator_revise`              |      1,552 |
| `agent_creator_prepare_publication` |      1,545 |
| `agent_creator_read`                |      1,307 |
| `agent_creator_test`                |      1,257 |
| `agent_creator_catalog`             |        937 |

### 技能创建（7 个）

| 工具                                | 定义字符数 |
| ----------------------------------- | ---------: |
| `skill_creator_create`              |      3,804 |
| `skill_creator_record_requirements` |      1,961 |
| `skill_creator_revise`              |      1,551 |
| `skill_creator_prepare_publication` |      1,544 |
| `skill_creator_read`                |      1,306 |
| `skill_creator_test`                |      1,256 |
| `skill_creator_catalog`             |        933 |

### 自动化（3 个）

| 工具                 | 定义字符数 |
| -------------------- | ---------: |
| `automation.create`  |      3,016 |
| `automation.list`    |        917 |
| `automation.catalog` |        912 |

### 技能管理与评测（16 个）

| 工具                                   | 定义字符数 |
| -------------------------------------- | ---------: |
| `skills-admin.create_evaluation_suite` |      2,433 |
| `skills-admin.optimize_skill`          |        725 |
| `skills-admin.create_candidate`        |        554 |
| `skills-admin.save_skill_draft`        |        536 |
| `skills-admin.evaluate_candidate`      |        526 |
| `skills-admin.update_skill`            |        441 |
| `skills-admin.create_skill`            |        436 |
| `skills-admin.request_skill_upgrade`   |        368 |
| `skills-admin.list_evaluation_reports` |        340 |
| `skills-admin.get_candidate`           |        329 |
| `skills-admin.get_evaluation_suite`    |        327 |
| `skills-admin.get_optimization_report` |        327 |
| `skills-admin.get_skill_revision`      |        317 |
| `skills-admin.get_skill`               |        312 |
| `skills-admin.list_skills`             |        296 |
| `skills-admin.get_skill_draft`         |        296 |

### 智能体优化（4 个）

| 工具                                 | 定义字符数 |
| ------------------------------------ | ---------: |
| `agent_optimize_configure`           |      2,279 |
| `agent_optimize_record_requirements` |      1,927 |
| `agent_optimize_read`                |      1,119 |
| `agent_optimize_catalog`             |        955 |

### 技能优化（4 个）

| 工具                                 | 定义字符数 |
| ------------------------------------ | ---------: |
| `skill_optimize_configure`           |      2,278 |
| `skill_optimize_record_requirements` |      1,926 |
| `skill_optimize_read`                |      1,118 |
| `skill_optimize_catalog`             |        954 |

### 记忆（2 个）

| 工具           | 定义字符数 |
| -------------- | ---------: |
| `memory.write` |      1,782 |
| `memory.read`  |        454 |

### 意图建议（1 个）

| 工具             | 定义字符数 |
| ---------------- | ---------: |
| `intent.suggest` |      1,676 |

### 执行控制（4 个）

| 工具                 | 定义字符数 |
| -------------------- | ---------: |
| `agent.finish`       |      1,543 |
| `agent.plan`         |      1,532 |
| `agent.result`       |      1,235 |
| `agent.capabilities` |        231 |

### 项目与文件（13 个）

| 工具                      | 定义字符数 |
| ------------------------- | ---------: |
| `project.process.run`     |        971 |
| `project.files.edit`      |        812 |
| `project.files.write`     |        676 |
| `project.files.read`      |        656 |
| `project.git.commit`      |        594 |
| `project.material.read`   |        561 |
| `project.files.remove`    |        542 |
| `project.files.search`    |        539 |
| `project.sessions.search` |        534 |
| `project.files.list`      |        450 |
| `project.git.diff`        |        429 |
| `project.git.status`      |        413 |
| `project.git.log`         |        401 |

### 交互界面（2 个）

| 工具            | 定义字符数 |
| --------------- | ---------: |
| `genui.publish` |        915 |
| `genui.catalog` |        340 |

### 联网（2 个）

| 工具         | 定义字符数 |
| ------------ | ---------: |
| `web.fetch`  |        522 |
| `web.search` |        380 |

### 技能读取（1 个）

| 工具         | 定义字符数 |
| ------------ | ---------: |
| `skill.read` |        363 |
