> 2026-09-29 CR01—CR07 修复与统一验证结果见 [修复交付记录](KEECO-RUNTIME-REPAIR-20260929.md)。最终整批修复及回归 17 套件、80 条通过；完整后端按最后执行结果仍有 7 条助手会话失败。CR01—CR05 的本轮缺陷已验证；CR06 必需交互路径已补，但完整 P14/F06/B08 与全 V/A/S 覆盖仍部分完成。旧 P16 文件级 PASS 不作为全规格验收依据。新迁移尚未在业务库部署。

# KeeCo Runtime 统一验证规格

> 2026-09-28 重写。本文定义未来统一验证要求。（2026-09-29 更新：P16 统一验证已执行——§7 映射 41/41 通过，留红与噪音见 [状态总账](KEECO-RUNTIME-STATUS.md) §11；本行原文保留为历史事实。）
> 先完成 [主规格](KEECO-RUNTIME-HANDOFF.md) 的核心和业务，再统一测试。开发期间不运行测试、构建、类型检查、lint、服务、探针或数据库迁移。
> V01—V100 延续能力/可靠性场景编号，部分规格已经重新定义；历史同名测试通过不能直接继承到当前版本。

## 1. 验证环境和证据

- 冻结源码、根锁文件、数据库迁移、配置、fixture、发布产物内容身份，并保存可恢复快照；单独 Git HEAD 或路径数量不足。
- 使用隔离 PostgreSQL、实际生产 Session adapter、双 API/Worker 进程和本地模型 HTTP/SSE fixture；不连接真实用户数据库或真实付费模型。
- 生产与测试装配差异必须列明；MemorySessionPersistence/MemoryRunLedger 只证明局部契约，不能证明持久恢复或跨进程排他。
- 开发已编写的用例可保留并调整到本地契约。优先保留原行为断言，不为“自有”而删改 Profile、工具控制动作等有用语义。
- 每条记录规格版本、生产入口、用例/关键断言、故障窗口、运行命令/日志、通过/失败/跳过、实际覆盖与限制。标题命中不算覆盖，必需场景 skip 不算通过。

## 2. V01—V100 当前场景

表中列出要求，不列“已通过”。R/F 历史修复只作为定位信息。

