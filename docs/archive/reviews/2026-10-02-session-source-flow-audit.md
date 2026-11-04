# Session 源码与流程复核（2026-10-02）

## 修复后的结果（取代下面的修复前结论）

用户授权直接处理六项问题后，已完成源码修复和本地验证：

1. 调度通过游标轮转跨过固定 50 个会话，memory/PG 用例验证 51 个长期活跃会话全部得到推进并可回绕。
2. 提问缺省来源时验证并封存原任务 run；旧问题从原输入 claim/委托父 run 恢复。歧义或不可恢复来源仍诚实拒绝，不借回答者权限或默认插件重新执行。完整 graph DC03 回归恢复通过。
3. 成员事件使用变更版本生成 ID，与成员行和 policyRevision 同事务提交；锁内重验操作者。重复邀请/移除、记录写入故障和权限撤销竞态均有 memory/PG 或 PG 故障注入验证。
4. 普通队列在领取、后续受理和最终 Run 台账写入处保持队首顺序；已验证故意先提交后一个输入被真实 PgRunStore 拒绝。问题回答属于原任务续行，保留优先级，回答已提交但 follow-up input 尚未创建的恢复窗口会阻挡普通任务抢先。
5. 首屏读取最近 200 个消息项，旧消息按需分页，刷新按水位读取变化；队列读取只扫描尚未完成的输入。旧待回答问题和审批保持可达。权限变化会替换缓存窗口并丢弃旧流式预览。新增 hook 和 memory/PG 分页/权限测试。
6. 已接通所有者确认的摘要 HTTP/UI 入口：会话操作 → 保存会话摘要。主线运行中不能保存；原始消息保留，受限历史成员看不到覆盖旧历史的摘要。确认后同步投影，下一次任务立即能读到摘要，重复保存幂等。没有引入自动模型摘要策略。

最终验证：**后端 40 文件 367 项全部通过**（39 个 Session 文件 313 项 + runtime service 54 项）；**前端 12 文件 75 项全部通过**。API/CLI TypeScript 构建、工具/测试 TypeScript 检查、客户端类型检查、相关源文件 ESLint 和已跟踪修改的 whitespace 检查通过。本地复现脚本已更新为修复后验证，三项通过；实际调度、Run 准入和 PG 故障验证由 `tests/session-progress-regressions.test.ts` 等测试承担。

本次是代码与本地测试完成，没有部署、重启或业务数据库操作。没有进行真实外部交付、线上 HA 或一万条历史的浏览器压测，不能据本次结果宣布整个 US14 验收结束。下面保留修复前审计事实和历史测试结果，方便追溯。

## 修复前结论

结论：统一 Session 的主要生产链已经存在，受理、权限、执行绑定、事件投影、停止和恢复不是文档占位。但当前不能判定“整个 Session 已经合理且完成”：发现 3 个有复现证据的问题、1 个队列并发风险，以及长会话加载和压缩闭环缺口。上一轮两项修复中的问题续跑改动还暴露了契约兼容性回归。

## 检查范围与证据

本次沿生产入口读取 `apps/api/src/sessions.ts`、`session-members.ts` 和 API/CLI 装配，检查 `packages/session/src` 的受理双实现、服务、成员、权限、上下文、问题与委托、目标唤醒、资源、界面动作、交付、分支、投影；继续检查 execution-plane 的 SessionRunPort、Advance、Scheduler，agent-runtime 的 steer 持久化，以及客户端 Session 加载和事件同步。

运行当前工作区的测试，而非引用历史结果：

- 后端 Session：38 个测试文件，292 项；291 通过、1 失败。
- 前端 Session：11 个测试文件，71 项全部通过。
- 运行时服务、Skill Hub acquisition、Cordis binding 补充：3 个文件、70 项通过。其中 Cordis 文件已在前述 Session 批次覆盖，不能把 70 项全部算作新增独立覆盖。
- 内存生产实现复现脚本：`.local/verification-session-audit-20261002/repro.ts`，三项断言通过。

复现命令：`PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH ./node_modules/.bin/tsx .local/verification-session-audit-20261002/repro.ts`。

