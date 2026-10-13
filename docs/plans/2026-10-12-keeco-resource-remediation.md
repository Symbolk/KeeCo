# KeeCo 并发、性能、资源、存储整改计划

依据：[当前实现审计](../reviews/2026-10-12-keeco-concurrency-resource-storage-audit.md)。本文件是整改提案，**不代表已实现或已上线**。生产数据变更、历史回收和部署另行执行受控流程。

2026-10-13 实施进展：四项 P1 已修复；本轮补齐完整运行状态检查点恢复、跨实例资源公平准入和外部沙箱内核资源限制，隔离回归去重 254 项通过。本地已迁移至 0249，8080 运行当前工作区代码。最小历史工作集、受信插件独立进程、持久挂载 quota 和长时容量认证仍未完成；详见 [实施与验收记录](../reviews/2026-10-13-keeco-resource-remediation-implementation.md)。

## 第一批：正确性，完成后再开启更激进的回收/并发

| 顺序 | 对应问题           | 主要落点                                                 | 交付与验收门槛                                                                                                     |
| ---- | ------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1    | F1 P1 附件误删     | artifacts service/meta/blob、新增前向迁移                | blob 发布/保留/引用/待删状态有统一协调；真实 PG 双实例＋隔离文件目录/S3 替身强制交错；available 永不指向被误删内容 |
| 2    | F2 P1 释放误判     | cordis fiber、plugins mount/owner-release、harness drain | 尽力完成所有清理，聚合错误；真实底层错误可达 releaseFailed；超时不记成功；资源确认与重试证据                       |
| 3    | F3 P1 自动归档失效 | api app tick、traces archive、任务认领                   | 明确 apply=true、多 tenant 轮转、跨实例 lease、有限批次与进度；集成测试从 tick 到冷热账本，不只测归档函数          |
| 4    | F4 P1 预算超额     | model-governance、quota PG/Redis、usage                  | reserve/settle/release 幂等协议；所有共享 provider 路径使用同一资源预算；流式中断/未知 usage/crash 可结算          |

依赖：F1 通过前不启用并行 Artifact GC；F2 的失败信号修复应先于自动重启/释放重试；F4 完成前不得把 TPM/日消费阈值宣传为严格上限。自动 trace 归档不依赖 artifact GC，但需单独验证对象账本一致性。

## 第二批：持续运行与扩容

| 顺序 | 对应问题           | 主要落点                                                                 | 交付与验收门槛                                                                                              |
| ---- | ------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| 5    | F5 P2 核心热更新   | cordis fiber/events                                                      | revision 失效控制、钩子 effect 绑定、next 单次调用；loading/update/restart/dispose 交错与千次生命周期回归   |
| 6    | F6 P2 全量历史     | session context、plugin-platform session-persistence、harness agent-loop | 摘要/快照锚点＋增量读、按字节重放、冷恢复并发槽；长历史权限/fork/压缩不失真                                 |
| 7    | F7 P2 流式积压     | api session-events、SessionPreviewHub                                    | preview 合并与字节上限、权限超时、缓存淘汰、慢连接强制终止；持久事件 cursor 可恢复                          |
| 8    | F8 P2 全局资源准入 | session admission、run orchestrator、dispatcher、gateway/workflow        | 入口覆盖表，队列和执行分别计额；normal/debug/bridge 一致受控；按用户/资源公平，明确 executionAuthority 分片 |
| 9    | F9 P2 回收闭环     | artifacts GC、app/worker 调度、存储预算                                  | 修 F1 后接定时器，上传租约与过期状态，分页枚举/批量引用，回收进度；单对象和总量双预算                       |
| 10   | F10 P2 CPU/隔离    | traces codec、execution targets、部署资源策略                            | 异步压缩/进程隔离、真实 CPU/RSS/PID/FD/磁盘预算；不会因同步任务长时间阻塞 API/租约续租                      |

每批保留数据库迁移向前兼容性和回滚方案；KeeCo 实体新增 ID 遵守 `@keeco/ids.newEntityId()`，不重写既有实体身份。企业资源预算依附资源和操作，不将全部个人会话/记忆归入企业。

## 容量验收方案

先定义业务 SLO 与基础预算，再测试；不从源码猜一个用户容量数字。建议场景矩阵：

1. 并发：1/4/16/64 个会话，分别混合普通 Agent、bridge Agent、workflow、直接 gateway；两个用户争抢同资源，增加第二 API/worker 验证总预算不翻倍。
2. 历史：1千/1万/10万条会话事实，含有效摘要、无摘要、fork、收窄历史权限；比较增量构造与冷恢复。
3. 下游故障：模型慢/超时、DB 延迟/断连、权限检查挂起、客户端不读、对象写完成但元数据失败、disposer 拒绝/永不返回。
4. 资源：沙箱创建达上限、长输出、CPU 密集任务、大对象上传、磁盘预算耗尽、对象存储失败；验证拒绝与取消不损伤已提交数据。
5. 长时运行：反复插件升级/卸载、会话结束、SSE 断开与重连，检查 settled 后 RSS/句柄/子进程/钩子/缓存基线；有界保留与永久增长分开统计。

持续采集：API p50/p95/p99、event-loop delay/utilization、RSS/heap/external、活跃/排队任务数量与字节/最老年龄、PG pool active/idle/waiting 与 SQL/锁等待、lease 续租尾延迟、blob/临时文件/热冷表大小、归档/GC backlog、预算预留与释放差额、未确认清理数量。

安全验收边界遵守 `scripts/acceptance/README.md`：独立测试 DB 临时 schema、独立附件目录和 cookie 名称；最后清理。不得向日常共享库写入测试实体，不以生产维护脚本充当压测工具。部署验收必须核对实际进程工作目录与 8080→4310→5173 当前工作区链路。

完成定义：每项修复有可失败的行为测试、跨边界故障注入和对应指标；修复前复现失败、修复后不再出现。容量报告单独记录硬件、实例数、执行目标、DB/对象存储与样本分布，只在已测试范围内给出容量结论。
