# Harness—Session 完整性与验收映射

日期：2026-09-29。全部 HC 项为**目标场景，待整合/验证**；不声称所有底层机制都未实现，不把历史通过数迁入本矩阵。上位：[全系统设计](../docs/plans/2026-09-29-harness-session-system-design.md)、[Harness 契约](HARNESS-EXECUTION-CONTRACTS.md)。与已有 93 条 US-* 场景互补，不取代它们。

Session 动态内容新增 SC01—SC08（原85条加8条，共93条），同时补强 HC09/10/19/20/21/23/24 的系统覆盖；HC编号不增加，新增断言仍见唯一 Session 验收矩阵。

## 1. 一致的证据口径

每条 HC 记录：当前代码/摘要、已有机制及差异、主 US 工作包、真实入口、主体/租户、输入与内容 pin、正向结果、故障/竞争结果、持久证据、界面证据、运行环境、未覆盖边界。代码完成、自动化通过、真实提供方通过、进程 HA 和基础设施 HA 分别登记在 KEECO-RUNTIME-STATUS.md。

现有 Cordis 审查 A01—A05 作为复核清单：源码已经出现的 installationServices、assistant input execution_binding、native/version、observer 等优先合并；不能重复实现，也不能仅因这些符号存在就关闭缺口。本轮不启动旧研发线程或服务。

## 2. 系统完整性矩阵

| ID   | 范围 / 主要所有者                          | 正向与故障必须覆盖                                                                                   | 用户或运维结果                                   | US映射 / 原断言                     |
| ---- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------- |
| HC01 | Profile/内容闭包；harness/profile/packages | 同配置确定编译；preview/load一致；未知schema、越界路径、缺依赖、信任撤销拒绝；不执行普通导入脚本     | 可定位诊断，无半挂载                             | US01/05；P03/P04                    |
| HC02 | 贡献与消费；Cordis/业务adapter             | 工具、观察者、系统模型/context等声明有消费者；无工具观察者仍在管理目录；未知贡献不假ready            | 可用能力与管理状态准确                           | US05/11；P01/P08                    |
| HC03 | 安装标准服务；bootstrap/model-gateway      | default/installation/candidate/冷启动都有受控服务；跨租户请求拒绝；候选失败释放不伤旧代次            | 工具能使用已授权模型，无凭据泄漏                 | US05；P03/P07、DC10                 |
| HC04 | 选择与绑定；Session admission              | 默认Session、发布Agent、Workflow分别选择工具子集并封存；队列恢复原绑定；目录全部工具不自动授权       | 新插件真实可用，既有任务范围不漂移               | US03/05/11；P01/P09                 |
| HC05 | prepared capability；tools/capabilities    | 审批期间同名换定义/改output/卸载；旧调用使用原实现或明确失效；撤权仍拒绝                             | 审批、执行和展示一致                             | US05；DC01                          |
| HC06 | 模型适配与流；models/gateway               | 文本、多工具、usage、公开摘要、finish；非法参数、半截调用、重复终局、异常EOF                         | 部分输出保留，无假完成或未完成参数执行           | US04/05/06；E03/E04、DC08           |
| HC07 | 嵌套模型；native-tool-bridge/governance    | 工具内模型Call关联父Call；主体/模型范围正确；hook/observer无Run拒绝；取消传播                        | 一条调用树、一份正确计量，无隐式越权             | US05/07；P07、DC06                  |
| HC08 | 重试/费用；agent-runtime/model-gateway     | SDK/Harness/driver不乘法重试；always受总预算；缺usage保守预留；并发子预算、重复receipt结算           | 不无限消耗额度，等待原因明确                     | US04/05；R10/G04                    |
| HC09 | Context/技能/知识记忆；context/adapters    | 输入引用、技能digest、检索ACL、确定工具顺序、压缩边界；撤权/纠错/删除后缓存失效                      | 长程约束保留，追踪有来源                         | US06/08；E02/G03、DC07              |
| HC10 | 输入与采用；session/runs/agent             | followup/steer/context、claim后失败/取消、收尾竞争、ACK丢失；不用idle推断processed                   | 一次发送、补充确实生效                           | US03/10；S03/S06/S09/S11、DC02/DC05 |
| HC11 | 持久等待；interaction/driver               | 结果先到、wait先到、重复回答、owner退出、deadline、stop后结果；局部依赖继续；审批不默认同意          | 等待可恢复、不丢唤醒                             | US04/07/10；R09/R11、DC03           |
| HC12 | 公平调度/资源；scheduler/store             | 跨租户公平、主槽排他、安全并行、写冲突、unknown资源锁、后台维护让位                                  | 长任务不拖死全部会话                             | US04/05；R01/R10                    |
| HC13 | 隔离代码/环境；execution adapters          | 路径/网络/进程权限、输出截断、yield/停止、cell丢失、子调用unknown；不支持隔离时拒绝                  | 丢进程不盲重跑                                   | US05/07；W04、DC06                  |
| HC14 | Graph/委托；graph/child-run                | IR确定性、节点恢复、fanout限额、权限/预算继承、结果过期、父停子停                                    | 子任务回主线，不抢写历史                         | US07；W01—W04/B09                   |
| HC15 | 效果结算；Run/Call/Attempt                 | 写成功丢receipt、错误output schema、晚到取消、补偿；对账证明后才新派发                               | 不重复交付，结果与错误可解释                     | US04/09；R06/R07/R08、DC08          |
| HC16 | 恢复/HA；store/worker                      | prepare/stream/dispatch/wait/settle各阶段退出；失租拒写、旧内容缺失、DB故障；备份恢复独立演练        | 同一Session恢复；明确degraded                    | US04/12/14；R01—R12/X01—X06         |
| HC17 | 原生升级/回滚；plugin-platform             | 同installationId版本变化、依赖/配置兼容、候选失败、提交后退出、历史被撤销、旧Run策略                 | desired/effective明确，业务效果不被回滚抹掉      | US05/12；P03—P09                    |
| HC18 | scope/owner/cleanup；host/scopes/lifecycle | unload与调用竞争、hook挂起/抛错、signal替换、释放失败、旧owner释放新资源                             | 先关准入再排空，有残留诊断与清理                 | US05；R08、DC10                     |
| HC19 | 事件与UI；outbox/projection/reducer        | 快照/tail竞态、重复/乱序、未知schema、ACL变化、慢消费者、调用子树、突发token                         | 原位更新、重连无重播、阅读焦点保持               | US06/10；E01—E08、DC04              |
| HC20 | Session成员/委托/审阅；session/identity    | 邀请受限历史、撤权、多输入主体、委托隔离、文档冲突；原Collaboration聚合/包/outer-run和双成员镜像退役 | 无旧协作根前置，不换模式，不暴露旧私聊或静默覆盖 | US08/09/10/11；B01—B04/B09/B10/M06  |
| HC21 | 产物/GenUI/交付；artifacts/document        | staging失败、对象缺失、baseVersion冲突、surface旧action、manifest变化、部分交付                      | 真下载、版本一致、失败不抹掉成功部分             | US09/10；W05/W06/B03—B08            |
| HC22 | 全入口/迁移；session/adapters              | 桌面/渠道/自动化/CLI/ACP/A2A归一，触发重放、身份碰撞、旧writer残留、未知历史                         | 同一目录与控制，无legacy fallback                | US11/12；M01—M06                    |
| HC23 | 运维/保留；monitor/storage/governance      | 分阶段延迟/usage/unknown/cleanup；日志脱敏；GC保留活跃pin；检索缓存撤销；debug重放零真实调用         | 可解释慢/贵/卡住，维护不破坏恢复                 | US05/06/12/14；G03/G04/R08          |
| HC24 | 完整用户闭环；整合负责人                   | 下列四条执行链与三种业务入口真实接入；含停止/重连/产物/升级；不手工拼最终调用当入口验收              | 约定范围内可用性与体验有证据                     | US10—US14；DC09/B01/B08/X01—X06     |

