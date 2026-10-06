# Session / Harness 完成情况复核

复核时间：2026-10-01 22:34—22:40，Asia/Shanghai。工作区仍有其他研发任务持续写入，以下是本次读取时点的结论。

范围：对照 `docs/plans/2026-10-01-session-harness-skill-hub-execution-handoff.md`，核对当前源码、邻接community源码、已有测试日志、验收矩阵和演练材料。本次未修改业务代码，未重新运行测试/构建/迁移，也未验证生产部署。本文件是审查证据，不替代 `KEECO-RUNTIME-STATUS.md` 状态总账。

## 结论

已经从“代码与用例准备”进入统一集成验证，新增了相当多实现，并有真实检查和演练证据。但尚未达到“全部未完成项关闭 / Session及Harness完整可交付”。三个重要断点仍存在：默认会话中途steer未实际生效、Skill Hub包协议对接不一致、reviewer回答无法自然续行原任务。

当前验收记录还存在把“拒绝反馈正常”记作“功能完成”、把HTTP读取耗时记作界面首屏耗时、把较早全量绿基线用于解释后续改动的问题。不能用测试总数或文档通过比例代替产品完成率。

## 已确认的进展

| 领域              | 当前证据与判定                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Session主线与桌面 | 中性Session、共享提交、事件时间线、按需面板已有实现；默认会话问答、工具、审批/回答和委托汇合有演练记录，仍使用声明的fixture模型           |
| 多智能体入口      | `session-agent-fanout.test.ts`及准入/委托/API-worker接线已落地，不再整体拒绝多选；完整业务入口验收仍待补                                  |
| 动态界面          | 生产handler已覆盖分支采纳、资源重绑、文档修改、产物验证和交付决定；新增草稿恢复与用例                                                     |
| 附件              | 内容/解析摘要钉定、文本窗口分页和前端读取面板已有实现；真实多模态采用证据仍未全量签收                                                     |
| Skill Hub         | client、PG store、获取服务、API、前端发现/安装抽屉、使用事实和0184/0185迁移已存在；不能据此认定真实community安装已通                      |
| Hermes研究        | `runtime/hermes-reference-lock.json`已增加固定commit与来源映射；这属于来源/设计证据，不等于新增能力全部通过                               |
| 旧概念退役        | 抽查API/CLI/execution-plane生产依赖声明未见`@keeco/collaboration`；旧包和历史适配仍存在，需按生产可达性判断，不能以字符串命中就认定仍双写 |
| 输入组件约束      | AgentInputComposer.tsx/css当前SHA256与交接基线完全一致；本次前端生产源码搜索未见crypto.randomUUID/uuidv4/uuidv7/nanoid命中                |

## 三项阻塞性缺口

### P1-01：默认Session的“补充当前任务”没有真正采用

证据：`runtime/UNIFIED-SESSION-VERIFICATION.md` §4.1 C格标为通过，但同一行记录是：运行期间接纳steer→deferred→原任务输出UNSTEERED→输入以target_settled拒绝。§4.2将其归为“架构边界，非缺陷”。

源码：`apps/api/src/app.ts:4890`只允许`executionKind === 'harness'`的Run进入steer投递；其他返回`not_bridge_run`。`packages/execution-plane/src/session-run-port.ts:386`先将steer交给延后采用链路。现有演练默认Session走legacy，因此此路径无法证明成功采用。

判定：拒绝/降级处理可以单独验收通过，但不能关闭“运行期间补充要求确实影响当前任务”目标。需要完成默认入口到可采用steer的实际执行形态，并从同一真实入口证明采用位置与结果变化。若依赖publication部署，当前应标“待该部署形态验证”，不能记成功。

此外，`scripts/us14/us14-fixture-model.mjs:95`的ORCHESTRATE场景只安排measure和consult两次工具调用，现有证据不足以证明隔离代码环境、yield和代码子调用链。应拆分“多工具串行”和“代码编排”验收。

### P1-02：Skill Hub仍存在真实community协议不兼容

证据链：

1. community `backend/src/routes/skillPublish.ts:91`设置`entryPath = skillDirectory(form.key)`；`backend/src/skillArtifacts.ts:122`在filesystem原样返回。它是包入口目录，例如`community.event-kit`。
2. KeeCo `packages/skills/src/hub-client.ts:393`直接把这个值作为entryPath传入获取服务，没有转换成目录内`SKILL.md`文件路径。
3. `packages/skills/src/hub-acquisition.ts:652`以该值精确查找ZIP文件条目，未找到文件即抛`hub_entry_invalid`。真实包里的入口是`community.event-kit/SKILL.md`。
4. `tests/skill-hub-acquisition.test.ts`与`tests/api-skill-hub.test.ts`使用的模拟响应却是`word-processor/SKILL.md`，绕过了实际协议差异。