| 编号 | 当前场景                                   | 必须证明的结果                                                                       |
| ---- | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| V01  | 同进程插件使用本地 Cordis                  | 唯一 Context/Service 身份，不混入第二份内核或 DSH 应用运行时                         |
| V02  | 缺少必需宿主 peer                          | 装载前拒绝，指出包与版本                                                             |
| V03  | 可选 peer 缺失                             | 只影响声明该依赖的能力，不伪报全支持                                                 |
| V04  | KeeCo 插件描述与已采用的 Profile 格式      | 从真实 package/配置资产解析并装载，使用本地实现；格式兼容不要求 DSH 模块             |
| V05  | Profile 单文件/多文件 patch                | 保持已采用的有序层语义、后层覆盖和来源追踪，不为改名改变行为                         |
| V06  | insert 后 patch 新条目                     | 保留成熟 Include 语义，后层可匹配先层插入的条目                                      |
| V07  | patch 无匹配条目                           | 保持已采用的 warn-and-skip 与来源诊断；必需条目缺失由部署政策另判                    |
| V08  | 旧自有 composition patch                   | 明确转换或拒绝，非静默降级                                                           |
| V09  | 旧 tlaic release 或历史元数据导入          | 明确格式版本并转换或拒绝，不冒充当前自有发布                                         |
| V10  | 普通导入含可执行表达式                     | 不求值、不执行包代码                                                                 |
| V11  | 获准部署配置与表达式边界                   | 默认纯数据；如保留执行通道仅获准层可用，正确上下文与资产身份固定，预览绝不求值       |
| V12  | 包摘要不符/归档截断                        | 不激活，候选文件可清理                                                               |
| V13  | 归档路径穿越/链接逃逸                      | 拒绝越界写入                                                                         |
| V14  | 多版本普通依赖                             | 闭包可重建，不污染活动版本                                                           |
| V15  | 缺 native addon/架构不符                   | 明确平台不兼容，不假降级                                                             |
| V16  | 从干净目录恢复发布                         | 不依赖原工作区源码或偶然 hoist                                                       |
| V17  | 真实 KeeCo 插件通过 Cordis 注册工具        | 真实归档→校验→装载→服务注入→发现/调用/卸载；无需 DSH 类型或模块                      |
| V18  | provider/consumer 装载顺序相反             | 依赖到达后正常激活                                                                   |
| V19  | 必需依赖始终缺失                           | 不将 pending Fiber 当作 active                                                       |
| V20  | apply 中途失败                             | 已登记资源撤回，活动代次不受影响                                                     |
| V21  | 批量候选第二个插件失败                     | 候选整体清理且旧代次仍可用                                                           |
| V22  | 两个候选并发升级                           | 串行/CAS 只有符合预期者提交                                                          |
| V23  | 候选失败且清理也失败                       | 返回聚合原因，保留可恢复 owner                                                       |
| V24  | 两个租户注册同名工具                       | 可见性正确隔离，无越权覆盖                                                           |
| V25  | 同层重复工具/provider 注册                 | 明确冲突，不按最后写入覆盖                                                           |
| V26  | child prompt 覆盖 parent                   | 保持已采用且明确的层级语义：最近合法贡献生效，父和兄弟视图不变                       |
| V27  | scoped event 传播                          | 只到合法祖先/目标，不泄漏到兄弟 scope                                                |
| V28  | child dispose                              | 撤回它的贡献，parent 与其他 child 保留                                               |
| V29  | 合法声明的 volatile 更新                   | 实际实现原位更新后才报告新 effective；仅 remount 不能冒充原位更新                    |
| V30  | 非法 volatile 更新                         | 原有效值保留，期望/有效差异可见                                                      |
| V31  | 普通配置触发重载                           | 对应依赖生命周期与资源释放完整                                                       |
| V32  | 不支持热替换的包升级                       | 返回 restart-required，旧版本继续明确可用                                            |
| V33  | 用户在准备中停用                           | 旧启用结果不能覆盖新期望状态                                                         |
| V34  | 多次 close/dispose                         | 同一清理完成结果，无重复资源破坏                                                     |
| V35  | 模型参数伪造 tenant/actor/installation     | 调用被拒绝或保留服务端权威值，不发生越权                                             |
| V36  | binding 允许的 operation 被撤回            | 派发被拒绝，不落到同名其他操作                                                       |
| V37  | 工具参数 schema 不合法                     | 在执行副作用前拒绝                                                                   |
| V38  | 工具输出违反 schema                        | 明确结果契约错误，保留副作用事实                                                     |
| V39  | pre/guard/around/post/result               | 顺序和取消一致，guard 不能被后续强制放行                                             |
| V40  | 工具结果中的上下文/结束 turn 控制动作      | 保留成熟控制逻辑，进入自有 Session/循环，不丢失语义且不引用 DSH 类型                 |
| V41  | 只读工具并发与副作用工具顺序               | 只有允许的调用重叠，receipt 对应正确                                                 |
| V42  | 工具卸载与发现竞态                         | 已取得 lease 明确完成，新调用不进入                                                  |
| V43  | provider adapter 注册替换                  | 新调用使用新路由，旧请求保留原实现                                                   |
| V44  | 插件直接调用本地模型服务                   | 与业务入口同样经过权限、配额、凭据和计费，不存在旁路                                 |
| V45  | 模型生成正文/工具调用/流式片段             | ID、参数、顺序和最终结果正确映射                                                     |
| V46  | 不支持的多模态输入                         | 明确拒绝，不静默丢内容                                                               |
| V47  | 模型流式中断与重试                         | 不盲重发，不重复收费或混合两次输出                                                   |
| V48  | 缺凭据/模型被禁用                          | 不使用 Worker 身份或 Echo 绕过                                                       |
| V49  | provider 凭据轮换                          | 后续请求取合法新凭据，日志无泄露                                                     |
| V50  | 取消工具/模型请求                          | 信号到达底层并等待实际 settle                                                        |
| V51  | 已发生外部效果但结果未知                   | external-unknown 保留，禁止默认盲重试                                                |
| V52  | context contributor 超时                   | 有确定必需/可选处理，不无限阻塞                                                      |
| V53  | prompt/tools/Skill 超预算                  | 按单一预算策略处理，无半截工具回放                                                   |
| V54  | 旧 Run 引用旧 Skill                        | 使用封存字节，不随全局最新改变                                                       |
| V55  | 记忆中有指令性文本                         | 保留引用来源，不自动提升为系统权限                                                   |
| V56  | 本地 AgentController create/resume/dispose | 可以复用成熟接口形状，真实会话/事件/scope/owner 生命周期完整，无上游模块依赖         |
| V57  | 同一 Run 启动                              | 只有一个内层循环，无双重模型调用                                                     |
| V58  | 工具完成后进程崩溃再恢复                   | 消费已有 receipt，不重复副作用                                                       |
| V59  | Session 恢复/分支/fork                     | 身份、历史、parent scope 和发布正确                                                  |
| V60  | 桥接记录与实际派发                         | 不递归调用自身、不产生重复 call/attempt                                              |
| V61  | 控制版本冲突                               | 旧请求不覆盖新状态                                                                   |
| V62  | 重复幂等请求                               | 返回同一逻辑结果，不重复获取资源                                                     |
| V63  | 幂等键相同但内容不同                       | 明确拒绝冲突                                                                         |
| V64  | 两个 API 进程启用同一安装                  | 只有合法 owner 获得准入                                                              |
| V65  | lease 过期后旧进程迟到写                   | fence 拒绝推进新状态                                                                 |
| V66  | drain 与新 acquire 同时发生                | 准入边界明确，计数无漏增漏减                                                         |
| V67  | 调用中卸载                                 | 在途完成/取消政策正确，资源不提前关闭                                                |
| V68  | 调用成功后释放失败                         | 成功 receipt 保留，释放错误单独可恢复                                                |
| V69  | drain 截止但资源未退出                     | 不宣称 released，保留 owner/未知结果                                                 |
| V70  | release 重试                               | 幂等、不误释放新一代资源                                                             |
| V71  | API/Worker 分离执行同一发布                | 代码/配置/能力身份一致                                                               |
| V72  | Worker 只有监控能力但缺执行闭包            | 不允许 ready 或领取实际任务                                                          |
| V73  | 新 head 与旧 Run 共存                      | 新 Run 走新发布，旧 Run 保留旧绑定                                                   |
| V74  | 旧 Worker 领取新发布任务                   | 拒绝不兼容任务，不临时猜依赖                                                         |
| V75  | head CAS 后进程中断                        | 新 owner 依据持久化事实恢复                                                          |
| V76  | 发布回退                                   | generation/fence 不倒退，旧绑定语义明确                                              |
| V77  | 旧 publication 不兼容新宿主                | 明确拒绝或重新发布，不重写旧摘要                                                     |
| V78  | 产物回收遇到挂起/待恢复 Run                | 保留所需版本                                                                         |
| V79  | 数据库迁移含现有旧行                       | 明确默认与兼容处理，不自动伪造完整锁                                                 |
| V80  | 数据库短暂不可用                           | 不丢操作阶段，不盲重做外部副作用                                                     |
| V81  | 市场导入/安装/启用完整路径                 | 最终获得真实可调用能力                                                               |
| V82  | 配置保存成功但未生效                       | UI 正确区分，能定位原因                                                              |
| V83  | 升级 pending/restart-required              | UI 不提前显示已在运行                                                                |
| V84  | 停用/卸载释放失败                          | UI 保留真实状态和恢复入口                                                            |
| V85  | 权限不足查询其他租户插件                   | 不返回能力、凭据或运行诊断                                                           |
| V86  | Office 共享服务中的单租户卸载              | 只撤该安装授权/贡献，不关闭其他用户资源                                              |
| V87  | Office per-call 清理失败                   | 资源失败有记录，业务 receipt 不被伪造                                                |
| V88  | MCP HTTP 工具发现/调用/撤回                | 正确关联安装和 scope                                                                 |
| V89  | MCP stdio 启动/取消/退出                   | 真实进程归属与释放，无孤儿进程                                                       |
| V90  | MCP 工具 schema 动态变化                   | 更新能力身份，旧绑定不误用新语义                                                     |
| V91  | MCP 断连/重连/进程重启                     | 资源 owner reconcile，无重复注册                                                     |
| V92  | Skills/记忆启停                            | 贡献实时撤回且历史 Run pin 不被篡改                                                  |
| V93  | 协作/自动化/工作流调用同一工具             | 共享执行语义，主体与作用域各自正确                                                   |
| V94  | 后台恢复与审批续接                         | 原绑定及审批上界保留                                                                 |
| V95  | CLI/ACP/A2A 模型与工具调用                 | 无旧直接工厂旁路                                                                     |
| V96  | 事件乱序/断线重连                          | UI 最终状态按新版本收敛                                                              |
| V97  | 诊断观察者失败                             | 不影响已落定业务结果                                                                 |
| V98  | 全部旧 executor/工厂退役核对               | 实际业务不再经过独立旧权威                                                           |
| V99  | 工程文档已删除的当前项目                   | 项目识别和有效边界检查正常，不恢复旧指令                                             |
| V100 | 插件声明了本项目不支持的运行时模块或契约   | 加载前明确拒绝，不自动下载 DSH 包、不伪造兼容；已支持的 Profile 数据语义仍可本地解析 |

