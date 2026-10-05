> 后续目录接线与插件定义已按用户指令纠正为 Cordis 插件体系，详见 [Cordis 插件目录接线](KEECO-CORDIS-PLUGIN-CATALOG.md)。本文保留上一轮试运行部署事实。

# 单进程插件试运行交付

本阶段目标：先迁移部署，让真实插件可以安装、配置、启用、调用、停用。完整多进程竞争、归档独立恢复和所有生产提供方端到端验收延后；不因此宣布基座生产验收完成。

最终部署约束以用户最新指令为准：**服务全部运行在本地；远程 tlaic-dev 提供数据库资源。** 本地项目目录为 /Users/zhpeng/workspace/projects/code/company/KeeCo；API 使用 config/local.yaml，由已有 macOS LaunchAgent com.keeco.api 管理，监听 4310。前端保持本地 5173 开发服务，通过 API origin 访问，artifact 文件保留在本地 .local/artifacts。

PostgreSQL 连接 tlaic-dev.netbird.selfhosted:5432/tongminglaic，仅迁移 keeco schema；原有 Redis 数据库连接仍为同机 6379、DB 0。没有将 API/Worker/前端部署或启动在 tlaic-dev；远端只额外使用一次隔离目录完成 Linux 干净安装和构建验证。私有连接、密码和密钥不写入本文。

## 运行约束

- YAML 设置 runtime.deploymentMode: single-process-trial，runtime.maxConcurrentAttempts: 1；必须配置数据库与持久化本地 artifacts.directory。模型凭据仍在数据库中；不把业务配置塞入 YAML。
- 唯一 API 进程同时承担管理与执行；该配置下 worker 和 acp 执行入口拒绝启动。API、Worker、ACP 的标准模式参与同一 PostgreSQL schema 启动锁：标准模式共享，试运行与迁移独占。第二个新版本 owner 或边运行边迁移会拒绝。
- 旧二进制不认识启动锁，必须人工确认停止所有旧 API/Worker/ACP 写者。锁是部署约束，不替代已有 Run 租约/fence，也不证明网络分区或进程竞争生产验收已完成。锁连接丢失时 owner 终止；不做高可用切换。
- API 启动前检查 0161/0162 已记录；安装管理仍使用 LifecycleCoordinator 的每安装串行队列、control_version 与持久 PgControlGate，不另造状态权威。
- 已知未知效果与输入证据不足继续拒绝自动重投，必须人工对账。试运行不关闭这些恢复保护。

## 插件入口和边界

现有 /api/v1/plugin-packages 注册元数据；/:id/content 获取封存源码；/api/v1/plugin-installations 创建安装。元数据登记不执行代码。

新增 /api/v1/plugin-installations/:id/runtime/enable、configure、disable，均 POST，租户管理员权限，Idempotency-Key 必填，body.expectedControlVersion 为正整数。configure 必填 body.configurationAsset（Profile YAML 字节）；enable 可不传并读取持久 desired；disable 不接受配置资产。返回 data.kind、operationId 和当前 controlVersion；applied 为 200，pending/restart-required 为 202，控制版本冲突为 409。相同请求幂等重放；错误响应不暴露原始文件路径或配置秘密。

这些入口管理既有安装记录上的 native Harness 代次。旧 /plugin-installations/enable 等接口仍用于编译注册的静态激活器；不能把旧接口的 active 观察字段当作 native 代次存活证明。native 状态通过既有 Harness 生命周期状态接口和运行代次/association 投影观察。

首个可用 native 插件为 @keeco/text-tools@1.0.0，由项目自有源码封存装载，不引用 DSH 应用包。text.normalize 执行 Unicode（NFC/NFKC）、空白和大小写规范化；配置可切换 form、casing（preserve/lower/upper）。配置改变创建新代次，冷恢复只读有效封存配置。

人类调用使用现有 POST /api/v1/plugins/:installation/tools/text.normalize，body 为 {"input":{"text":"输入文本"}}。仅精确匹配编译首方包和内容摘要、租户范围安装、真实活动代次及持久 association 的调用被允许，并要求管理员授权；结果带 result、publicationId、controlVersion。未启用/停用/摘要不匹配/无权限均拒绝。此操作是已审查的纯计算，不产生外部副作用，不创建第二个 Run/Call 账本。它不意味着所有上传插件可经该接口调用；其他插件及模型调用仍须走既有封存绑定和治理执行路径。

Office 保留原有 Document/Cordis 受管调用。未知安装不会回退 Office；文本调用不会接管 Office 的副作用语义。前端组件不改。

## 部署步骤

