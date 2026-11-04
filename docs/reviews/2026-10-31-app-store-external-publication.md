# 外部包受信接收、扫描与发布实施记录

## 本次原始要求与验收边界

控制线程任务原文：Implement Task3c2c2 external trusted intake + durable real scans + publication in existing AppStore。完整逐项要求与固定决策保存在 `.superpowers/sdd/2026-10-31-app-store-implementation/task-3c2c2-brief.md`，实现、复核与交接均须重读，不能据本摘要裁剪。

验收：完整不可变字节清单经现有 ArtifactService 留存，真实固定引擎扫描，再经现有 AppStore 原子准入发布；SQLite 与独立临时 PostgreSQL schema，以及本机和 Web 实际根路由。包含身份、企业管理凭据、默认私有、逐版本范围、重启、幂等、取消/租约/迟到完成、撤回/撤销、GC、真实阻断内容、来源/规则/引擎漂移和 7 日时效。每个 skill 独立映射，扫描绑定完整包；发布不是安装或可执行证明。本任务没有设计图，不涉及 UI。

不做：运行准备/调用能力、商店 UI、完整目标验收、其他平台引擎分发。禁止模拟扫描成功、日常数据/配置修改、提交/部署、子智能体。已有并发改动保留。

## 控制线程架构裁决

- 请求仅等待有界字节持久化，返回 202 后异步扫描。上传前先持久化意图。崩溃时未落盘字节标记 awaiting-upload，由相同请求重放续传；已全部落盘自动恢复。
- 每个真实 AppStoreOwner 唯一持久 UUIDv7 artifactPartitionId，使用同一个 ArtifactService，避免按来源分区绕过配额。它不是身份/租户主体，不写 identity_tenants，也不接受/公开为 HTTP 参数。原真实租户、成员/用户和上传者证据分别记录。
- 两种数据库通过现有 ArtifactReferenceRetainer 读取 AppStore 持久文件引用保护字节；保留原有引用保护，不新建字节或引用权威。
- 外部来源为显式版本化 external-upload-v1/external-v3，保留 native-v1/developer-v2。来源只证明接收的身份与字节，签名 absent，不冒充作者/签名验证。
- 逐组件持久发布结果与观测头围栏；异步扫描租约、控制代与提交围栏；相同内容重新扫描不能重发旧头。

## 进度

- 已完成只读接口核对与控制线程架构检查点，获得实施授权。
- 已开始实际本机路由 RED 验证；生产代码尚未修改。
- 未完成：所有生产实现、PG/根路由/隔离/恢复验收、检查和独立复核。

## 实现与分块验证进度

- 已实现 external-v3 来源映射与逐组件准入、原始输入/观测头围栏；既有 native/developer 字节保持原格式。
- 已实现两种持久工作流适配、租约/续期/控制代、加密上传代与引用保护。Controller 补充要求：使用现有 SecretsBox/SecretsAccess，拒绝开发回退密钥；每个文件 AAD 绑定真实所有者、接收 ID、路径与原摘要。原始字节仅在有界内存/私有扫描临时目录出现。
- 已实现实际本机/Web 根的显式接收、列表、详情、重试、取消、重新扫描、来源撤销。默认私有；管理作用域经现有独立凭据与权限校验。
- 已实现 Identity 自有管理凭据非秘密引用验证。异步发布重查账户会话、原管理会话、凭据版本、有效期、撤销和当前成员/权限；失效进入 awaiting-authorization。新管理员重新授权不改写原上传者与发布意图。
- 真实扫描：领域首条用例通过；实际本机根和实际 Web/PostgreSQL 根均通过扫描、发布、重启重放。Web 路由另验证私有附件不能由旧租户 Artifact API 读到，以及明确公开更新后的旧私有版本不可读取。
- 真实企业用例通过：伪造/错账号/撤销/过期/来源账号会话撤销引用、撤销后的待授权、上传者离开与另一个管理员恢复。
- 第一轮边界 3 通过/4 失败是测试时间被固定在真实扫描完成之前，生产拒绝正确；改为随实际时间推进的偏移时钟后 9/9 通过。发现并保留实际缺陷 RED：四个失去租约的中断加密上传会耗尽原 ArtifactService 配额；使用该服务 retireMaterial 退役旧代后 focused GREEN。
- 尚未完成：当前扩展恢复/撤销回归、完整受影响编译/范围 lint/格式/边界检查、既有来源回归及独立复核。没有据此宣称完整目标或运行准备已验收。

## 冻结复核状态（2026-10-31）

