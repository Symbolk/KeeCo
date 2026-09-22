# 模型参数配置档执行

> 后续增量已接通个人默认偏好及 thinking/speed 编译，并修复本批遗漏的原前端
> `protocolCapabilities[protocol].parameterProfile` 分层结构读取，见
> [默认偏好执行验证](2026-09-22-collaboration-default-execution.md)。下文保留本批
> 当时的验证范围，不据此推断完整编排、插件消费或页面验收已经完成。

本批把原目录 `protocolCapabilities.parameterProfile` 接入 Node 模型执行，
不代表完整默认偏好、编排模式、原页面或全系统迁移完成。

## 实际行为

- 原生 Run、协作 HTTP 和原 WS 的运行、输入追加及计划草稿接收
  `modelParameters` 和 `modelParameterProfileRevision`。参数经过执行绑定
  权威校验，不直接拼接用户请求到供应商，也不接受客户端提交配置档或授权快照。
- 配置档的 select/integer/toggle、默认值、值映射、body/header/query 目标和
  forced_tool_choice 兼容规则进入实际供应商请求。编译发生在各协议最终序列化
  之后，覆盖 openai.chat、openai.responses、anthropic.messages、
  gemini.generate_content 和 ark.chat。
- body 仅允许各协议明确列出的推理、速度等参数路径，不能改模型、提示词、工具
  或原型对象。header/query 禁止认证、密钥、Cookie、路由转发、HTTP 帧控制及
  控制字符注入。所有结构和取值有界；未知控制、缺配置档、非法值和缺映射不会
  被静默忽略。错误不包含配置值或凭据。
- 配置档摘要独立于既有模型路由摘要，覆盖规范化配置内容，包括默认值和兼容
  规则；同 revision 修改内容仍属于漂移。原无配置档的语义摘要保持不变。
  有效参数和配置档版本进入不可变执行绑定，计划同时保存精确引用，JSONB
  字段顺序不影响摘要。重复请求不更换已确认选择。
- 计划确认、续跑、派发及最后一次模型网关解析重新校验；配置档被删除、增加
  或修改不能让旧运行使用新默认值。网关在配额消耗前验证摘要与参数，供应商
  调用仍复用原凭据、授权、配额、计量和追踪链路。
- 外层原子接纳保存参数引用，API 关闭后独立 worker 恢复时继续使用同一参数。
  原协作读模型返回参数和配置档版本；等待输入时换参数在消息写入前拒绝。
- 参数计划预解析使用所选 Agent 的精确安装/发布引用，即使未显式选模型，也
  使用该 Agent 发布的模型而不是用户默认模型。多个参与者需要一致的全局模型
  引用才能消费当前全局参数选择；逐分支不同模型的独立参数配置仍需后续编译器
  支持，当前不静默覆盖某个 Agent 的发布模型。

## 证据

- `tests/model-parameters.test.ts`：各协议目标、默认/显式选择、整数边界、toggle、
  强制工具规则及 auto 区分、源数据不变、危险目标/控制字符、未知控制、版本
  漂移、缺映射、结构限制、内容摘要与字段顺序。
- `tests/model-adapters.test.ts`：五种协议分别向本地 HTTP 服务器发送真实请求，
  检查原生 body、header、query、提示词与原认证头。
- `tests/dispatch-model-client.test.ts`：最后解析时拒绝同版本配置变更、旧的未
  固定配置档调用和未知参数；拒绝时请求数与配额计数不增加。
- `tests/execution-binding-authority.test.ts`：默认快照、显式参数到实际 invocation、
  续跑不能换值、配置档修改/删除在派发前拒绝。
- `tests/model-selection-execution.pg.test.ts`：独立 PostgreSQL schema、真实注册
  Cookie、私有模型目录、原生/协作 HTTP 与认证 WS。检查 high/medium 实际请求、
  原界面读回、无效值和幂等冲突、同 revision 修改时计划拒绝、外层提交后丢失
  应答并重建 worker 后仍按原参数执行一次，以及四条实际用量/追踪记录。
- `tests/collaboration-ws-p06.test.ts` 增加畸形参数、非标准控制名和非法版本字段
  的零副作用拒绝。原前端仅做只读契约核对，没有修改。

