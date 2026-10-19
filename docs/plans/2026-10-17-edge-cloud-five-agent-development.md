# 端云统一实施与五智能体研发交接

日期：2026-10-17。用户已明确授权：方案统一后，使用终端直接启动五个 Claude Code 会话，以 `/goal` 持续研发，权限模式为 `auto`；模型使用 `zai/glm-5.3`、`deepseek/deepseek-flash`。此授权不包含提交、推送、生产部署、历史数据迁移或改变日常服务运行目录。

## 1. 唯一实施路径

上位依据：[总设计](2026-10-14-edge-cloud-collaboration-design.md)、[协议](2026-10-14-edge-cloud-collaboration-protocols.md)、[交付验收](2026-10-14-edge-cloud-collaboration-delivery.md)、[阶段 A 文件级计划](2026-10-17-personal-local-persistence-implementation-plan.md)。本文补充 Electron 决策、五人文件所有权及执行关卡，不替代原 EC/T 编号，不建立另一运行状态账本。

统一顺序为：共享契约和宿主边界 → A1 本地数据 + Electron 宿主 → A2 本地执行 → B 授权访问/基本委托 → C 选择性同步 → D 持续执行/恢复；E 的移动和其他宿主按能力依赖及实际设备条件进入。连接不是本地首次使用的前置，M1 不等待 Run，基本委托不等待全量同步。

**用户最新范围纠正：要求整个体系，不是只要第一阶段。五个会话的持续目标覆盖三份设计全部 A-E 阶段及 EC-01 至 EC-09。A1/A2/Electron 只是前置里程碑，不能据此结束 goal、只交静态任务书或要求用户再次授权后续研发。** 每个阶段满足依赖和验收门禁后，A01 自动协调进入下一阶段；可独立的适配工作可以按依赖并行。后续研发授权不包含直接操作生产、真实用户账号迁移或擅自安装常驻服务。

完整目标包括桌面/Web/云服务、移动 M0/M1/M2、穿戴/受限 IoT/边缘网关的协议与适配路径。真机、OS、签名证书、实际 IoT 型号和发行政策无法从代码推断；缺这些条件时继续所有可实施的软件工作，并提出具体外部阻塞，保留未通过状态。不得用模拟器、接口占位或当前开发机结果宣称全部目标完成，也不得以一个硬件阻塞提前停止其他领域研发。

产品上本地无账号操作；后端保留稳定 accountId/default 初始化主体和授权。不要显示 default 登录状态、要求注册或个人/企业空间切换。外部认证、数据认领和上传分别授权。所有实体 ID 由受信数据所有者按 `@keeco/ids` UUID v7 分配；UI 无 UUID 生成。

## 2. Electron 宿主决策

决策：本批采用 Electron 作为桌面宿主实现路径，新增宿主代码归 `apps/desktop/`，不是把 Electron 放进共享业务包。当前开发机可作为一个验证环境，但不因此把 macOS/DMG 定为产品唯一或首发平台。Windows/macOS/Linux 的支持范围逐项记录，缺设备/签名证书的目标明确未验证。

```text
Electron Renderer：复用 src/client 前端，只消费浏览器安全契约
  | 同源业务 API + 最小白名单宿主桥接
Electron Main / Preload：窗口、系统接口、权限提示、后端进程生命周期
  | 私有控制通道，不把秘密塞进 argv/URL
受管理 Node 后端：同一 Cordis/Session/Run/领域服务
  | 单一 SQLite owner + FsBlobStore + 系统密钥库端口
  | 用户授权后的端云连接（后续批次）
云服务：同一领域契约 + 服务 Profile + PG/S3
```