实现已完成，交控制线程独立复核；不代表整项目、安装准备或运行能力完成。最终受影响回归为 15 文件 100 测试中 99 通过、1 失败；失败来自既有管理凭据测试使用旧 model name 对象结构。仅修正该 fixture 后，加上最新授权原子性、状态恢复标记及销毁来源保护，focused post-fix 4 文件 31/31 通过，退出 0。既有 native/Agent 来源、根、生命周期测试在上述受影响回归中通过。

最终 AppStore/config/identity 引用编译、范围 ESLint、范围 Prettier 与架构边界检查退出 0。最终 API 根编译退出 2：并发 OfficeTemplatePort 要求 revisionNumber，但 OfficeTemplateCatalog.resolve 声明尚未包含，造成 Office 与下游根类型错误；本任务未修改这些 Office 实现。早先根编译成功仅属历史证据。

补齐明确加密验收：单个 focused 文件 3/3，退出 0。实际 ArtifactService 密文针对 owner kind/ID、intake ID、path、raw digest 的 AAD 替换均失败；真实 SecretsBox 轮换后的旧密钥可读、移除旧密钥拒绝，以及 SecretsAccess 缺失密钥和 active DEV_FALLBACK 的 seal/open 拒绝均通过。无生产修正或日常密钥链访问。

待复核与明确未验证项：独立审查；自动 7 日刷新与安装体验、未来准备/调用端消费同一来源时效端口、其他平台扫描器交付、UI/浏览器、全量 check。详见 task-3c2c2-report.md 及 task-3c2c2-files.json。

## 独立复核修复第 1 轮（2026-10-31）

独立复核指出两项 Important：已准入后取消/投影写失败导致组件结果不真实，以及前 100 条废弃上传饿死后续已完整留存任务。两项均在 SQLite 和真实临时 PostgreSQL 中复现行为 RED。第一轮另有两项测试 helper 导出错误，单独记为测试问题，不充当恢复缺陷证据。

修复使用现有不可变 source/admission 权威只读推导历史组件结果，新增 publicationStatus 区分历史发布聚合与工作流 status/failure；取消/撤销保持原状态，GET 不写状态，不重新发布或恢复撤回头。工作者修补投影仍受原租约/代/尝试围栏约束。恢复改为每轮固定高水位的 100 条 keyset 页，公平跳过失败/活跃租约，持续新到达不阻止回访，重启从持久状态开始新遍历；未接收字节仍须相同输入重放。

最终 focused 4 文件 23/23、退出 0、135.47 秒；包含两种存储真实准入后取消、投影写失败、撤回/撤销后重启读取、只读 list/detail、完整留存恢复、100 条持续到达与旧租约回访，以及既有外部边界/PG 工作流。AppStore 引用编译、5 文件 lint/format 均退出 0。无最终排除/不可用跳过；未重跑全根/广泛套件。原 Office 根编译失败保留为历史未解决验证证据，本轮不宣称其并发最新状态。修复冻结报告追加在 task-3c2c2-report.md，精确范围与哈希见 task-3c2c2-fix-1-files.json，等待独立范围复核。

## 独立复核修复第 2 轮（2026-10-31）

第 1 轮复核确认 I2 公平恢复关闭，但 I1 因 N1 仍未关闭：历史组件读取调用 live publicationBinding，catalog.revokeVersion 后 detail/list 与已提交 source revoke 的响应报错。新增两种实际存储回归均观察 RED；同一测试补充观察 direct verify 接受撤销前 binding 的现有 live-port 缺口。

修复仅改 external-publication-source.ts：历史路径比较实际不可变版本与准确来源定义、显式拒绝非空依赖/不一致版本、按现有摘要规则形成单节点历史 binding 并比较原 admission；不再要求当前版本/头/扫描有效性。live verify 则明确拒绝缺失或已撤销版本，shared admission.ts/publicationBinding 未改。GET 不写状态，原历史 receipt、取消工作流和 published 聚合共存，头与版本不复活。fix1 工作流/公平恢复存储/status 类型与冻结快照逐字节一致。

最终 focused 4 文件 25/25、退出 0、139.69 秒；无最终排除/不可用跳过。包含新 revocation→detail/list/control/restart、live verify/revalidate/新 plan/旧 plan commit 拒绝，以及原取消/投影失败/公平队列与外部边界/PG 工作流。AppStore 编译、两个改动 TS 文件 lint/format 均退出 0。原 Office/全目标剩余门禁未重验或扩大范围。报告追加于 task-3c2c2-report.md；四路径精确基线/当前哈希见 task-3c2c2-fix-2-files.json，等待独立范围复核。
