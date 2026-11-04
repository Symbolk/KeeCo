# 系统运行隔离与可靠性研判

## 任务与范围

- 用户原话：现在，我需要做出研判，整套系统是否已经在一个隔离可靠的环境内运行。
- 设计图：无。
- 验收：核查当前工作区代码、实际本机进程与非敏感配置；区分已落实边界、已发现缺口、未验证范围；给出是否可作整体保证的明确结论和补齐条件。
- 不做：修改运行配置、重启日常服务、写入日常数据库、执行不可信载荷、模拟模型调用、将历史提案或测试记录当作当前验收。远端生产、测试服务器及已发布客户端无当前运行证据时不得推断。
- 工作区存在大量其他任务改动；本次仅新增本记录，结论基于审计时快照。

## 进度

- [x] 读取安全审计技能及任务约束。
- [x] 实际进程、网络入口、存储与凭据边界的定向核查。
- [x] 原生执行、插件/工具和外部智能体隔离链路的定向核查。
- [x] 授权、失败关闭、恢复与验收证据的分级记录。
- [x] 最终结论及必要补齐项。

## 结论

**不能认定整套系统已经处于完整、可靠的隔离环境。当前是受信宿主直接运行、部分执行路径实施强制隔离、部分扩展路径仍依赖准入与程序自身约束的混合状态。**

本结论针对 2026-10-30 当前 Mac 工作区与本机服务。已发现的标准 MCP 直接启动和外部协议进程路径足以否定“所有执行都已受 OS 隔离”的全称保证；不表示已发生越权或数据泄露，也不表示当前正在运行这些扩展。未枚举用户已安装插件、未读取会话与凭据。

正确验收目标是：受信核心拥有必要权力，每一条不可信执行路径都受到可验证的文件、网络、凭据和资源边界约束；无需将 UI、数据库和所有外部服务塞入同一容器。Cordis 生命周期、进程拆分、运行账本、操作审批和 OS 沙箱分别解决不同问题，不能互相替代。

## 1. 实际运行证据

- API 进程 PID 98073，以 `zhpeng` 用户运行，工作目录为本仓库；父进程 PID 98068 是本工作区 Electron。API 监听 `127.0.0.1:4310`，打开 `~/.keeco-dev/data/keeco.sqlite3-shm`。
- Vite PID 75523，工作目录为本仓库 `src/client`，监听 `127.0.0.1:5173`；Node 路径为 v24.18.0。8080 返回 HTTP 200，HTML 含 React Refresh 注入，确认开发前端在服务。
- `config/local.yaml` 是指向 `~/.keeco-dev/config.yaml` 的符号链接。白名单读取显示本地身份模式、4310 回环 origin、5173 upstream；未配置 `database` 段。运行 API 报告 `mode=personal-local`、`stage=execution`，健康接口报告 SQLite。
- 数据目录权限为 0700，SQLite 和配置文件为 0600。此权限隔离其他普通系统用户，**不能隔离同一系统用户下的未沙箱程序**。本次未读取数据库正文或密钥。
- 桌面监督器直接 `spawn` 后端，设置明确环境及 cwd，但没有在该处套 OS 沙箱：[backend-supervisor.ts](../../apps/desktop/src/backend-supervisor.ts:152)。受信核心直接运行本身不构成漏洞，但核心及同用户进程的信任范围必须明确。
- 抽查 5 个核心源码及 dist 时间戳，dist 均晚于源码；此检查及 cwd 只确认运行路径和有限构建新鲜度，不证明所有模块与全部未提交改动逐字节一致。

## 2. 已有保障与边界