- 后端先按随包独立 Node 24 进程设计，以匹配现有 `node:sqlite` worker 和工具链；确需使用 Electron utilityProcess 时，先验证实际 Node/ABI/worker/打包闭包，不能假定其内置 Node 等价。Electron 主进程不再装配第二根业务 Context。
- Renderer 关闭 Node 集成、开启 contextIsolation/sandbox；preload 只暴露具体操作，校验调用来源/frame、参数与授权。外链和外部内容不能获得宿主桥接，禁止任意 IPC、Shell、文件路径或 fetch 代理。
- 复用同源 API 语义，明确本地监听范围、动态端口、会话隔离、Host/Origin/CSRF 与进程认证；回环端口本身不是秘密或身份。不能关闭 webSecurity、通配 CORS 或把远程网页登录态当本地授权。
- 系统密钥库由宿主桥接，SecretsBox 仍在领域侧负责认证加密；主密钥不进入 renderer、日志、argv、普通配置或版本控制。密钥库不可用按实际能力锁定，不静默降级。
- 单实例防止重复数据库 owner；窗口关闭、托盘后台、完全退出分开。默认不安装系统常驻服务，完全退出应按既有 drain 顺序处理，不承诺退出后继续执行。
- 本地文件/命令和 Computer-use 是分别授权的能力，不因 Electron 存在就开放；项目 cwd 不等于沙箱，禁止沙箱失败回退宿主执行。
- Browser/Computer-use 复用[已有插件方案](2026-10-14-browser-computer-use-plugin-system-design.md)，不重写驱动/桌面租约。当前本地闭环不以完整 Computer-use 完成为前置。
- Electron/Node/原生依赖版本由 A05 提出可验证锁定清单，A01 单点处理清单和锁文件；签名、更新恢复、迁移回滚及备份纳入 T13，不把运行时 disabled 当产物裁剪。