## 3. 自主性与迁移新增场景 A01—A12

| 编号 | 场景                          | 必须证明的结果                                                                                      |
| ---- | ----------------------------- | --------------------------------------------------------------------------------------------------- |
| A01  | 干净安装/构建/部署            | 不获取 DSH 应用运行时包或其仓库；必要通用依赖按锁获取；本地 Cordis 及资源完整                       |
| A02  | 生产 import/类型/动态解析闭包 | 没有 DSH 模块引用、alias/包装转发或私带内核；不是仅字符串扫描                                       |
| A03  | 本地源码生效                  | 修改受控本地实现后产物及实际行为变化，不暗中使用旧 node_modules/dist                                |
| A04  | 成熟 Profile 语义保真         | 层序、insert/匹配、disabled/config/group/inject/intercept/isolate、诊断与表达式政策按已采用规则保持 |
| A05  | 接口迁移的最小影响            | 现有业务 API/流/错误/控制动作和数据语义保留；必要变化有版本和适配，没有无关全量重写                 |
| A06  | 核心服务独立                  | 工具/模型/上下文/Agent/Session 本地服务真实接生产资源，不是换名类型或空 stub                        |
| A07  | 数据库物理命名                | 当前表列、索引/约束/默认值/部分索引谓词和所有 SQL 使用规范命名；历史迁移账本不改                    |
| A08  | execution_kind 升级           | dsh→harness、NULL/legacy、未知值及已有 mapping 正确处理；旧循环不误领，无混合版本双写               |
| A09  | JSON/能力键转换               | 指定 schema 路径转换，同值归并/冲突拒绝，授权与 pin 关联无损，不改用户文本                          |
| A10  | 新装/旧库/备份/回退           | 完整迁移后结构一致；失败事务回滚，旧备份可升级，新数据不能被回退丢弃                                |
| A11  | 历史发布及在途交接            | 不篡改摘要，显式新版本/迁移映射，未知效果不重发；不为恢复重新安装全套 DSH                           |
| A12  | 上游迭代隔离                  | 固定本地版本不随上游发布变化；上游运行时包/仓库不可访问时交付产物仍可运行                           |