| 层面               | 本轮证据                                                                                                                                                                    | 能证明的范围                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 桌面渲染器         | `main.ts:622` 设置 contextIsolation、sandbox、关闭 Node 集成；窗口安全源代码测试通过                                                                                        | 渲染器与宿主的设计边界及导航、权限、IPC 判定逻辑；未做安装包攻击测试                                    |
| HTTP 本机入口      | `local-default-auth.ts:93` 校验 socket、Host、Origin、Forwarded/X-Forwarded-For；实际无会话 `/api/v1/me` 返回 401，foreign Origin 返回 403，非回环 X-Forwarded-For 返回 403 | 已测入口拒绝，不是所有 API 逐项授权证明                                                                 |
| 项目命令           | `local-code-sandbox.ts:45` 每次检查 Docker；`local-snapshot-sandbox.ts:154` 创建无网络、只读根、无 host bind mount、降权、CPU/内存/PID 限制容器；不可用时抛错               | 当前源码存在强制隔离及失败关闭；Docker Server 29.5.2 和项目镜像存在，本次未运行容器逃逸或模型执行验收   |
| 图计算与受限 stdio | `graph/sandbox.ts:17` 使用 IsolatedProcessTarget；`sandbox-policy.ts` 定义 Seatbelt 白名单和受控出口                                                                        | 部分路径有 OS 控制；本机能力探测报告 CPU/process/wall-clock 支持、memory 不支持；探测不是全路径越界测试 |
| 数据持久化         | `sqlite-worker.ts:23` 使用 WAL、synchronous FULL、外键和 busy timeout；在线备份代码核验完整性                                                                               | 持久与恢复机制存在；本轮未进行故障注入或恢复演练                                                        |
| 运行恢复           | 进程监督源代码测试验证 CPU 阻塞后替换子进程、退出确认；当前维护状态报告 8 个恢复点、lastError=null                                                                          | 有局部故障恢复证据；未证明端到端任务不重放副作用、磁盘灾难后可恢复                                      |

### 网络暴露需准确描述

Nginx 实际还监听非回环地址 `100.88.137.67:8080/8443`；其 API location 代理至 4310，保留 Host 并追加 X-Forwarded-For。后端并非仅靠 socket 判断，当前有上表所述回环来源保护，不能把监听本身认定为业务 API 已泄露。

本机从非回环地址访问的只读请求返回 curl HTTP 000（请求失败），不能当作远端访问控制通过。尚未从另一台机器验证该入口或核查其网络 ACL。另观察到 API 进程在局域网地址监听 60769；连接服务的 peer TLS 实现要求 TLS 1.3、客户端证书，并由业务层核对配对关系（未知自签名客户端仅允许配对流程）。本次未进行对端握手/撤权验收，不将该端口归为无认证服务，也不推定已验证安全。

## 3. 阻止整体通过的具体缺口

### 高：标准 MCP 插件并非 OS 沙箱执行

- 本地装配调用 `createStandardStdioHost`：[local-standard-plugins.ts](../../apps/api/src/local-standard-plugins.ts:57)。
- 已批准包经过校验后被标记为 `approved-package-process`，最终调用 `createNodeProcessHost`：[standard-stdio-host.ts](../../packages/protocol-mcp/src/standard-stdio-host.ts:279)、[standard-stdio-host.ts](../../packages/protocol-mcp/src/standard-stdio-host.ts:303)。
- 实际执行为普通 `spawn`，有显式环境与 shell=false，但未设置 OS 文件/网络限制：[process-host.ts](../../packages/protocol-mcp/src/process-host.ts:71)。
- 文件权限仍属于宿主系统用户；cwd 和干净环境不能阻止程序通过绝对路径访问同用户可读文件或自行建立网络连接。因此“获准安装/调用”等于允许执行，不等于副作用已被沙箱强制限制。是否存在恶意插件未作判断。
- `close()` 对直接 child 发送 SIGTERM/SIGKILL 并等待退出（同文件 115 起），该代码不能单独证明任意派生进程均已退出；尚未做派生进程逃逸/取消实验。

### 高：外部智能体执行边界不一致