历史依据：会话《评估 Electron 多端封装成本》(`01a128a8-7caa-7c22-aa0e-4d4a6a8587d0`) 最终已否定“服务端统一编排适用全部场景”；《更新并调研 PilotDeck》(`01a129a8-a92a-7c10-97af-568f7d862a0c`) 提供原生宿主/Driver 生命周期参考。旧联网包装成本和空间切换表述不沿用。Electron 官方依据：[进程模型](https://www.electronjs.org/docs/latest/tutorial/process-model)、[安全边界](https://www.electronjs.org/docs/latest/tutorial/security)。

## 3. 五会话分工与文件所有权

五个会话共享**当前工作区及未提交修改**，不创建缺失最新变更的 worktree，不切分支，不自动提交。并行通过明确所有权协调；不是文件系统安全隔离。已有其他研发会话的改动不能回退或抢占，重叠时在交接件中请求协调。

| 会话               | 模型                    | A 阶段起点（不是终点）                           | 写入所有权                                                                                                                                                                                          |
| ------------------ | ----------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01 总装与协调     | zai/glm-5.3             | T01、T10 组合部分、T12 API；依赖、集成、验收放行 | `packages/contracts/`、`packages/plugins/`（SQLite owner 除外）、`apps/api/`（host-key-provider 除外）、必要 `apps/cli/`；所有 package.json/tsconfig/exports 集成、根锁文件、全局状态账本           |
| A02 身份/存储/密钥 | zai/glm-5.3             | T02、T03 领域部分、T04、T13 数据基础             | `packages/storage/`、`packages/identity/`、`packages/secrets/`、`packages/config/`；`packages/plugins/src/composition/sqlite-owner.ts` 与 `desktop-lite.ts`                                         |
| A03 个人数据/模型  | deepseek/deepseek-flash | T05、T06、T07、T10 模型修订、T11 数据适配        | `packages/session/`（delegation* 除外）、`packages/artifacts/`、`packages/model-gateway/`、`packages/quota/`；execution-plane 的 session-messages*、session-resource-authority*、session-artifacts* |
| A04 执行/恢复      | zai/glm-5.3             | T08、T09、T11 执行部分                           | `packages/agent-runtime/`、`packages/plugin-platform/`、`packages/harness/` 必要中立端口、`packages/execution-plane/`（A03 指定文件除外）、session 的 delegation*                                   |
| A05 Electron/验收  | deepseek/deepseek-flash | T03 OS 桥接、T12 桌面/UI、T13 发行、T14 验收执行 | `apps/desktop/`、`apps/api/src/host-key-provider.ts`、必要 `src/client/`、`scripts/acceptance/personal-local-persistence.mjs`、`tests/helpers/personal-local.ts`、边界检查脚本的本批变更            |

特例优先于目录。A02/A03/A04/A05 不自行修改任何 package.json、tsconfig、根锁文件或包 index 导出，先把精确变更请求交 A01；A01 可将一个明确文件短时授权回原领域作者，必须先记录交接避免双方同时编辑。各自新测试按阶段 A 计划对应任务归作者；共享 acceptance/helper/现有跨域测试由 A05 持有，先请求后改。A05 不能把 Electron 业务再复制到 apps/api；A01 不能绕过领域插件另行 new 一套服务。

全程 B-E 对应：A01 连接装配/协议/API/云服务与全局协调，A02 设备信任/身份认领/授权/密钥，A03 材料/选择性同步/权威移交/资源退出，A04 委托/执行回执/预算恢复，A05 多宿主交互/移动/IoT宿主/发行/统一验收。继续沿用同一权威，不重建 SQLite Run 或同步数据库表。

后续文件所有权补充：A01 持有新连接/传输薄适配及服务部署模板；A03 持有原 Document/Memory 等资源领域本次所需的同步端口（不得重写正在进行的 Office/Memory 业务）；A05 持有未来 `apps/mobile/`、`apps/device-host/` 等宿主适配及跨端验收入口。具体新增路径由 A01 先盘点现有同职责代码再登记，不为满足目录名建立重复包。如果源码已迁到 builtin 插件目录，以现有职责对应的真实路径为准，A01 更新所有权映射，不恢复被移除的旧目录。

### 3.1 全阶段实现与验收责任

| 阶段 / 工作包               | 实际开发内容                                                                                                                                | 交接与继续条件                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| A / 01、03a、02a、02b       | 原 T01-T14 + Electron；本地无账号操作、持久数据与执行                                                                                       | A1/A2 的 L01-L21 是局部证据；通过后自动进入后续依赖，不结束整体 goal                                               |
| B / 04a、03b、04b、05a、06a | A01认证传输/配对入口/连接恢复；A02设备绑定、认领、冲突证明与撤销；A03单次材料提交；A04有限委托、目标接单/回执/取消；A05跨入口授权和接管视图 | 04a先于03b，04b后于03b；06a依赖03b/04b/05a与可用目标账本，不等待全量同步；安全门禁不能延期                         |
| C / 05b、05c                | A03逐资源快照/增量/冲突/墓碑/GC/权威移交；A01订阅及背压；A02授权变化及资源退出；A04不重演副作用；A05跨端冲突与离线状态                      | 单资源权威和去重证据完整；不能同步整库或凭设备时间覆盖；移交失败保持可恢复                                         |
| D / 06b、08                 | A04委托续签/硬期限/执行接管/追加预算对账；A02凭据轮换及撤销；A03备份、恢复、云退出；A01多副本/混合版本/运行诊断；A05故障与升级演练          | 未知外部动作不重发，未证明结束的费用不释放；旧任务版本固定且继续验权；操作和数据归属不混淆                         |
| E / 07、08、09              | A05桌面目标、移动M0/M1/M2及受限设备/网关宿主；A01中立SDK/能力装配，A02平台密钥与本地边界，A03设备数据适配，A04已支持的独立执行子集          | 按能力依赖进入A-D，不要求全阶段串行；不把Electron用于手机，不把Node worker拷到非Node宿主，后台/权限/安装按真机验证 |

验收范围是交付设计已有 **101 项 I/H/S/R/U 用例**以及后续新增的具体平台用例，不只是阶段 A 的 21 个 L 场景。A01 将每项映射到作者、依赖、用例实现、真实证据和未验证条件；这份覆盖清单进入既有交付/运行账本，不另建与其冲突的完成状态。缺少证据的目标不勾选完成。

## 4. 接口交接与波次

1. W0：五人先阅读 AGENTS.md、CLAUDE.md 和上述四份文档。A01 发布 `interfaces.md`，冻结 dataRoot/key-provider/SQLite owner、领域持久端口、能力 DTO、Session 执行桥接和启动依赖；其他人立即盘点并反馈具体签名，先做自有文件的独立部分，不自行创建跨域替代接口。
2. W1：A02 storage/identity，A03 artifacts/Session，A05 Electron 安全壳/进程及密钥库桥接，A04 Run/Harness 适配，A01共享入口/组合发布。依赖尚未可用时可以写契约和测试源，但不能挂内存占位、假 accepted 或宣称运行成功。
3. W2：A01 收齐 A1 静态交接，A05 准备隔离验收；若代码仍有其他批次进行，先完成当前开发批次，不边写边跑测试。A2 对齐 model/publication/Run/审批，所有作者完成变更后进入短暂全员写冻结。
4. W3：A01 在 `gate.md` 写入该批 `verification-authorized`、准确源码清单/摘要、必验用例和所有作者交接确认后，只有 A05 可执行统一构建/测试/隔离服务。不能以单人自评或文件存在代替放行。
5. W4：发现缺陷交原所有者修复，切回开发态；修复完成重新冻结、重新验收。源码在验收期间变化则本次证据失效。A01 核对 A1/A2/Electron 支持声明再更新唯一状态账本。
6. W5及以后：A01无需等待用户再次派单，按3.1的依赖推进B/C/D/E；每一批重复“源码与测试开发 → 静态交接 → 全员写冻结 → A05隔离统一验收 → 修复/记录证据 → 下一批”。第一阶段的static-handoff不是任何角色整体goal的完成条件。领域作者持续配合后续集成与缺陷修复。

不能为等其他人高频轮询或无进展消耗模型。先完成独立部分；依赖等待记录所需接口、预期形状和阻塞，必要时使用有界等待，不能假造完成或替其他人越界实现。A01 可用终端向这五个**已获用户授权的会话**发送接口/交接消息，不创建第六个会话或再派子智能体。

## 5. 进度可见与交接格式

终端名称为 `A01-integration`、`A02-identity`、`A03-data`、`A04-runtime`、`A05-desktop`。每人定期在终端报告“当前任务、已改文件、下一步、依赖/阻塞”，不能只持续隐藏工具输出。

各自只写 `.local/edge-cloud-agents/A0N.md` 作为协作邮箱；这不是另一实施/验收状态账本。内容包括：当前 W/T、接口提案、已改/待改路径、未执行的测试清单、静态交接、需要其他所有者处理的精确请求、阻塞与恢复方法。没有运行证据时只写 `static-handoff`，禁止写“验收通过”。A01 独占同目录 `interfaces.md`、`gate.md`；全局实施状态仍只写 KEECO-RUNTIME-STATUS.md。

原始模型会话及终端记录使用 Claude/tmux 自身机制，交接件和报告不包含 Key、cookie、主密钥或真实用户内容。用户可进入任何终端直接查看、发消息、`/goal` 查看状态、`/goal clear` 清除目标。

## 6. 强制运行边界

- 全员保留当前脏工作区，不删除未知文件，不 reset/checkout/clean，不改分支，不提交/推送/发布。不读取业务真实秘密来做验收，不修改日常品牌/模型/登录配置。
- 开发期只编写源码和测试，不运行测试、构建、typecheck、lint、服务、探针或迁移。统一验收时仍使用独立 TEST 数据库临时 schema、独立 SQLite/dataRoot/附件/cookie/端口；成功、失败、信号退出都清理。
- 不停止或重启既有 8080/4310/5173 服务，不修改其工作目录；日常服务保持当前工作区。Electron 验收只启动明确的隔离实例，不占用日常端口。
- 依赖安装可能改锁文件/执行脚本，仅 A01 在明确版本、审查安装动作及全员协调后处理；不能用五次 npm install 抢锁。缺系统证书、设备或权限时诚实标为未验证，不伪造签名或放宽安全检查。
- 不另建 Cordis runtime/registry、Run 权威、账号映射系统、通用同步 DB；已有 SQLite 附件、预算、Harness persistence 必须复用。Memory 不恢复 tl-memory/OpenViking 旧桥。
- 模型错误/额度不足/auto 分类失败时保留会话并报告，不能切到 bypassPermissions、关闭安全机制或换未经用户允许的模型。两个指定模型之间可明确记录后切换；不改用户全局设置。
- 所有 goal 的完成定义是本角色贯穿 A-E 的实际研发、跨域集成与对应统一验收证据；static-handoff 和 A1/A2 通过只是里程碑，不能终结整体目标。真正外部阻塞须具体报告并暂停受影响项，不伪造完成，也不停止其他可推进项。A01负责整体101项及平台矩阵闭环，不能将“已经分工”视为完成。

## 7. 启动与观察

会话通过本机 Claude Code 2.1.302 的交互终端启动，使用 `--permission-mode auto --model ...`，初始消息为 `/goal`。`--settings` 仅对本次调用覆盖模型别名/goal evaluator，不写全局配置，不携带凭据；既有网关凭据由 Claude 正常读取。

每个 goal 文本控制在官方 4,000 字符限制内，具体职责从[五份任务书目录](2026-10-17-edge-cloud-agent-goals/)读取。`/goal` 与 auto mode 分别负责跨轮持续和工具审批，不等同于危险权限绕过。参考：[goal](https://code.claude.com/docs/en/goal)、[auto mode](https://code.claude.com/docs/en/auto-mode-config)。

本机使用独立 tmux socket 与五个会话，避免扰动原有 `keeco` tmux。Terminal 窗口可直接 attach；关闭终端窗口只是离开 tmux，不等于停止研发。终止某个会话需进入后清除 goal/中断 Claude，不能 kill 现有日常服务。

本批 socket 为 `/tmp/keeco-edge-cloud-20261017.sock`，会话名与上表终端名一致。终端启动器在 `.local/edge-cloud-agents/launch.rb`，仅含角色、模型、非秘密调用级设置和目标提示词，不复制凭据；重跑已有会话会跳过而非重复启动。A01 可在有交接需求时读取其他会话输出并发送明确消息，不应频繁抓取无变化的终端。

```sh
tmux -S /tmp/keeco-edge-cloud-20261017.sock list-sessions
tmux -S /tmp/keeco-edge-cloud-20261017.sock attach-session -t A01-integration
tmux -S /tmp/keeco-edge-cloud-20261017.sock capture-pane -p -J -t A05-desktop -S -100
```

五个交互会话均应保留 `auto mode on` 与 `/goal active` 的实际状态检查。第三方模型名称可能不在 Claude 内置型号表，警告本身不等于调用失败；只有实际响应/工具执行才能证明请求成功。若模型或自动审批不可用，不得为继续运行而降为 bypassPermissions。

全程任务书：[A01](2026-10-17-edge-cloud-agent-goals/A01.md)、[A02](2026-10-17-edge-cloud-agent-goals/A02.md)、[A03](2026-10-17-edge-cloud-agent-goals/A03.md)、[A04](2026-10-17-edge-cloud-agent-goals/A04.md)、[A05](2026-10-17-edge-cloud-agent-goals/A05.md)。启动成功、实际模型与 goal 状态须以终端证据确认，命令发出本身不代表正在研发。