测试覆盖不等于真实 HA 验收。本次没有部署、重启、修改业务数据库，也没有进行真实模型、外部渠道、双进程崩溃或长会话浏览器压测。内存复现不是 PG 多进程复现；涉及 PG 的判断另以生产 SQL 为证据。

## 问题

### 1. P1：固定扫描前 50 个会话会使后续会话饥饿（已复现）

位置：`packages/session/src/admission-pg.ts:829`、`admission-memory.ts:628`、`packages/execution-plane/src/session-scheduler.ts:37`。

PG 扫描以 `ORDER BY s.id LIMIT $1` 取候选，活跃 run 本身就使会话持续入选。Scheduler 默认 50，无扫描游标、轮转或最近推进时间。内存实现按插入顺序截断，也有同样问题。前 50 个会话长期运行时，后面的输入证据、steer、授权撤销取消和停止恢复都可能长期得不到推进；这不是多等一个周期就必然解决。

复现：创建 51 个 live-run 会话，连续扫描三次均只返回相同的前 50 个。建议为跨 pump 扫描增加公平轮转，并加入超过批次大小的长期活跃场景。单纯提高 limit 只改变触发门槛。

### 2. P1：无来源 run 的问题仍可创建，但回答后必然拒绝续跑（完整回归失败）

位置：`packages/session/src/delegation.ts:883`、`:1113`、`:1182`；失败用例 `tests/unified-session-graph.pg.test.ts:625`，断言失败于 `:686`。

`ask` 允许缺少 `askedByRun`，落库为 null；上一轮能力封存修复令 `continuationAuthorizer` 在 null 时立即返回。现有 DC03 场景创建了这种问题：回答成功、依赖委托恢复，却没有预期的 follow-up input，记录授权不可用拒绝。该差异由上一轮修复引入，之前定向测试没有覆盖此契约。

需要统一创建和续行契约：提问时从可信委托/运行事实封存来源 run，或者在创建阶段明确拒绝无法自动续行的问题并展示行为。不能恢复为使用回答者权限或默认能力重新执行；安全的拒绝本身不应被改成绕过授权。

### 3. P2：成员重新邀请/再次移除复用事件 ID，审计事实丢失（已复现）

位置：`packages/session/src/participants.ts:140`、`:190`、`:227`；存储去重 `packages/session/src/memory.ts:850`，PG 成员重新激活 `pg.ts:866`。

事件 ID 永久使用 `member:<type>:<id>:invited/removed`。存储支持 removed 行重新激活，policyRevision 继续增加；事件追加却按同一 source/eventId 返回旧事件。邀请→移除→邀请→移除四次成功变更只有两条成员事件，第二次授权边界和操作者无法从事件重建。

复现同时断言 policyRevision 已增长，避免把没有实际变更的重复请求当作缺陷。建议按成员变更版本生成事件 ID，并让成员行变更与对应事件原子提交。当前权限行和 policyRevision 仍可生效，本发现不等同于已复现越权。

### 4. P2：排队领取与 run 创建之间没有保留 FIFO 执行位置（并发领取已复现，执行倒序待 PG 注入）

位置：`packages/session/src/admission-pg.ts:703`、`packages/session/src/service.ts:590`、`packages/execution-plane/src/session-advance.ts:364`。

Advance 的无 live-mainline 检查位于领取事务之外。claimNextQueued 锁 Session，只领取 queued 状态最小的 input，然后 COMMIT；下一 worker 可立即领取下一个输入，前一个的 attached 状态没有阻挡它。两者随后各自 submitRun。单 live-root 槽可以防止两条主线同时成立，却没有保证较早 input 优先赢得这个槽；先领取者准备较慢时，后领取者可能先运行，较早输入再排回队列。

复现已确认两个并发 claim 获得不同输入且都未开始 run；尚未执行 PG 双 worker 延迟注入以展示最终倒序。建议把当前 head 的执行意图/有效领取租约纳入事务门槛，并验证恢复不会永久阻塞队首。

### 5. P2：长会话首次加载和每次同步均串行读取完整历史（源码确认，未压测）

