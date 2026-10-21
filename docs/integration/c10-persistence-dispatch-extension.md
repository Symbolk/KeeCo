# KeeCo 持久派发、Session 与恢复契约

> 2026-09-28 重写。适用于本地运行时，与 DSH 的具体事件/模块 API 无关。
> 允许吸收成熟实现并保留现有正确调用形状；以 [自有契约](../../runtime/KEECO-CONTRACTS.md) 和 主规格 C10（历史文档已清理：`KEECO-RUNTIME-HANDOFF.md`） 为准。

## 1. 权威边界

KeeCo Run 账本管理 executionKind、owner、fence、call/attempt、input、receipt 和业务终态；Session 后端管理有序历史，写入同样受持有权约束。

进程内循环、idle、Map 或 scope 都不能代替持久权威。仅存在映射行/receipt 也不代表 Session 内容可恢复。现有 PG 实现可保留并去除上游服务/类型耦合，不另造平行数据库。

## 2. 正常执行顺序

1. 读取封存 publication/权限/执行种类；原子领取并执行 pending→running，捕获该次不可变 fence。
2. 从领取成功起维持并监控租约，覆盖 preparing/setup；准备/恢复正确版本的 Session 和本地控制器，缺必要持久后端拒绝。获取中断时逆序清理或留下可恢复初始化阶段。
3. inputId/role/内容幂等接纳并分配 inputSeq；Session 输入事件与接收确认在同一 PG 事务校验 fence/lease/预期序号后提交，之后通知驱动。不将 followup 返回当作持久确认；驱动处理与业务完成另由 checkpoint/receipt 表示，有待处理输入/恢复工作时不因 idle 结算。
4. 模型/工具调用均从可信 holder 获取 expectedFence；原子 beginDispatch 后只有 new 可外部调用。
5. 同一 call/attempt 收集结果；按块归并流、保持 usage/outcome；写 receipt 时与接管事务互斥校验 lease/fence。
6. receipt 持久提交后才向循环交付可推进的终局；UI 暂态流不授权后续工具副作用。
7. 业务终态按未决调用、输出、错误和取消事实 CAS；投影失败单独重试。
8. 关准入、settle/flush（仅合法 writer）、释放 scope/资源、release writer，最后清除 timer/listener；失败保留 cleanup 线索。

独立 Session 用自身行租约，不伪造 Run。图执行复用现有 GraphDriver/GraphRunDriver，以持久图 checkpoint 和同一派发权威恢复，不要求纯图流程拥有虚假对话 Session。输入旧 delivered_at 不能直接当成新确认；具体去重、对账和恢复见[契约第 5 节](../../runtime/KEECO-CONTRACTS.md)。

## 3. 派发分支

| 返回             | 处理                                                   |
| ---------------- | ------------------------------------------------------ |
| new              | 按取得的 attempt/fence 实际派发                        |
| completed        | 按原 outcome 重放结果/部分输出/错误/取消，不再外部调用 |
| in-flight        | 等待/观察合法持有者，不并行启动第二次                  |
| external-unknown | 阻断盲重试，结合外部幂等/对账解决                      |
| refused          | 明确原因且无本次新副作用                               |

续租 false 和异常都使旧 holder 进入 lease-lost：立即关闭派发、取消可取消工作、拒绝 Session/receipt/终态迟到写。不能把数据库最新 fence 借给旧 Agent。

## 4. 故障与恢复

- intent 后崩溃不自动认定“未执行”；只有事实证明未发生副作用时可安全重试。
- receipt 后 Session/投影失败以同一回执恢复，不能重新调用工具/模型。
- 流 delta 与全量 block-end 只计一次；failed/cancelled 重放不产生默认成功 finish。
- create/setup/flush/close 任一步失败保留归属与重试信息；不先删句柄再吞错。
- 真实 Run 结束与资源释放是两种状态；release 失败不改变已确定 outcome。
- 恢复固定旧 publication/上下文 pin；不拿新 workspace 代码补旧归档。
- 数据库改名以新增迁移处理，详见主规格第 9 节；历史 payload 和不可变摘要不全局替换。

## 5. 最终证明

使用默认生产装配、真实 PostgreSQL、独立进程及模型 HTTP/SSE fixture，覆盖输入/intent/receipt/Session 各崩溃窗口、双 API/Worker、过期持有者重新派发与迟到写、取消、清理失败、重启和流结果一致。

内存 adapter 可验证局部协议但不证明生产恢复；全部开发完成后统一执行 V57—V80、关联业务场景及 A01—A12。本次文档重写没有执行它们。