## 4. 审查新增的故障窗口细分 S01—S09

这些是现有 V/A 要求的必需子场景，不另起一套可替代 V/A 的验收。全部待编写或适配，当前未执行。研发归属见[计划](KEECO-RUNTIME-DEVELOPMENT-PLAN.md)第 8 节。

| 编号 | 归属                 | 场景和必需断言                                                                                                                                                                     |
| ---- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S01  | V57—V62/V68；P05/P06 | 输入账本提交后、Session 接收事务前崩溃；事务中崩溃；事务后内存通知前崩溃。重启同 inputId 只产生一个 Session 输入事件并恢复未处理工作；首输入前 idle 不结算，无额外模型/工具派发    |
| S02  | V61/V68；P05         | 相同 inputId 同 role/内容返回原记录；异 role/内容拒绝。并发输入有稳定 inputSeq，恢复不按随机 ID 改变新协议顺序；终态与新输入竞争不留孤儿                                           |
| S03  | V63—V67；P05         | 输入接收/Session append 与接管并发，旧 fence 无法确认；重放同一输入不能取得新写权限；确认与 Session 事件不出现单边提交                                                             |
| S04  | V57/V63—V67；P06     | 慢 create/setup/恢复超过原租期及续租 false/异常；旧初始化任务不再派发/写入，候选资源/timer/listener 收敛且新 owner 可恢复                                                          |
| S05  | V61—V67/V95；P05/P11 | standalone 与 run-bound Session 分别授权/续租/fork/关闭，跨租户拒绝；独立日志 lease 不授予任意模型/工具执行权限                                                                    |
| S06  | V21—V23/V28—V34；P07 | 候选 ready 前失败保留旧准入；CAS 冲突只有一方提交；提交后本地切换前崩溃，恢复已提交版本且不把旧版本当新版本服务；旧已授予 lease 固定旧绑定                                         |
| S07  | V29/V82/V83；P07     | 未启用安装 configure 返回 pending，不写虚假 effective；符合条件 volatile 真正走 Loader update；失败不伪报生效，不支持原位的变更如实 reload/restart-required                        |
| S08  | V79/A07—A11；P09/P15 | 旧 delivered_at 缺 Session 关联不被当成持久确认；header/event 版本、同名键冲突、旧序列补序和受摘要保护归档按明确规则升级，未知记录不盲重投                                         |
| S09  | V93/V94/V98；P14     | published/debug 工作流从真实 API 记录被幂等领取，封存计划经现有 GraphDriver 产生实际节点结果；副作用后崩溃靠回执恢复，signals/等待/审批/取消与终态投影正确，纯图不伪造聊天 Session |