- Claude 适配通过 `runClaudeProcess → spawnProtocolProcess` 启动；后者明确只是生命周期所有权，不是 OS 沙箱：[claude-process.ts](../../packages/plugins/src/builtin/external-agents/claude-process.ts:20)、[protocol-process.ts](../../packages/agent-runtime/src/execution/protocol-process.ts:5)。
- CLI 的 restricted/safe-mode、工具白名单及 dontAsk 是对端接口限制，不能据此证明操作系统强制文件与网络隔离。
- OpenCode 路径使用 `IsolatedStdioHost`，不能把这一条路径的保障推广给全部适配器。
- A2A/远端原有运行时只能对 KeeCo 掌握的资源执行点作保证；对方内部文件、凭据、网络和私有状态不自动进入 KeeCo 的强制控制范围。

### 中：资源隔离与跨平台覆盖不完整

本机 `probePlatformIsolation()` 实测返回 macOS Seatbelt、CPU 限制可用、`memoryLimits=false`。源码对不支持的内存限制要求明确拒绝，这是正确的失败行为，但仍意味着该执行宿主没有已验证的内存硬限额。该适配在非 macOS 上返回不可用；项目 Docker 是另一条路径，不能替代 Windows/Linux 每个调用点的覆盖证明。

### 中：当前恢复点不等于灾难恢复

运行状态明确返回 `diskScope=same-disk`，8 个恢复点，周期 6 小时。代码也明确是同盘快照：[local-maintenance.ts](../../apps/api/src/local-maintenance.ts:8)。该机制能为部分逻辑损坏/误操作提供恢复基础；不能证明磁盘损坏、设备丢失、密钥丢失时可恢复。本次未检查用户是否另有系统级异盘备份，不声称完全没有备份。

## 4. 本轮验证与未验证项

- 运行 `vitest run tests/plugin-process-isolation.test.ts tests/desktop-window-security.test.ts`：**2 文件、19 测试通过**。两者直接导入源码；前者启动自有临时进程，后者使用 Electron 接口替身验证窗口判定，不访问日常业务数据库，不调用模型。
- 实际只读检查：进程/cwd/监听地址、指定配置白名单、文件权限、Docker Server/镜像、8080 HTML、健康与能力状态、未认证及来源拒绝。
- 平台探测只证明适配器报告的能力；其中 Seatbelt 可用性检测包含文件存在性判断，不等同于已经对真实每个沙箱完成恶意越界测试。
- 未运行 npm run check、全套 PG/SQLite 隔离测试、真实模型及工具完整链路、内存/磁盘耗尽、进程树逃逸、断电恢复、备份异机恢复、跨租户撤权、Windows/iOS/Android 安装包验证、云端生产/测试部署检查。日常服务未被主动重启，运行配置和业务数据未修改。
- 本次是架构与运行现状研判，不是安全认证或全系统渗透测试；源码存在和局部测试通过均未被记为全系统验收通过。

## 5. 达到“隔离可靠”结论所需的下一步

1. 先列齐所有启动入口及运行模式，将每条路径标为受信核心、OS 隔离执行、或边界外远端执行；把标准 MCP 的普通宿主进程路径纳入明确的信任决策，非受信包在支持的沙箱不可用时拒绝启动。
2. 为所有可执行扩展落实并验收文件白名单、网络出口、最小凭据、CPU/内存/PID/时限，以及整个派生进程树的取消确认；能力不支持时如实禁用对应要求，不能把审批当作隔离。
3. 在独立 SQLite/临时 PG schema、附件目录、cookie 内，验证原生 Agent→模型→工具→插件→子任务每一步授权、撤销和审计；模型行为必须走现有真实网关、授权与计量，缺配置则报告阻塞。
4. 从真实远端验证 Nginx 与 peer 入口的认证/拒绝边界；补齐越界读写、未批准出口、取消后副作用、进程崩溃与恢复不重复执行等负向测试。
5. 独立验收备份内容、附件和密钥恢复策略，并在另一目录/设备完成恢复演练；明确 RPO/RTO 后才能承诺恢复可靠性。

这些是下一轮整改与验收条件，本次没有擅自变更安全策略、停用插件或启动整改。