还有第二层兼容问题：community打包顶层使用slug；KeeCo `packages/imports/src/standard/skill.ts:30`要求frontmatter.name等于目录名并满足标准技能名限制。community允许slug如`community.event-kit`、name如`community-event-kit`，因此仅补`/SKILL.md`仍不能保证导入。

判定：获取服务与UI代码已写，但真实对接不能签收。应显式区分远端包目录、入口文件路径、远端slug和技能标准name；保留原始digest，在受控导入适配层处理格式差异。增加直接来自当前community契约的fixture和真实域名验证，不只修改本地模拟格式。

### P1-03：审阅者回答后仍以回答人身份发起后续输入

源码：`packages/session/src/delegation.ts:1115`把`question.answeredById`写进onBehalfOf后调用`sessions.submit`。`packages/session/src/service.ts:272`按这个人检查`input.submit`，而`packages/session/src/domain.ts:174`的reviewer只有read/respond/delivery.approve权限。

结果：reviewer可以合法回答问题，但后续submit被403拒绝，followUpInputId留空，后续效果恢复仍重复同一权限失败。没有实现交接方案明确要求的“保留回答人provenance，使用原任务封存授权并重新验证后续行”。

判定：普通owner回答演练通过，不能覆盖reviewer场景。修复必须保持原授权上限，原主体撤权则明确停止/请求授权；不能给reviewer扩大发起任务权限来掩盖缺口。

## 验证证据的覆盖边界

### 已读取的真实日志

| 日志                                                  | 时间（北京时间） | 确认到的结果                                                        | 边界                                    |
| ----------------------------------------------------- | ---------------- | ------------------------------------------------------------------- | --------------------------------------- |
| `/tmp/us14-check-final3.log`                          | 10月1日03:22结束 | CHECK_EXIT3=0；后端4412通过/72跳过；客户端3258通过；构建/格式等完成 | 是早间基线，不包含当天后续全部改动      |
| `/tmp/us14-npm-test-full4.log`                        | 10月1日17:15结束 | 456文件通过/9跳过；4477用例通过/72跳过；SUITE_EXIT=0                | 后端全量轮，不是晚间UI改动后的全量check |
| `runtime/UNIFIED-SESSION-VERIFICATION.md`最新局部记录 | 晚间             | 审批投影/RunTree局部测试及人工在环演练有补充记录                    | 仍需最终冻结后按实际变化补完整检查      |

`session-advance.ts`和`RunTree.tsx`的当前修改时间分别为21:43和21:44，晚于上述全量基线。不能把早间check通过直接宣称为当前所有文件完整验证通过。72项skip也不能算pass，其中包含隔离执行等与目标相关的边界。

### 验收矩阵和实操覆盖尚未闭合

- 当前验收定义已扩为111条（原93+SH18）；验证记录§2仍只有93条，未逐条纳入SH验收结果。
- 本次按93行实际标记计数为：39通过、47部分、6未验收、1待定；与文中“34/50/8/1”的汇总不一致。这个计数只是文档标记，不是本次重新确认了39项通过。
- 一些通过项依据是测试文件头的编号区间，或标题与断言不一致。例如旧映射将“S03 API受理前后崩溃”关联到“主线忙时排队”的测试。需要按实际故障注入和断言逐条核验，而非按编号声明签收。
- 最新实操新增默认Session委托等待/汇合通过；已发布Agent和Workflow的六行仍标待执行。完整长程业务场景、真实模型与真实产物、多人审阅等不能由fixture路径替代。
- X05/X06双主机、PG HA及灾备仍未验收；这是明示环境边界，不能宣称系统高可用完备。

### X04“首屏22ms”的口径不成立

`scripts/us14/us14-bench.mjs:374`测量的是Session详情和events两个HTTP请求的完成耗时，没有浏览器、React渲染、布局、绘制或交互完成测量。它可以作为后端历史读取指标，不能作为真实页面首屏指标。重连指标也需区分读到事件与页面追赶完成。

### 迁移与发布证据需更新到当前版本

当前源码迁移已到0185；演练运行环境记录也写到0185。但单独的迁移演练证据证明的是0163→0168，部署前置一处仍写≥0170，文档环境表一处仍写0179。不能将旧前缀迁移演练等同整个当前版本的迁移/回退验证。应补0169—0185的历史数据、写保护与新增技能表/凭据验证，并统一部署说明。

## 后续关闭顺序

1. 修复真实Skill Hub格式适配和reviewer续行；完成默认Session的成功steer路径。
2. 将不成立的通过标记拆成“已有子能力通过/目标尚缺”；111条逐项映射到实际断言与证据。
3. 完成已发布Agent、Workflow、真实Skill Hub→安装→会话使用→产物→受控改进，以及复杂多方场景。
4. 补真实浏览器体验/性能和当前完整迁移集演练。
5. 代码稳定后统一收敛验证，保留相关skip/外部环境缺项，明确能交付的等级。

当前可表述为：**主要实现已经推进，部分默认会话流程和基础验证通过；仍有确定的功能缺口与端到端验收缺口，尚不能按完整目标签收。**