## 5. 统一阶段执行顺序

1. 在冻结验证副本安装依赖，检查实际锁解析和单一内核；必要构建步骤在此阶段执行。
2. 隔离 PG 执行新装/旧库迁移及回退演练；满足测试配置条件，不以静默跳过绕过。
3. 根据实际 package.json 执行构建、typecheck、lint、后端及客户端测试、产物构建与格式检查；现有 npm run check 可作为入口，但须审查它是否涵盖所有必要集成场景。
4. 执行真实多进程、故障窗口、独立发布恢复、Profile、业务入口和 A01—A12 场景；普通单测不能替代。
5. 失败如实修复，仅重跑受影响检查并确认最终整合身份；不删除断言或把缺陷转成未经批准的“不支持”。
6. 更新状态与交付报告。测试实际结果、规格覆盖、未覆盖边界分列；全部必要能力闭合后才写“验收通过”。

## 6. 历史证据与重映射

历史测试锚点及原规格已保存到本轮文档备份，位置见 [交付记录](KEECO-RUNTIME-DELIVERY.md)。可用于找到已有用例，不能继续作为当前设计指令。

本轮重新定义的 V 编号：V01、V04—V07、V09、V11、V17、V26、V29、V40、V44、V56、V100。其余保留原业务语义，但仍需确认已接本地运行时；没有自动继承的通过项。

每项补入具体用例、入口和断言后，先记“已编写/未运行”。运行后的结果附内容身份与日志，不覆盖历史事实，也不伪造新版本证据。

## 7. P15 用例映射（2026-09-29 静态交付；P16 已按本映射执行覆盖审计）

> **P16 历史文件级结果**：41/41 映射文件通过，只证明每文件被运行且至少存在通过断言。它没有证明每一条 V/A/S，也没有证明 V16 的独立发布归档恢复或 V71 的真实双 API/Worker 并发。原“特殊行以阶段一/迁移演练/guard 通过”的覆盖结论撤回；逐场景证据缺口保留。本轮新增独立进程用例只覆盖注明的输入恢复和控制提交窗口。

逐项映射 V/A/S → 具体用例文件、生产链与环境。状态标记：**①** 本程序静态套件/工具（已编写，未运行）；**②** 历史套件（P10 已同步内核身份适配，未运行；P16 按块严格核对，不因标题相同自动算覆盖）；**③** 候选用例，P16 逐块核对后定；**④** 明确缺口，P16 编写/执行。环境见 §1；PG-only 套件沿 `.local/test-database.yaml` 静默跳过约定。

### 7.1 V01—V100

