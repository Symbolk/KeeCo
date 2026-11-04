# 资源整改续批实施与部署

日期：2026-10-13。承接[前批实施记录](2026-10-13-keeco-resource-remediation-implementation.md)和[续批计划](../plans/2026-10-13-resource-remediation-continuation.md)。本记录替代前批关于“远端仍停止”“检查点保存完整历史”“没有持久挂载配额”的状态；不代表所有插件和所有端的存储实现已经完成。

## 本轮实现

| 事项            | 已实现与验证                                                                                                                                                                                                                                                                          | 仍有边界                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 最小工作集恢复  | Session v2 检查点保留活动消息面、折叠状态、未完成调用、未确认输入尾部和绝对事件游标。Map 保存驻留事件，不分配随生命周期增长的稀疏数组。落盘确认后淘汰旧驻留事实；冷回放按页折叠和淘汰。10 万条已完成 turn 事实仅保留 2 条驻留事实，检查点小于 4 KiB。                                 | 活动上下文自身仍受字节预算限制。注册自定义 `messageProjections` 函数的扩展使用旧的有界完整回放，不能声称所有未知插件都支持最小恢复。                                                                                |
| 历史完整性      | 权威历史仍保存在 PG / SQLite。`workingEvents()` 明确表示当前执行视图；历史读取 `readHistory()` 分页走持久端口；`forkStored()` 精确恢复历史切点。同步读取已淘汰历史明确失败，不返回残缺结果。                                                                                          | 单次历史读取/分叉仍有 16 MiB 上限；不是无限导出接口。旧同步 fork 在缺失历史时必须改用异步端口。                                                                                                                     |
| 插件进程隔离    | TCP 入口与 Cordis/plugin-host 分属父子进程。子进程默认 1 GiB V8 heap；有限连接转交、心跳监控、卡死强杀、确认退出后重启与退避。原始 socket 转交保留对端地址及 HTTP upgrade/流语义。真实 CPU 死循环测试确认入口继续运行、旧 PID 退出后才出现替代进程。                                  | **隔离单位是整个插件宿主，尚不是每个插件一个进程。** 受信插件仍共享子进程及其权限；一个插件卡死会重启这个宿主。不可信代码必须进独立沙箱，不能把这个机制称为不可信插件安全边界。                                     |
| 持久挂载配额    | 远端测试附件 / 项目目录各 4 GiB、262144 inode；插件配置 256 MiB、16384 inode，使用预分配 ext4 镜像独立挂载。迁移校验文件副本，保留旧目录和 fstab 备份。API 启动核查实际文件系统容量，挂载缺失会拒绝启动。独立文件系统真实触发字节及 inode 的 ENOSPC。                                 | **硬配额按卷共享，不按用户或项目独立分配。** ext4 元数据占用后实际可用容量小于镜像标称容量。备份保留和容量预警仍需治理；不要把启动检查当作运行期容量预测。                                                          |
| SQLite 存储推进 | 新增 `SqliteSessionPersistence`，接入真实 Harness SessionPersistence / AgentFactory。逐事件存储、分页读、writer fence、原子 CAS 回滚、检查点、关闭排空、崩溃 writer 恢复；迁移校验和、迁移前在线备份、拒绝覆盖备份与更新版本。新增普通 Cordis 装配的 `desktop-lite-storage` profile。 | 这是 **desktop-lite 的存储部分**。应用 SessionStore / RunStore / outbox、身份、模型目录、记忆、系统密钥库、移动端驱动及升级导入没有因此自动完成。旧的无校验和迁移记录明确拒绝，需要受控基线迁移，不能静默视为可信。 |

SQLite 仍由受信宿主持有文件及 OS owner 锁，单 worker 串行 SQL；不会将实体 ID 生成转移到前端，不引入 PG↔SQLite 行复制。数据库关闭先排空领域句柄，避免 Cordis 先释放存储服务时丢失待写事件。在线备份恢复、版本拒绝、真实 AgentFactory 创建/释放/恢复和 profile 释放均有回归。

## 隔离验收

本批合并去重结果：**32 个测试文件，249 项通过，0 失败，2 项真实 S3 测试跳过**。数据来源为 28 文件 / 231 项既有整改回归、3 文件 / 6 项新增回归、S3 本地协议 12 项；不累加重复执行。同一文件如重跑，以后一次结果为准。后端构建、选择范围的测试类型检查及 ESLint 通过；远端镜像完成整个 Docker 构建。未运行会写日常共享库的历史全量验收。