位置：`src/client/app/session/useSessionView.ts:107`、`:193`。

loadDetail 在派发 detailLoaded 前读取所有 item 页（每页 200）和全部 input 页；事件触发 itemsBehind/needsResync 后 250ms 再走同一加载函数。历史越长，首屏等待、请求量和同步成本越高，不能据已有单元测试宣布长会话交互已经验收。

建议首屏加载最近窗口，向上按需分页；增量事件获取受影响 item，权限变化再执行必要的窗口重建。必须保留 policyRevision 和游标的服务端校验。需要真实 1 万 item、频繁工具事件和身份切换压测，不用虚拟列表代替网络和状态同步验证。

### 6. P2：压缩有写入和读取实现，但本次未找到生产触发入口（闭环缺口）

位置：`packages/session/src/context.ts:541`。

compact 写入 context.compacted，buildSnapshot 会消费摘要；在所检查的 API、Session UI 和 runtime 调用中未发现该方法的生产调用。不能把这段服务代码视为“自动压缩/用户可压缩/恢复后持续压缩”已经交付。方法自身也没有 actor 权限检查，未来接入时需先定义可信摘要来源、可见性和触发授权。

此项是生产闭环缺口；没有外部入口证据，不能把它描述为已可利用的安全漏洞。

## 各流程判断

| 流程                                   | 判断                     | 依据与限制                                                                                                                                                            |
| -------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 身份、draft、输入受理、同 token 重放   | 主干成立                 | 真实受理存储与事务、memory/PG 套件；尚非所有 kill-window 验收                                                                                                         |
| 插件/skill/model 能力装配与封存        | 主干成立                 | 生产 preflight、执行绑定和原来源重校验；Session skill、Cordis、Skill Hub 测试通过                                                                                     |
| steer 采纳与 ACK 丢失恢复              | 定向实现和验证成立       | inputId receipt 持久化、重复/冲突与终态收敛；本次 runtime 回归通过                                                                                                    |
| 排队、继续、停止、撤权                 | 部分合理                 | stopEpoch、取消和授权重验存在；扫描公平性和并发 FIFO 有缺口                                                                                                           |
| 子代理与依赖汇合                       | 主干成立                 | delegation/graph/pump 测试；DC03 无来源问题续跑失败                                                                                                                   |
| 成员、历史边界、流权限                 | 主干成立                 | 存储权限与过滤实际使用；重新授权审计事实丢失                                                                                                                          |
| 问题、目标唤醒、效果恢复               | 部分成立                 | durable 状态、幂等输入与效果恢复存在；问题来源契约须统一，调度公平性影响恢复                                                                                          |
| 资源、交付、surface 动作               | 局部链路成立             | 真实资源与动作处理、授权和回执，相关 PG 套件通过；未真实发送外部交付                                                                                                  |
| 分支、动态内容、上下文                 | 部分成立                 | 分支和投影实现与测试；压缩生产触发未闭环                                                                                                                              |
| UI timeline、停止/补充、问题与调用展示 | 单元回归成立             | 71 项通过；完整历史 refetch 不能支撑长会话验收                                                                                                                        |
| Assistant/Collaboration 退役           | 生产依赖与历史残留需区分 | 当前搜索未发现生产 package.json 依赖 @keeco/collaboration；旧包和 SessionJoinMirror 源码仍存在。不能仅因旧目录存在判为仍双写，也不能以此声称历史迁移/所有入口均已验收 |

插件结论只涉及 Session 能力链：固定 revision、封存绑定、Cordis 生命周期和本地包检查有代码与测试。Skill Hub 按标准解析 frontmatter，点号目录映射为连字符名称；原始点号 frontmatter 被拒绝不能自动视为正确生成物。是否所有发布/生成端都遵守同一标准，仍需端到端包样本验证。本次不宣称插件市场、真实发布和线上安装全部完成。

## 修复顺序

先统一问题来源契约并使完整回归通过，同时修扫描公平性；再补队列 head 保留及多 worker 验证、成员事件版本与事务一致性；随后改善长历史增量加载，接通压缩并验证权限与恢复。以上问题未在本次审计中修改业务源码。