| 编号    | 用例（文件）                                                                                         | 生产链/环境                                                                        | 状态                                |
| ------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------- |
| V01–V07 | tests/v01-v16-dependencies-packages-config.test.ts                                                   | 本地 Cordis/Profile/闭包装载链                                                     | ②（V04–V07 重定义语义按 §2 行核对） |
| V08–V09 | 同上                                                                                                 | 旧 composition patch / 旧 release 导入                                             | ③                                   |
| V10–V11 | tests/v61-v100-persistence-business-admin.test.ts + `imports` 静态面                                 | 导入不求值/表达式边界                                                              | ③                                   |
| V12–V15 | tests/v01-v16-…test.ts                                                                               | 摘要/归档/闭包/平台                                                                | ②                                   |
| V16     | P16 干净目录恢复轮（P08 已记余项）                                                                   | 冻结产物 + 干净安装                                                                | ④（P16 首项锁再生后）               |
| V17     | tests/v17-v34-mount-registration-scope-updates.test.ts                                               | 真实归档→装载→注册（P10 import.meta.resolve 本地 runtime/tools）                   | ②                                   |
| V18–V21 | 同上 + tests/profile-installation-chain.pg.test.ts                                                   | 装载顺序/失败回滚/候选清理（R06.x、P07 批内回滚）                                  | ②①                                  |
| V22–V23 | 同上（P07.1 pending / P07.2 清理失败）                                                               | 并发 CAS / 聚合失败可恢复                                                          | ①                                   |
| V24–V25 | tests/v17-v34-…test.ts                                                                               | 租户隔离/注册冲突                                                                  | ②                                   |
| V26     | 同上（重定义：层级 prompt 语义）                                                                     | child/parent 贡献                                                                  | ②                                   |
| V27–V28 | 同上                                                                                                 | scoped event / dispose 撤回                                                        | ②                                   |
| V29–V30 | 同上 P07a/P07b                                                                                       | 安装更新用新代次固定配置；Loader 低层 update 单独测试，不当作 publication 更新验收 | ①                                   |
| V31–V34 | 同上                                                                                                 | 重载/restart-required/停用竞态/多次 close                                          | ②                                   |
| V35–V38 | tests/v35-v60-tools-models-context-agent.test.ts                                                     | 工具治理链                                                                         | ②                                   |
| V39–V42 | tests/v39-v59-tools-pipeline-agent-lifecycle.test.ts                                                 | 管线/并发/卸载竞态                                                                 | ②                                   |
| V43–V44 | tests/v43-v50-model-provider-local-http.test.ts + tests/p12-tpm-quota.test.ts、p12-spend-cap.test.ts | 本地 HTTP provider + 治理双门（无旁路）                                            | ②①                                  |
| V45–V46 | tests/v43-v50-…test.ts                                                                               | 生成映射/多模态拒绝                                                                | ②                                   |
| V47     | 同上 + p12-spend-cap（'duplicate' 不重复计费）                                                       | 流中断重试/回执幂等                                                                | ①②                                  |
| V48–V50 | 同上 + tests/dsh-f04-stream-result-replay.test.ts                                                    | 凭据禁用/轮换/取消                                                                 | ②                                   |
| V51–V53 | tests/v61-v100-…test.ts                                                                              | unknown 保留/预算/上下文                                                           | ②③                                  |
| V54     | tests/p13-skills-pinned-bytes.test.ts（=V92 冻结 pin）                                               | 旧 Run pin 固定字节                                                                | ①                                   |
| V55–V56 | tests/v35-v60-…test.ts                                                                               | 记忆来源/AgentController                                                           | ②                                   |
| V57     | tests/dsh-f02-run-claim-exclusivity.pg.test.ts + dsh-p06-input-handoff.test.ts                       | 单一内层循环                                                                       | ①②                                  |
| V58     | tests/v61-v100-…test.ts + P16 故障注入                                                               | 崩溃后 receipt 恢复                                                                | ③                                   |
| V59–V60 | tests/v35-v60-…test.ts / v61-v100-…test.ts                                                           | Session 恢复/桥接不递归                                                            | ②                                   |
| V61–V63 | tests/v61-v100-…test.ts                                                                              | 控制版本/幂等/键冲突                                                               | ②                                   |
| V64     | tests/p08-publication-roles-diagnostics.test.ts                                                      | 组合 owner 单点准入                                                                | ①                                   |
| V65     | tests/dsh-f03-holder-fence.test.ts                                                                   | 失租迟到写 fence 拒绝                                                              | ①                                   |
| V66     | tests/v61-v100-…test.ts + p08                                                                        | drain/acquire 边界                                                                 | ①②                                  |
| V67     | tests/v17-v34-…test.ts                                                                               | 在途卸载政策                                                                       | ②                                   |
| V68     | tests/p12-office-ownership.test.ts                                                                   | 释放失败单独可恢复                                                                 | ①                                   |
| V69     | tests/p08-publication-roles-diagnostics.test.ts（P08b）                                              | drain 截止不伪报 released                                                          | ①                                   |
| V70     | tests/p12-office-ownership.test.ts + collaboration-office-target.test.ts                             | release 幂等                                                                       | ①                                   |
| V71     | **tests/runtime-independence.pg.test.ts（P15 新建）** + P16 双 API/Worker 进程                       | 同一进程两服务对象；真正双 API/Worker 领取尚缺独立进程证据                         | 未验收                              |
| V72     | tests/p08-publication-roles-diagnostics.test.ts                                                      | Worker 缺闭包不 ready                                                              | ①③                                  |
| V73–V76 | tests/v61-v100-…test.ts                                                                              | 新旧 Run 共存/兼容拒绝/head 中断/回退                                              | ②                                   |
| V77     | tests/v01-v16-…test.ts                                                                               | 旧 publication 明确拒绝                                                            | ②                                   |
| V78     | tests/v61-v100-…test.ts                                                                              | 回收保留所需版本                                                                   | ②                                   |
| V79     | [迁移演练 §7](runtime/KEECO-RUNTIME-MIGRATION-DRILL.md) + tests/migration/migration-ledger.test.ts   | 旧行默认/兼容                                                                      | ①材料                               |
| V80     | tests/v61-v100-…test.ts                                                                              | DB 短暂不可用                                                                      | ②                                   |
| V81     | tests/v61-v100-…test.ts + 市场面套件                                                                 | 导入→安装→启用真调用                                                               | ③                                   |
| V82–V83 | tests/v17-v34-…test.ts P07a/P07b                                                                     | pending/生效区分、restart-required                                                 | ①                                   |
| V84     | v17-v34 + profile-installation-chain（退役失败保留恢复入口）                                         | 停用/卸载释放失败                                                                  | ①②                                  |
| V85     | tests/p08-publication-roles-diagnostics.test.ts                                                      | 越租户不可见                                                                       | ①                                   |
| V86     | tests/p12-websearch-authorization.test.ts + p12-office-ownership.test.ts                             | 撤销只撤该安装                                                                     | ①                                   |
| V87     | tests/p12-office-ownership.test.ts                                                                   | 清理失败不伪造 receipt                                                             | ①                                   |
| V88     | tests/v90-mcp-dynamic-sync.test.ts + p13-mcp-* 系列                                                  | HTTP 发现/调用/撤回                                                                | ①②                                  |
| V89     | tests/p13-mcp-process-host.test.ts                                                                   | stdio 真实进程归属                                                                 | ①                                   |
| V90     | tests/v90-mcp-dynamic-sync.test.ts                                                                   | schema 动态变化                                                                    | ②                                   |
| V91     | tests/p13-worker-mcp-sync.pg.test.ts + v90                                                           | 断连重连 reconcile                                                                 | ①②                                  |
| V92     | tests/p13-skills-pinned-bytes.test.ts                                                                | 启停撤回+历史 pin                                                                  | ①                                   |
| V93     | tests/workflow-runtime-execution.pg.test.ts + p13-channel-automation-dedup.test.ts                   | 协作/自动化/工作流共享执行语义                                                     | ①                                   |
| V94     | tests/p11-bridged-approvals.{pg,service}.test.ts                                                     | 恢复续接审批                                                                       | ①                                   |
| V95     | tests/integration/{acp,a2a}-interop.test.ts + p12-tpm-quota                                          | CLI/ACP/A2A 无工厂旁路                                                             | ①②                                  |
| V96     | tests/api-workflow-production.test.ts + 客户端验收（npm run test:client）                            | 事件乱序按版本收敛                                                                 | ③                                   |
| V97     | tests/p08-publication-roles-diagnostics.test.ts                                                      | 观察者失败不伤结果                                                                 | ①                                   |
| V98     | **tests/runtime-independence.pg.test.ts** + [迁移演练 §5](runtime/KEECO-RUNTIME-MIGRATION-DRILL.md)  | 旧权威退役核对                                                                     | ①                                   |
| V99     | P16 边界核对（文档删除后项目识别）                                                                   | check-boundaries + 人工                                                            | ④                                   |
| V100    | tests/v01-v16-…test.ts                                                                               | 不支持契约装载前拒绝                                                               | ②                                   |