- 本地 PG 回归用 `.local/test-database.yaml` 的独立 TEST 库和临时 schema；SQLite 用临时目录。检查点回归 schema 清理后为 0。
- 镜像验收额外创建独立 PostgreSQL 容器、临时 schema、附件目录、cookie、确定性模型和专用 OpenSandbox server。使用最终 API 镜像的真实 `index.js` → plugin-host 启动链路，客户端定义来自真实前端工厂的 esbuild bundle，未手写替代图。
- 正式 HTTP 登录、模型发布、智能体调试、真实沙箱文件写/命令/读、禁止外网和成功终态通过，共 5 次模型替身调用。不调用收费模型，不评价模型自然语言决策质量。
- 沙箱内真实耗尽 FD、PID、临时文件系统，观察 CPU throttling、内存 OOM kill，验证根目录只读。子任务 OOM 后沙箱服务仍能响应。
- 持久配额在独立 64 MiB / 128 inode 文件系统验收，分别观察字节和 inode 的 ENOSPC，不向日常持久卷填充测试文件。
- 测试 API、数据库、沙箱及专用控制服务、私有测试配置均清理；业务卷迁移的原目录副本有意保留，不能当作临时测试垃圾删除。

证据：[summary.json](evidence/2026-10-13-resource-remediation-continuation/summary.json)、[镜像验收](evidence/2026-10-13-resource-remediation-continuation/image-acceptance.log)、[沙箱内核限制](evidence/2026-10-13-resource-remediation-continuation/sandbox-limits.log)、[持久配额](evidence/2026-10-13-resource-remediation-continuation/persistent-quota-kernel.json)。重复入口是 `scripts/acceptance/resource-remediation.mjs`；镜像启动验收使用 `agent-studio-browser.mjs --verify --supervised --definition-fixture <真实工厂 bundle> --opensandbox-config <私有测试配置>`。

## 部署与本地运行

远端测试 API 已恢复，内网及 `https://testplatform.tlaic.ac.cn/health/ready` 返回 `independent-execution-c4d22648a8a0`。

- API 镜像：`keeco:test-resource-20261013-c4d22648a8a0`；2 CPU / 2 GiB、无额外 swap、256 PID、4096 FD、256 MiB tmp、只读根目录和日志轮转。
- OpenSandbox server：`keeco/opensandbox-server:resource-037a9b36401d`；workspace：`keeco/opensandbox-workspace:resource-e99165213607`。均由已验收 image ID 固定命名。控制服务另加 1 CPU / 512 MiB、无额外 swap、128 PID、4096 FD、64 MiB tmp 和 3 × 10 MiB 日志轮转；工作负载继续执行已有沙箱资源约束。
- 当前部署配置另存 `/mnt/user/zhoupeng/keeco-test/shared/deployment-resource-20261013/compose.yaml`，私有 env/config 仍在 shared，旧副本保留。未重写不可变镜像构建快照，也未修改另一个正式站点。
- 本地仍由当前工作区的 `scripts/dev.ts` 管理编译、API 父子进程和 Vite；8080 → 4310 → 5173，页面含 `/@vite/client`，进程 cwd 已核验。没有切换到 `.local/service-releases` 或其他检出目录。
- 远端只部署本轮已验收的固定源码快照。构建后工作区还有并行的前端编辑，本地 Vite 持续呈现这些最新编辑；不能把开发健康接口中的快照标签当作全部工作区文件不再变化的证明。差异清单及进程证据在 [local-runtime.json](evidence/2026-10-13-resource-remediation-continuation/local-runtime.json)，远端实际资源设置在 [remote-runtime.json](evidence/2026-10-13-resource-remediation-continuation/remote-runtime.json)。

## 后续整改顺序

1. 为确需单独故障域的插件定义异步 RPC 端口和能力白名单，再按插件拆宿主；不能直接跨进程代理现有同步 Cordis 服务并假装语义不变。
2. 按多端存储设计补齐 SQLite 应用 Session / Run / outbox 与身份、模型配置端口，随后验收无 PG 的个人使用闭环；之后再推进移动端驱动和导入协议。
3. 为共享持久卷增加容量预警、备份保留策略及按项目的 admission/配额；执行长期多用户负载和故障恢复演练。

以上属于明确的后续架构工作，不作为本轮已完成项计数。