供应商均为本地协议夹具，不声称商业供应商接受全部参数组合，也不将这批测试
算作原浏览器页面旅程验收。配置档安全校验发生在执行准入/调用边界；模型目录
写入时的完整配置治理仍需接续。MaaS 原生透传入口不在这批 Agent ModelClient
参数编译接线范围内。

## 升级与剩余工作

本批复用现有执行绑定 JSON 和 0101 外层模型引用，无新增数据库迁移。必须整体
升级同一接纳链路的 API/worker；旧进程不理解这些参数，不能混跑新的参数任务。
旧绑定若遇到后来增加的配置档会拒绝；旧记录不回填虚构的参数证明。

尚未完成 collaboration_defaults 的完整继承、thinking/speed 到参数控制的编译、
编排模式执行器、计划插件/附件/知识消费、完整发布 instructions/guardrails、
原页面结果导航及 S4 数据/字节/凭据对账与切换。完整迁移目标保持开放，台账不因
本批通过而提升 accepted。未提交、未发布、未切换生产。

## 检查记录

首轮三文件 39 项通过；扩展协议、绑定及生产参数回归后七文件 203 项通过，
日志 `/tmp/keeco-parameters-focused1.log`、`/tmp/keeco-parameters-focused2.log`。
独立类型检查发现新增测试夹具错误字段，首轮完整检查发现用于拒绝控制字符的
正则触发 lint，第二轮完整检查发现该测试夹具缺必填 toolCalls；均已修正，
不把这些失败命令记为成功。最终完整检查结果另记。

随后复核补齐参数计划的 Agent 发布模型预解析。使用真实执行权威的回归让用户
默认模型 A 不含配置档、所选 Agent 发布模型 B 含配置档，验证计划固定 B、确认
成功且实际模型 invocation 携带 B/high。相关四文件 156 项通过，日志
`/tmp/keeco-parameters-plan-regression.log`。全库类型复验通过，日志
`/tmp/keeco-parameters-types-final.log`。

期间共享工作区新增图执行数据层，构建发现它将契约 `firstMatch` 拼为
`first-match`。按 `packages/contracts/src/graph-definition.ts` 的现有枚举修正
比较值，未更改其余图实现；图运行能力不计为本参数批次已验收成果。

第三次完整 `npm run check` 的 lint、类型检查通过，后端 279 文件 / 3191 项
通过、1 项失败、另 2 文件 / 26 项跳过，命令退出 1。失败为后补的 Agent
参数计划回归，执行窗口与计划预解析修正重叠；不将该完整命令记为成功，日志
`/tmp/keeco-parameters-check3.log`。

最终重新按顺序执行 lint、全库类型、十文件相关回归、原前端测试、完整构建和
格式检查。lint/架构守卫和类型通过；**相关回归 271 项全部通过**，覆盖最终的
Agent 参数计划、生产 API/worker、旧 Skill 接线、WS、协议适配及台账；原前端
**390 文件 / 2984 项全部通过**；完整构建通过。保留前端四项既有 any 警告和
jsdom/CSS、eval、构建体积告警。

该顺序复验最后仅台账 JSON 的数组折行格式失败；按 Prettier 机械整理，保留
全部状态、历史证据和字段内容，然后重新校验。原前端三个契约文件只读检查及
台账只读检查通过，台账仍为 536 项（440 partial、95 implemented-unverified、
1 explicitly-unsupported、0 accepted）。静态定位更新不等于业务验收升级。

最后格式复验又发现共享工作区新加入的 `tests/graph-node-data.test.ts` 需要
排版；仅做机械格式化。最终全库格式、全库类型均通过，日志分别为
`/tmp/keeco-parameters-format-last.log`、`/tmp/keeco-parameters-types-last.log`。
上述枚举比较的图数据层相关测试 10 项通过
（`/tmp/keeco-parameters-shared-graph.log`），不扩展为完整图运行验收。
`git diff --check` 与原前端只读基线检查通过。最终结论采用全量命令的真实失败
记录加修正后的分项复验，不声称最后一次完整 `npm run check` 退出 0。