### 7.2 A01—A12

| 编号 | 用例/工具                                                                                                   | 状态                   |
| ---- | ----------------------------------------------------------------------------------------------------------- | ---------------------- |
| A01  | P16 新装演练（[迁移演练 §7](runtime/KEECO-RUNTIME-MIGRATION-DRILL.md)）+ 锁再生（待生成）                   | ④（P16 首项）          |
| A02  | scripts/check-boundaries.mjs（AST 闭包，lint 阶段执行）                                                     | ①工具（P16 执行）      |
| A03  | tests/v01-v16-…test.ts + harness-package-closure                                                            | ②                      |
| A04  | tests/v01-v16/v17-v34（已采用 Profile 语义块）                                                              | ②                      |
| A05  | tests/api-* 系列别名转发 + collaboration-ws-p06.test.ts                                                     | ②                      |
| A06  | p08—p14 静态套件 + v35-v60                                                                                  | ①②                     |
| A07  | tests/migration/migration-ledger.test.ts + 迁移演练 §1                                                      | ①②                     |
| A08  | tests/p09-runtime-identity-migration.pg.test.ts（P09.1–P09.4）                                              | ①                      |
| A09  | 同上（P09.5 解码）+ S08                                                                                     | ①                      |
| A10  | 迁移演练 §7 + tests/uuid-v7-numeric-migration.pg.test.ts、entry-plan-migration.pg.test.ts、migration-ledger | ①材料（演练 P16 执行） |
| A11  | 迁移演练 §3.1/§3.4 模板 + p11-bridged-approvals                                                             | ①                      |
| A12  | tests/v01-v16-…test.ts + P16 锁冻结                                                                         | ②④                     |