表中简写指 `UNIFIED-SESSION-ACCEPTANCE.md` 的 US-* 条目；HC 编号不与旧 C/K/P/F 编号混用。

## 3. HC24 的交叉覆盖

四种执行链：纯问答；原生工具读取并生成真实产物；隔离代码编排多个工具并中途 steer；Graph/子 Agent 等待后汇合。三种业务入口：默认 Session、已发布 Agent、Workflow。它们不要求相同的用户表单，但调用必须进入同一治理/账本。

| 入口        | 必需端到端覆盖                                                         | 不可替代它的证据              |
| ----------- | ---------------------------------------------------------------------- | ----------------------------- |
| 默认Session | 真实登录→选模型/已安装工具→一次发送→模型/工具→追踪→结果/产物→追问/重连 | 直接构造PluginExecutionTarget |
| 发布Agent   | 配置选能力→发布固定版本→启动→工具内模型消费→取消/恢复                  | 默认Session能调用同工具       |
| Workflow    | 保存/编译/发布图→节点绑定→等待/审批→恢复→产物                          | 孤立工具或纯IR单测            |

新插件样本至少包括：非文本纯工具、使用治理模型的工具、没有工具的运行观察贡献。使用可控模型端点可以建立自动化证据，但必须标识提供方，另列真实提供方验证；不能在产品中冒充模型结果。

## 4. 故障注入与可检查不变量

- 每个崩溃点检查身份/输入/intent事务完整性；无双root/双有效fence，无已移除队列输入执行。
- 调用检查实际body与schema digest、参数、权限、provider、owner一致；SDK重试也计入attempt/预算。
- 外部unknown检查冲突资源被阻断、对账前无第二次写入、已成功交付不重发。
- 等待检查结果和注册任一顺序均可被发现；重复通知只一次消费，停止epoch后无自动复活。
- 恢复与UI检查数据库证据/事件游标/产物字节，不仅检查页面最终成功文字。
- 多进程要求不同PID/incarnation和真实进程退出；两个对象或Promise不足以证明接管。
- 性能记录机器、网络、DB距离、模型类别、历史量、并发数；本地处理延迟与供应商等待分开。

## 5. 关闭与延期

HC 每项由对应 US 负责人提交证据，整合负责人检查跨层链路，状态只写总账。单进程功能通过不关闭 HC16 的多进程/灾备部分；缺必要隔离环境时不能关闭 HC13，只可明确拒绝该能力。设计完备不等于这些断言已经通过。

任意第三方动态前端脚本、跨租户共享会话、自研 CRDT、自动执行任意不可信原生插件、跨区域 active-active 均不属默认承诺；它们的延期不削弱本矩阵已列出的必需业务路径。原型和截图不代替真实执行证据。