1. 完成所有代码和用例后统一构建、类型检查、定向验证；不在开发中反复跑测试。验证范围只包括本阶段启动约束和插件闭环，不宣称完成延期的压力/竞争验收。
2. 确认本地项目、config/local.yaml、LaunchAgent 和全部旧 API/Worker/ACP 写者。使用 launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.keeco.api.plist 暂停 API 的 KeepAlive，再确认写者已退出；仅 kill PID 会被原 LaunchAgent 自动拉起，不能进入迁移/离线装载阶段。禁止滚动更新或多副本。
3. 先备份本地私有 config/local.yaml，仅将 runtime.deploymentMode 改为 single-process-trial、runtime.maxConcurrentAttempts 改为 1；保留其数据库、Redis、密钥、身份和前端代理配置。artifact 路径保持本地持久目录。不要把凭据写进版本库。
4. 使用 scripts/deploy-runtime-trial.mjs --config <私有 YAML> --backup-directory <新目录> [--pg-bin <客户端目录>]。脚本持有独占部署锁，备份目标 schema 为私有 custom dump、检查 archive list、备份 artifact 文件树，再调用既有 migrate。备份检查仅证明归档可读，未执行完整恢复演练。已存在备份目录拒绝覆盖；迁移失败保留备份与阶段记录。0154 的历史割接仍受既有显式 gate 管理，只有确认停止写者并有备份时附加 --allow-runtime-identity-rename；UUID 全域割接门不绕过。
5. API 尚未启动时，可使用 scripts/stage-trial-text-plugin.mjs --config config/local.yaml --idempotency-key <新安装稳定键>。这是受信部署操作员入口，持有独占部署锁，使用真实 PluginPlatformService、包内容存储和安装生命周期，仅封存并启用编译首方文本包；不伪造 HTTP 用户身份。输出 staged-for-api-startup 只说明持久有效配置已提交，尚不表示 API 正在提供插件能力。
6. 离线装载完成后使用 launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.keeco.api.plist 恢复已有管理方式，启动唯一 node apps/api/dist/index.js --config config/local.yaml。若已有组合发布 head，必须配置匹配的 --publication sha256:...，不能回退未发布模式。保留代码、封存发布和 artifact；不清空旧事实强行启动。确认 /health/live、/health/ready、前端首页和 API owner 的新 association；历史 owner 的 active 投影不是进程存活证据。
7. 也可以在服务运行后使用已存在的管理员认证会话运行 scripts/install-trial-text-plugin.mjs --url <API origin> --cookie-file <私有 cookie 文件> --idempotency-key <本次安装稳定键> [--record <私有结果文件>]。工具执行注册、获取内容、安装、启用，不伪造身份/结果，也不创建管理员账户。每次全新安装使用独立稳定键；既有安装后续修改走原 installation 的 configure/disable。
8. 实际调用、配置变化和停用作为试运行观察记录；若用户暂缓这些调用验证，只能标记已部署/已启用，不能标记已证实真实可用。

## 当前交付状态

截至 2026-09-29 11:46（Asia/Shanghai），本阶段代码、统一定向验证和本地试运行部署已经完成：

| 项目           | 已发生的结果                                                                                                               | 证据（项目相对路径）                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 统一定向验证   | 7 个测试文件，32 passed、0 failed、0 skipped；包含真实 PG、真实封存模块字节、Host/Loader、配置切换、冷恢复、停用和管理路由 | .local/verification-trial-20260929/final-isolated-tests.json                           |
| 构建和类型检查 | 本地后端构建、全项目 typecheck、前端 build 通过；Linux 隔离目录 npm ci 后干净构建通过                                      | build-04.log、typecheck-deploy-final.log、client-build.log；远端 build-clean-02.log    |
| 检查范围       | 定向 lint、架构 guard、API 覆盖账本检查通过；API accepted 数未扩增                                                         | 同目录 lint-03.log、boundaries.log、api-coverage*.log；后续格式结果见 final-format.log |
| 业务库迁移     | 2026-09-29 11:40:53，远程 tongminglaic/keeco 从 0145 升到 0162，本次应用 17 条迁移；已停旧本地 writer                      | cutover-backup/deployment.json、cutover.log                                            |
| 割接备份       | 迁移前 keeco schema custom dump、完整本地 artifact 文件树及原私有配置已保留；只检查归档列表，未完成恢复演练                | cutover-backup/database.dump、artifacts/、local-config-before-trial.yaml               |
| 首方插件       | @keeco/text-tools@1.0.0 已安装，tenant=local，desired=enabled，controlVersion=2；本地 API 冷启动后产生新的活动 generation  | plugin-staging-local.json、live-runtime-record.json                                    |
| 本地服务       | 原 com.keeco.api LaunchAgent 已恢复；4310 单一 API listener；/health/live、/health/ready 和首页均 HTTP 200；启动锁为独占   | health-live.json、health-ready.json、live-runtime-record.json                          |

文本安装 ID 为 01a0eb44-e1ce-73a8-869e-6d385da34ede，有效 publication 为 sha256:049c12a07e6476f8d329270756ef0fef625fc147cf6d808c2f0a1a4078041844。API 恢复的 generation 与离线装载临时 generation 不同；临时 owner 已关闭，不能因其历史 association 仍为 active 而推断存在第二个运行进程。真实调用必须通过本机当前 generation 和 owner 校验。

统一验证过程中发现并修复两处实际阻塞：包锁闭包已含根包，重复加入会使真实安装出现重复 entry；现按坐标及摘要校验后去重。干净构建需要 Loader、Include 和其余项目分三个 tsc 进程顺序执行，已写入 build:server，避免单次编译保留早期模块解析失败。首次失败日志保留；最终 32 条通过来自隔离验证 schema，未将共享业务库当测试库。

**完成的是单进程试运行落地及首方文本插件的真实装载支持。** 本轮没有使用生产管理员会话执行 HTTP 文本调用、没有接真实外部提供方执行整条业务任务；不将隔离测试或 health 200 写成已完成真实用户业务验收。完整进程竞争、发布归档恢复、全提供方/全业务节点适配以及上一轮已记录的助手会话/UI 测试缺口仍待后续处理；不宣布整个基座生产验收完成。旧 80 条修复证据保留独立范围，不替代本阶段证据。

后续开发顺序：先将现有安装管理调用接到明确的 runtime enable/configure/disable 入口，随后逐项补真实业务插件及 GraphExecutionPort 专用节点；完成后统一执行真实管理员调用和提供方业务验收。迁移过的数据库不应回滚到不认识 0161/0162 的旧 writer；异常先暂停 LaunchAgent、保留审计与备份、前滚修复。