### 7.3 S01—S09

| 编号 | 用例                                                                                                                                                    | 状态 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| S01  | tests/dsh-p06-input-handoff.test.ts + dsh-f02-input-confirmation.pg.test.ts                                                                             | ①    |
| S02  | tests/dsh-f02-input-confirmation.{pg,}test.ts + dsh-f02-input-settlement-order.test.ts                                                                  | ①    |
| S03  | tests/dsh-f03-holder-fence.test.ts + dsh-f02-run-claim-exclusivity.pg.test.ts                                                                           | ①    |
| S04  | tests/dsh-p06-f07-lease-and-cleanup.test.ts                                                                                                             | ①    |
| S05  | standalone/run-bound Session 授权面（acp-runtime/collaboration 记录）；断言块 P16 核对或补写                                                            | ③    |
| S06  | tests/profile-installation-chain.pg.test.ts（P07.1–P07.3）                                                                                              | ①    |
| S07  | tests/v17-v34-…test.ts P07a/P07b                                                                                                                        | ①    |
| S08  | tests/p09-runtime-identity-migration.pg.test.ts（P09.5）+ 迁移演练 §3.5                                                                                 | ①    |
| S09  | tests/workflow-runtime-execution.pg.test.ts + **tests/runtime-independence.pg.test.ts** + graph 系列保留（graph-run-driver/graph-values-checkpoint 等） | ①    |

### 7.4 五个拟新增套件的处置（计划 §8）

| 拟新增文件                              | 处置                                                   | 依据                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| runtime-input-acceptance.pg.test.ts     | **不另建**                                             | dsh-f02-input-confirmation.pg / dsh-f02-input-settlement-order / dsh-p06-input-handoff 已覆盖 S01—S03 断言               |
| runtime-candidate-reconcile.pg.test.ts  | **不另建**                                             | profile-installation-chain R06.1–R06.4 + P07.1–P07.3 覆盖候选/切换/崩溃窗 reconcile                                      |
| runtime-independence.test.ts            | **新建 tests/runtime-independence.pg.test.ts（本轮）** | 原缺失：两服务分区（loop 永不推进 graph run）+ 双进程交错 pump 收敛单 run/单模型调用                                     |
| runtime-upgrade.pg.test.ts              | **不预建**                                             | 迁移门静态覆盖（p09/uuid-v7/entry-plan/migration-ledger）；完整旧库升级演练按迁移演练 §7 在 P16 隔离 PG 执行，预建即重复 |
| runtime-workflow-integration.pg.test.ts | **不另建**                                             | workflow-runtime-execution.pg.test.ts（P14 八场景）即该覆盖                                                              |
