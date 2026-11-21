> 本文记录已撤下的原生版本。当前使用方式见 [织语](README.md)。

# 灵玑•织语

一个 KeeCo App，两条独立输入链路：网站行为证据与数据库结构。共享业务模型、任务记录、语义映射、技能生成和交付；浏览器不是数据库流程的必需连接。桌面插件通过共享 Session 提供工具。

KeeCo 桌面宿主装配 AppWeave 插件，按当前安装、连接和权限提供工具。生成技能可直接安装为独立会话应用；其 TypeScript 在操作系统隔离进程中运行，通过宿主代理复用已登录的网站标签。结构校验与业务运行验收分别记录。

## 核心保留与接入

上游固定为 [AppWeave](https://gitee.com/tlaic/appweave/tree/f0f3936c1ffb186c7b264965fff2717c97589ff5)，具体路径见 [来源锁](../../packages/plugins/src/modules/appweave/upstream.lock.json)。适配器直接加载原实现，未重写一套模型算法。

| 能力           | 原生实现与 KeeCo 接法                                                                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 网站录制与探索 | `page-trace-session`、`page-network-capture`、`SnapshotTrigger`、`PopupTraceRecorder`、`runExploration`；借用当前 Session 已授权页面，保留网络、交互、页面树、快照、同源弹窗和探索预算 |
| 业务模型       | `ingestMulti` → `prepareEntityExtract` → `collectEntityExtract` → `buildContextModel` → `finalizeContextModel`；逐页任务由当前 KeeCo 模型会话完成                                      |
| 数据库         | `runProbe` 与 MySQL/PostgreSQL/Oracle 方言、fingerprint、画像、AI 友好视图；也支持导入 PhysicalSchema/DataProfile                                                                      |
| 语义映射       | `prepareSemanticModelTx`、两轮独立分析、程序生成 reconcile、原生 validator、`collectSemanticModelTx`；固定引用实际输入版本                                                             |
| 技能开发       | `prepareSkillsTx` 与 `collectSkillsTx`；保留 coverage、SKILL.md、skill.json、src、scripts、runtime 和参考资料，并可加入同源语义模型                                                    |
| 交付           | 由插件宿主校验生成包的内容、摘要和可执行操作，记录来源、文件摘要及未完成运行验收的状态，通过宿主附件端口返回可持久引用                                                                 |

Web 与 DB 分别授权、分别产出、分别失败。网站单独可以生成技能；数据库单独可以探查和检查结构；跨两类证据的语义映射需要同时指定已完成的业务模型与数据库任务。没有把“仅有表结构”伪装成“已理解网站业务操作”。

## 宿主边界

- 宿主从插件包加载技能与工具，并在当前安装下校验浏览器访问权限。[AppWeave 插件声明](../../packages/plugins/src/modules/appweave/archived-plugin.package.json)
- [engine/host-adapter.mjs](../../packages/plugins/src/modules/appweave/engine/host-adapter.mjs) 作为可信宿主适配器运行。单次桥凭据不包含 CDP 地址、数据库连接串或可复用会话权限；原工具名与参数由宿主持有。
- 任务使用宿主 UUID v7、安装隔离的 SQLite 和私有证据目录。上游 trace ID、operation ID 和目录序号保留为外部标识。结果写入有摘要冲突检测及历史原件；完成任务不可通过工具原地改写。
- 源码固定提交、应用补丁后封存摘要，适配器以标准包的固定文件清单分发，启动时逐文件复核摘要。外部依赖由锁文件安装；这些依赖及本机操作员登记属于宿主信任边界。
- 浏览器录制只附着现有授权页面及其同源弹窗；关闭录制器不会关闭用户页面。撤权/取消检查覆盖调用与采集过程，宿主关闭时释放适配器状态。
- 模型协作使用当前 Session，未创建第二套模型账号、API 配置或无治理的模型客户端。任务材料始终是外部内容，不能授予权限。
- `task.read` 读取本任务的材料与产物；采集原件仅能通过 `evidence.read` 按准确路径读取脱敏 JSON/JSONL。保留上游认证字段脱敏，并补充 Authorization/Cookie 头与 URL userinfo 的处理。原始录制仍存于本机私有证据目录，不能当作可公开发布的数据。

## 在 KeeCo 中使用

完成 KeeCo 的 `npm ci`、`npm run setup` 与构建并启动桌面宿主后，在插件设置中启用“灵玑•织语”，从会话使用已授权的工具。无需手工添加 MCP 命令或合并操作员配置。安装与连接撤销会保留，重启不会自行恢复被撤销的授权。

已有安装保持所选版本；发布新版不会在重启时另建安装或暗中替换旧版。插件设置负责安装和更新。生成技能的明确安装请求可更新同一安装，保留安装 ID 和版本历史。

1. 首次调用 `appweave.setup`，按固定提交和补丁准备原生引擎。需要 Node 24、Git、Corepack 和下载依赖的网络；安装结果放在个人数据根目录的 `appweave/toolchain`，不进入 manifest。
2. 选择会话内的授权网站标签，录制或探索，完成逐页建模；数据库结构可以独立导入或从授权数据源探查。
3. 按任务书完成双向语义映射（可选）及技能开发，原生收卷通过后调用 `appweave.skills.install`。
4. 在会话中选择生成的应用，并给工具提供该会话的 `resourceId` 与业务 `input`。仍需应用操作和网站资源授权。

`skills.export` 保留完整源代码、Skill 指令和来源记录，通过 KeeCo 附件交付标准包；此操作还要求文件应用与 `files.import` 权限。执行契约暂不支持的技能仍可导出完整包，回执会说明适配缺口。

开发与隔离验收可预先准备固定源码，或用 `PersonalLocalOptions.appweaveToolchain` 显式指定已经封存的测试目录：

```sh
node integrations/appweave/prepare.mjs "$PWD/.local/appweave"
```

## 数据源

`database.probe` 只接受 `sourceRef`，拒绝由模型指定 DSN、主机、数据库范围或 SQL。默认读取个人数据根目录中的 `appweave/database-sources.json`（Unix 权限 `0600`）；测试宿主也可显式提供 `databaseSourcesFile`。每条数据源是操作员明确授权的范围；使用数据库自身的只读账号。

每条记录含 `engine`（mysql/postgres/oracle）、`url`、必需的 `databases` 数组、可选 `tables` 数组与 `profile` 布尔值。PostgreSQL 的 `databases` 按上游方言语义表示当前数据库中的 schema 名。真实连接串只能填写到私有配置，不进入应用包、工具参数、文档或版本控制。当前该登记尚未接入 KeeCo 凭据管理 UI。

每次探查都调用原生 introspector，结果归入新任务；不使用上游 orchestrator 按同名数据库选旧快照的捷径。查询前后复核当前调用及数据源配置。画像由操作员配置，样例行不采集。Hive 是上游未实现项，没有声明为本 App 已有能力。没有注册数据源时可使用 `database.import`，该入口明确标记为资料导入。

## 补丁与交付约束

- [skill-delivery.patch](../../packages/plugins/src/modules/appweave/patches/skill-delivery.patch)：拒绝重复/遗漏 coverage 和缺失实现文件；核对 manifest、技能 ID 与 operationId；写请求不自动重试；修复上游 demo 导出后的相对导入。
- [browser-scope.patch](../../packages/plugins/src/modules/appweave/patches/browser-scope.patch)：限制快照/弹窗观察范围，给网络及交互录制增加可选宿主范围检查，修复导航 URL 调用、重复绑定清理及 response 超时计时器回收。上游独立模式继续使用默认行为。
- [database-boundaries.patch](../../packages/plugins/src/modules/appweave/patches/database-boundaries.patch)：AI 视图拒绝路径穿越名称，PostgreSQL 探查增加语句超时。

浏览器级 performance trace 未启用，因为现有授权是标签范围；返回回执会说明缺口。严格范围模式也会丢弃尚未确认归属的新弹窗早期请求，不能把这些缺口描述为完整覆盖。探索关闭表单提交，但点击仍可能产生网站业务副作用，应由用户明确选择。

收卷未通过时返回 `appweave_validation_failed`、`waiting_agent` 和脱敏的具体字段/缺件诊断，供当前会话修正；工具调用返回并不代表收卷完成，以任务的 `state=done` 为准。

收卷只运行固定上游生成、模型不可写的语义校验器，不执行模型生成的技能代码。安装后通过 [runtime/host-adapter.mjs](../../packages/plugins/src/modules/appweave/runtime/host-adapter.mjs) 执行：

- Node 24 原生 TypeScript、包内相对导入及 Node 内置模块；生成模块永远不导入可信宿主进程。
- macOS Seatbelt 禁止直接联网、派生进程和读取个人文件；保留应用独立的持久状态目录。其他平台在缺少经过验证的系统隔离适配器时明确失败。
- `fetch` 代理到现有标签，仅同源、无重定向、允许的 HTTP 方法和头；不暴露 Cookie、Authorization、CDP 或数据库凭据。
- 浏览器模式使用 `ctx.browser` 的 text/url/goto/click/fill 固定操作；不开放任意 evaluate 或 Playwright 连接。只读操作不能提交写请求或点击/填表。
- 每次调用最多 40 个代理请求、一个非读取 HTTP 请求；响应上限 1 MiB，执行限时 60 秒，CPU 上限 15 秒。写入不自动重试；持久回执阻止重放已经开始或完成的调用。

依赖外部 Node 包、原始 Playwright/CDP、跨域服务或本机凭据的已有技能须适配后运行。完整代码仍可交付，不能把保留代码说成已支持全部执行方式。上游 `catalog-query-tools` 目前也仅提供契约，本集成未把它宣称为可运行的 DB 查询服务。
单次材料读取最多 4 MiB、分页返回 32,000 字符；任务清单最多 4096 文件/64 MiB；附件端口最多 4,000,000 字节。超过限制明确失败，不截断后报完整成功。

## 验证

```sh
# APPWEAVE_UPSTREAM_ROOT 必须指向准备工具产出的、已封存的源码目录。
APPWEAVE_UPSTREAM_ROOT="$PWD/.local/appweave/upstream" \
  node --test integrations/appweave/tests/*.test.mjs

APPWEAVE_UPSTREAM_ROOT="$PWD/.local/appweave/upstream" \
  npx vitest run tests/appweave.test.ts \
  tests/appweave-installation.test.ts tests/application-preparations.test.ts tests/application-engine-bridge.test.ts
```

测试使用临时 SQLite、附件目录和独立 Chromium context。原生流程测试走真实源码：数据库结构导入、双向映射三轮、语义模型关联技能、缺件拒收与完整标准包导出；概念/映射内容是明确的协议测试材料，不代表真实模型质量。浏览器测试在本机 HTTP fixture 上验证网络录制、脱敏、逐页任务、收卷和重复录制。MCP 测试验证两个入口的发现、无授权拒绝及宿主调用。

未提供上游目录时，原生核心与浏览器测试会明确跳过。正式提交仍须按仓库 CONTRIBUTING.md，在隔离数据库环境运行完整 `npm run check`。真实数据库测试通过显式 `APPWEAVE_TEST_DATABASE_CONFIG` 使用一次性 PostgreSQL 数据库与只读账号；MySQL/Oracle 和多用户 Web 部署未做联合验收。本 App 当前只声明 desktop。

上游源码与补丁保留 MulanPSL-2.0 授权要求，准备结果包含上游 LICENSE。分发上游源码或衍生包时保留相关声明。

真实模型端到端验收入口是 `integrations/appweave/native-acceptance.ts.archived`。显式设置 `ACCEPTANCE_CONNECTED_DATA_ROOT`（现有已连接模型的只读来源）与 `APPWEAVE_UPSTREAM_ROOT`，脚本另建 SQLite、网站、附件和浏览器状态，通过真实 Session 调用完整流程。运行记录仅保存到私有 `.local/appweave`。模型或业务验收失败必须按实际回执报告，不能用确定性结果代替。
