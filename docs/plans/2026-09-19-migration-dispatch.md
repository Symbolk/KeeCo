# 2026-09-19 迁移接续与写入分工

本记录承接主计划及 P00—P25、O01—O08。Codex 负责目标拆分、架构审查、共享集成测试和状态更新；编码交由已授权的外部编码工具。单批通过不代表 S0—S4 完成。Kimi 停止前的代码保留，不重新启动旧的无边界任务。

## 当前基线

- 最近完整门禁：`docs/verification/2026-09-19-takeover.md`，后端 94 文件 / 1,202 项、客户端 390 文件 / 2,984 项通过；后续更改须重新验证。
- 仓库无 HEAD，文件全部 untracked；禁止 reset/clean、提交或假设能创建 Git worktree。
- 当前最优先缺口：Run cancel/rewind 资源范围；worker 身份被用作模型用户；生产发布解析器未接线；Docker workspace 清单不全；逐接口覆盖账本缺失。
- S0—S4 当前都缺完整退出证据。已有包、接口存在、静态格式解析、fixture 通过均不能替代业务和互操作验收。

## 本轮文件所有权

| 任务                   | 编码工具                                      | 独占修改范围                                                                                                                                                                                                     | 验收与边界                                                                                                                      |
| ---------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| E01 执行授权闭环       | Claude Code，`zai/GLM-5.3`                    | agent-runtime、collaboration、agent-platform、model-gateway 的执行增量；identity/skills/plugin-platform 必要授权查询；API app/runs/collaborations/collaboration-ws；相关测试；新增迁移 0037 起（先检查实际编号） | 先交 Run 范围反例修复，再实现持久主体/发布绑定、恢复与调用前撤权；禁止 worker 冒充用户、最新 release 覆盖安装 pin、空工具假闭环 |
| C01 契约账本与依赖守卫 | Claude Code 独立任务（Cursor 启动失败后接替） | `scripts/check-boundaries.mjs` 及专用帮助脚本；`tests/boundaries*.test.ts`；`docs/migration/api-inventory.md`、`api-coverage.json`；`docs/verification/P19.md`                                                   | 逐端点证据；区分存在、拒绝、部分和已验收；不改业务代码、前端、根 manifests 或锁文件                                             |
| D01 干净容器交付       | ZCode                                         | `deploy/Dockerfile`、`.dockerignore`、专用 `scripts/check-container*.mjs`、`tests/container*.test.ts`、`docs/verification/P20.md`                                                                                | 全 workspace 安装、产物可运行、无本地配置/密钥；独立临时上下文；不改 compose/真实配置，不操作共享数据库                         |

所有编码任务先读取仓库 AGENTS、README、architecture 和对应任务卡；模块边界坚持官方 Cordis。根 package.json/package-lock.json/tsconfig、主计划和本文由 Codex 协调，编码工具需要修改时先给出具体增量，不互相覆盖。无新增依赖是本批默认选择。测试文件按任务独占；不得全仓格式化。

共享 PG 测试、`npm run check` 由 Codex 串行运行。工具只运行明确的内存、回环或独立临时环境测试，不执行默认全量 Vitest，不触碰生产配置、生产数据或旧环境。不在日志输出密钥，不以模拟登录、模拟 Agent 成功掩盖未实现功能。

## 后续依赖顺序

新增独立写入窗口 P21a：Claude Code session `2bd2dee8-a361-4a92-91dd-5b1446520ff7`，日志 `/tmp/keeco-p21a-claude.jsonl`，任务卡 `2026-09-19-p21a-coding-task.md`。仅写 branding/tags 两包 src、两个新 HTTP 注册器及命名测试、P21a 报告/SQL 候选；不动 E01 的 app.ts/identity/model-gateway/agent-platform，不争用迁移编号。根已提供两个包 manifests/tsconfig，依赖仅复用已有 Cordis/pg/zod；锁文件仅新增两个 workspace 和两条链接，未改变既有包。根 references 和 API 直接依赖待源码就绪登记。六品牌/四标签契约、host 归属、权限、事务审计及模型标签投影都是原范围；未完成共享接线不能关闭整卡。

新增独立写入窗口 P14-5a：Claude Code 只写 `packages/office-kernel/src/`、`tests/office-kernel/` 和 `docs/verification/P14-5a.md`，任务卡 `2026-09-19-p14-5a-coding-task.md`。该包只收编 PPTX 纯计算闭包，不能代替 16 工具或其他格式；不挂 API，不引入第二个 Document store/HTTP 服务。Codex 已提供包 manifest/tsconfig 并以 `npm install --ignore-scripts` 安装精确依赖 `unicode-segmenter@0.17.3`，锁文件仅新增该依赖、本 workspace 及其 symlink 三条记录，已有记录未变。根 references 待源码就绪再登记。D01 后续干净镜像需覆盖这一新增 workspace，不能复用更早锁文件。

P14-5a 实际启动 session：`32f88326-2bab-40f7-b0e8-f61159076d4f`，日志 `/tmp/keeco-p14-5a-claude.jsonl`。最新进程状态以 CLI 为准。

新增独立写入窗口 P25a：Claude Code 规范档案任务只写 `docs/migration/protocol-standards.md`、`protocol-support-matrix.md`、`docs/verification/P25a.md`、`tests/fixtures/protocols/`、`scripts/protocols/`、`tests/protocol-snapshots.test.ts`。不写根依赖、业务适配或 E01 共享文件。任务卡为 `2026-09-19-p25a-coding-task.md`，与 E01 的授权实现并行准备，实际互操作仍等待领域接线。

新增独立写入窗口 M01a：Claude Code 只负责 `scripts/migrate-data/`、`tests/migration/`、四份 table/tool/writer/file-source coverage、asset-inventory/data-mapping、cutover-runbook/retirement-register 和 `docs/verification/M01a.md`。任务卡 `2026-09-19-m01a-coding-task.md`；只读旧源码，零数据库访问。模型迁移演练 M01b 等 E01 释放 model-gateway 后推进，不把本批静态盘点算全库迁移完成。

1. W0：E01 的资源范围修复、C01 和 D01 建立可审查基线。
2. W1：E01 的真实提交者→安装发布修订→模型/工具/技能→持久 Run→调用前复验；各领域随接线补 Cordis 插件，不能扩大 app.ts 构造图。
3. W2：有界并发、流式取消、续租与独立 worker；P25a 官方版本快照和静态包规范可独立准备，协议执行依赖授权和持久关联。
4. W3：Office、渠道、Matter 剩余、产品域和各编排模式；P19/P22 逐接口/字段持续销账。
5. W4：多副本、容量、OS/部署矩阵、备份恢复；P23 完成可审阅切换与退役手册。真实生产切换、停写、数据删除不由本研发批次自动授权。

P25 须分别证明 A2A 双角色、ACP 双角色、Agent Plugins 标准包、MCP Client 实际互操作。标准包不等于 Cordis 模块，也不等于租户安装授权。协议规范及 SDK 实施时再核验官方最新版本，锁定实测版本并记录差异，不能仅沿用旧计划的版本文字。

## 状态口径

本记录是分派计划，尚不代表编码工具已经完成或通过验收。每个任务实际启动、输出、命令、审查结论与残留分别记录到相应验证文件。旧报告保留历史，不将过时的“无实现”或“已收官”当作当前事实。

启动记录：E01 的 Claude Code 任务已运行并读取执行链源码。Cursor Agent 已登录，但两次 print 任务分别以 `aborted` 和 `socket hang up` 退出，未产生实现；C01 已改交另一个 Claude Code 任务，模型同为用户指定的 `zai/GLM-5.3`。不会为恢复工具而修改账户、网络安全或审批设置。

D01 已通过 ZCode 的 KeeCo 任务提交，界面确认其读取任务卡、核查 vendor/client 依赖和最终运行资产，并进入实施。三项均为进行中，尚未验收。

接续定位（本机临时日志不作为验收报告）：

- E01 Claude session：`35cbe54a-1f69-4f31-9ada-c72b98446088`；日志 `/tmp/keeco-e01-claude.jsonl`。里程碑一 cancel/rewind 范围守卫及 `tests/api-runs-scope.test.ts` 已交付；Codex 02:00 独立复跑该文件与 `api-runs.test.ts`，2 文件 / 11 项通过，两个变更文件的 ESLint 通过。完整 E01 仍在实施，不能由此关闭生产授权任务。
- C01 Claude session：`5cad40a7-cca5-4c2e-9f21-503620af6924`；日志 `/tmp/keeco-c01-claude.jsonl`。正在读取原接口与依赖边界。
- D01：ZCode 的 `实现KeeCo并行重构工作清单P07` 任务中的新 D01 指令。已确认 Docker daemon 不可连接；静态修复与独立 fixture 仍可继续，真实镜像验收待环境可用。
- Codex 本轮已重新通过 `npm run frontend:check`（3 个摘要不变）和其修改文档的定点 Prettier 检查。三个编码任务尚在写入，未以旧的完整 check 替代本批集成门禁。

第三轮接续：E01/C01 已收到中途架构审查。Codex 对其本次 print 进程发送正常中断、确认退出后，用原 session ID 恢复并传入 `docs/verification/E01-review.md`、`C01-review.md`，保留现有成果，避免两名写入者。当前日志分别为 `/tmp/keeco-e01-review1-claude.jsonl`、`/tmp/keeco-c01-review1-claude.jsonl`。C01 的三个隔离反例证实相对路径漏检与合法 contracts 导入误报；E01 要修正标识符、claim/attempt 上下文、模型语义 pin、具体批准撤销及目标要求执法。审查未关闭，不能按之前的静态通过结果交付。

P25a session `3f850847-49b7-4817-89ff-7b5fbcb89df6`（`/tmp/keeco-p25a-claude.jsonl`）和 M01a session `e5337aa9-2e38-4488-9a1a-de6ca29b6604`（`/tmp/keeco-m01a-claude.jsonl`）已实际启动并读取各自限定来源。全部 session 的 live 状态须每轮通过 CLI 重新确认，不以本文代替进程状态。

容器环境补证：`colima list` 显示已有 super-entry VM 正在运行，显式 `docker --context colima-super-entry version` 成功（29.5.2）。因此“本机没有可用 Docker daemon”的早期判断不成立，实际是默认 desktop-linux context 已失效。已更新 D01 任务卡，后续不改全局 context，仅使用显式 context 和本任务独占测试资源。ZCode 界面本轮刷新后明确显示 D01 已停止，已向同一任务补充上述事实并发送继续指令；以随后实际生成/代码输出确认恢复，不凭旧 busy 状态推断。

第四轮审查：C01 相对路径、tsconfig alias、生产引用 test helper 和合法 contracts 消费的独立反例已通过，完整 API 账本仍在实现。全仓守卫发现 M01a fixture 引入 14 个 Go 文件，M01a 须在自身范围修正；不准用 KNOWN_VIOLATIONS 掩盖。Codex 另复现 M01a 源/输出目录的符号链接越界，反馈见 `docs/verification/M01a-review.md`。已正常中断原 print 并确认退出，用同一 M01a session 恢复，当前日志 `/tmp/keeco-m01a-review1-claude.jsonl`。

E01 第二轮发现实际 execute 仍可能选择与 claim 不同的目标，纯内存复现 `actual=local-review, claimed=sandbox-review`；另有默认 local 租户被 row-id 校验拒绝及 timeout/maxTokens 转发遗漏。反馈见 `docs/verification/E01-review2.md`；旧进程确认退出后同 session 恢复，当前日志 `/tmp/keeco-e01-review2-claude.jsonl`。这些为待修门禁，不作为已完成能力。

ZCode 已读取 `docs/verification/D01-review.md`，开始改为上下文白名单并处理最终 workspace symlink。原生界面观察存在延迟，按最新明确提交的 Continue D01 指令继续；尚无 P20 交付报告或成功镜像证据。不得把 Docker 可连接等同干净构建通过。Codex 保留根配置和主计划协调权，当前仍不适宜运行全量门禁覆盖在途错误。

## 第五轮接续与独立验收（02:48）

- E01 第三轮反馈 `docs/verification/E01-review3.md` 已送达原 session，当前日志 `/tmp/keeco-e01-review3-claude.jsonl`。实际目标与能力版本/副作用/schema 必须一致；当前 provider 查询失败或记录消失不得回退旧凭据继续调用。两项均有独立反例，尚未关闭。
- M01a 第一轮交付后又发现影子迁移目录污染生产生命周期及来源路径虚构。`docs/verification/M01a-review2.md` 已恢复原 session 执行，当前日志 `/tmp/keeco-m01a-review2-claude.jsonl`。37 项测试曾通过，但 420 表等候选计数不能作为最终盘点结果。
- P25a 审查修正后，Codex 独立通过 16 项测试、182 项检查及 65 次 schema 校验。定向 ESLint 仍有 9 项错误，另进行只读独立审查；未验收整体。规范档案与静态校验不等于协议运行时支持。
- C01 两文件 / 25 项定向测试由 Codex 独立通过，逐接口状态与人工退役口径仍在审查。旧源码可在相邻 TongminLAIC-AI-Platform 仓库只读核对，不能把“未复制进当前仓库”写成“不可得”。
- D01 真实干净安装成功后，在构建阶段暴露 workspace 构建图缺陷：API 缺 agent-runtime/imports/collaboration 直接依赖及七个 project references；CLI 缺 agent-runtime reference；model-gateway 缺 quota reference。Codex 已补齐这些配置，锁文件仅改变 apps/api 记录；同时登记 office-kernel 根 reference。`tsc -b --force` 已不再报告上述模块缺失，当前剩 E01 runs.ts 两处 refused 分支类型错误。ZCode 已获重试指令，尚无完整镜像通过证据。
- 本轮 `frontend:check` 三个摘要仍一致。所有新代码仍需重新通过完整 `npm run check` 与相关集成检查，不能复用此前 1,202 项后端测试的旧门禁。

02:53 增补：C01 与 P25a 正常交付后均恢复原 session 进行第二轮整改，日志为 `/tmp/keeco-c01-review2-claude.jsonl` 与 `/tmp/keeco-p25a-review2-claude.jsonl`。C01 新反例涵盖局部变量遮蔽漏记端点、删除真实路由后 accepted 仍通过、未经批准的 unsupported 种子；P25a 新反例涵盖数值格式未执行、A2A 标量/信封假阳性、插件服务器集合漏判，以及越界已报错却仍读取外部文件。具体要求见同名 review2 文档，均未关闭。

当前实际全量入口 `npm run check` 已运行，停在 lint 的 19 个在途错误，未进入后续测试/构建；日志 `/tmp/keeco-takeover-current-check.log`。D01 第二次干净构建已确认模块缺失消除，仅剩 E01 runs.ts 两处 refused 分支类型错误，镜像构建 exit 2（`/tmp/d01-build2.log`）。因此当前工作区尚未具备整体验收条件，不声称全量通过。

02:58 增补：P14-5a 首批六文件 / 32 项由 Codex 独立通过，公开 package 创建/打开/原样导出探针通过；已登记独立 ./node-host 出口。发现 ZIP local/central 名称矛盾可随保真导出、XML 属性判重二次复杂度，以及丢失旧 Go service 明确拒绝 imageBase64 的边界，原 session 经正常中断确认退出后继续 `P14-5a-review.md`，日志 `/tmp/keeco-p14-5a-review1-claude.jsonl`。仍在补完整旧算法测试，不视作交付。

E01 第三轮的目标能力语义一致性及 provider 失效拒绝新增测试，Codex 独立通过两文件 / 24 项（`/tmp/keeco-e01-review3-independent.log`）；生产解析器/HTTP/WS/协作接线继续实施。C01 第二轮测试 20 项通过，但独立反例又发现 manualEntries 的 accepted 绕过新鲜路由/证据校验、unsupported 决定来源不存在仍通过，需继续整改。D01 自身 13 项类型问题已写入 `D01-review2.md` 并送达 ZCode，新增 check-container.d.mts 纳入其所有权；不能归因其他任务，当前仍未接受 P20 整项。

## 当前接续句柄（03:04 核实）

所有 Claude 编码会话均为用户指定 `zai/GLM-5.3`；下表为本次已核实 live 的工作，后续须重新检查实际进程，不按文件或“已发送”推断运行。没有一项据静态测试关闭完整 P 卡。

| 任务   | 当前日志 / 工具                          | 下一验收条件                                                                                  |
| ------ | ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| E01    | `/tmp/keeco-e01-review3-claude.jsonl`    | 持久主体/发布解析与HTTP/WS/协作生产接线，原任务全部撤权/恢复反例；不能只交24项局部测试        |
| C01    | `/tmp/keeco-c01-review3-claude.jsonl`    | `C01-review3.md` 人工条目/决定来源/失败结果统一校验；原20项通过非整账本验收                   |
| M01a   | `/tmp/keeco-m01a-review3-claude.jsonl`   | 迁移集分离及DDL残留完整重建，正反来源证明；review3协助修复注释提前终止的语法错误              |
| P25a   | `/tmp/keeco-p25a-review2-claude.jsonl`   | 数值、信封、服务器集合和零外部读取；进程当前在服务端自动重试，未据此重启                      |
| P14-5a | `/tmp/keeco-p14-5a-review2-claude.jsonl` | 另复现两份header均为绝对路径仍raw-copy，已交review2；原算法完整测试与lint待收尾               |
| P21a   | `/tmp/keeco-p21a-retry1-claude.jsonl`    | 首次429正常退出后同session重试，现已实际开始读取工作区；域代码尚未交付                        |
| D01    | ZCode 原 KeeCo 任务                      | 已读取review2并写check-container.d.mts，先清零自身类型错误；应用镜像等E01可构建后一次完整复验 |

P14-5a 两次中途反馈均先正常中断原进程、确认退出，再恢复同 session，未开启重叠写入者。P21a 的首次失败日志保留 `/tmp/keeco-p21a-claude.jsonl`，不计作实现。当前不重复运行尚未修复的全量门禁或相同失败镜像，也不把“预计全绿”作为交付证据。

## ZCode 接续与独立复验（03:13）

- P25a 原 Claude session 已以 HTTP 429 终止，PID 已确认不存在。现独占写入权转给 ZCode 原 KeeCo 任务；界面已确认读取原任务卡及 review2，保留全部在途修改。不要同时恢复原 P25a Claude 会话。
- D01 review2 已由 ZCode 交付：补充声明、移除无效 suppress，并报告真实 Docker marker 上下文探针。Codex 独立复跑容器 11 项通过，当前 tools 类型输出已无 container-delivery 错误；声明与导出返回结构已核对。完整应用镜像仍待 E01 构建门禁解除，不关闭 P20。
- P25a 独立复跑 26 项中 25 通过，Timestamp 负向样本因修改了 helper 返回的临时对象而未实际篡改原字段，已交 ZCode 修正；另当前测试第 318 行有 unknown 展开类型错误。日志 `/tmp/keeco-protocol-container-takeover.log` 和 `/tmp/keeco-takeover-tools-current.log`。静态规范档案仍不代表协议运行时互操作。
- P14-5a 也以 HTTP 429 终止，PID 已消失；已有修改保留，待当前接续批次后恢复，不称持续运行或已完成。
- M01a 已交付修复；Codex 复跑迁移账本与 C01 两测试文件共 84 项通过。M01a 当前计数为生产迁移历史候选 418 条，不是实际存活数据库快照。C01 又发现人工 DELETE 条目可由同路径 POST 实施背书，见 `C01-review4.md`，仍待修复。
- E01 正在写生产接线，新 `apps/api/src/execution-binding.ts` 已出现；当前类型门禁仍失败。不能复用早期完整 check 的通过结果，不触发重复的已知失败镜像构建。

03:17 增补：E01/C01 原 print 进程均正常中断、确认 exit 0 与 PID 消失后，恢复原 session 传入 `E01-review4.md` / `C01-review4.md`；当前日志改为 `/tmp/keeco-e01-review4-claude.jsonl` 与 `/tmp/keeco-c01-review4-claude.jsonl`。E01 新反馈要求补缺模型权威拒绝、真实技能/插件绑定、最终模型调用的解析竞争检查及继承主体互证，并把共享执行权威放入领域插件。没有重叠写入者。

Codex 另独立逐条核对 M01a 1,090 个表候选的源文件存在性、SHA-256 和事件所属迁移集，零错配；其中生产历史 418 条。M01a 编码进程已结束，Codex 集成时只对其 13 个工具/测试文件运行定点 Prettier，随后 ESLint 通过，未改业务语义。容器静态检查覆盖当前 32 个 workspace manifests，原前端 3 个摘要仍不变。

ZCode P25a 修复后，Codex 独立通过 26/26 测试、195 checks / 67 schema validations、定向 ESLint/Prettier，最新 tools 类型输出没有 protocol-snapshots/container-delivery/M01a 错误。静态切片可以记录这些证据，P25 运行时互操作仍未验收。

本轮重新运行 `npm run check`，在 lint 阶段 exit 1：Office 7 项、正在编码的 branding 1 项，未进入后续完整测试/构建。日志 `/tmp/keeco-takeover-0317-check.log`。已向 ZCode 排队下一项原有 P14-5a 接续（原 Claude 已退出，不恢复其重叠写入），要求先交 P25a 报告，再按原任务卡与两份 review 完成 Office；排队不等于已开始。D01 完整镜像仍等待 E01 构建与集成门禁。

## 第七轮：在途域集成与协议版本纠偏

- ZCode 已实际开始 P14-5a，读取原卡与两份 review 并写 ZIP 路径回归测试。只读盘点另确认待迁纯算法为 human-editing 9、rebuild 15、production 4、templates 7 加主题循环、render-extra 7；旧 CLI/session store 排除，工具描述契约留 P14-5b，不缩减纯算法行为。
- branding/tags 源码已出现；Codex 补 root/API references 和 API 两个直接依赖，lock 仅改变 apps/api 记录。包级编译目前报 branding 自身 9 项错误，日志 `/tmp/keeco-p21a-integration-build.log`，不是已通过。只读内存反例发现 JPEG 截断放行、缺事务/审计仍写入、审计失败不回滚、release 仅标记；原 P21a 正常中断退出后原 session 接续 `P21a-review.md`，日志 `/tmp/keeco-p21a-review1-claude.jsonl`。
- C01 第四轮方法身份修复之后，又发现缺失/未知 protocol 被 `!== http` 当作升级证据；第五轮已改严格枚举及允许的方法集合。Codex 独立复跑两文件 43 项通过，真实账本校验通过：536 条（379 pending / 155 unverified / 2 partial）、4 条人工仍待迁。日志 `/tmp/keeco-c01-review5-independent.log`、`/tmp/keeco-c01-ledger-current.log`。这只关闭已提出的守卫反例，不关闭 P19 全业务验收。
- **P25a 重新打开**：独立官方源码核对证实 1.0 JSON-RPC 方法是 PascalCase，而现有样本/validator 使用 0.3 slash 名字配 1.0 body。临时完整 fixture 保留 symlink 语义，仅把 SendMessage 正确方法写入并同步摘要，得到唯一错误“method SendMessage is not in the locked A2A method map”；因此原 195 checks 只证明自身旧规则一致，不能证明 1.0 wire 合格。详见 `P25a-review3.md` 固定官方链接。
- ZCode 已结束 P25a 并进入 Office；P25a 所有权现交回原 Claude session，已确认旧 PID 消失/进程终止后恢复，当前日志 `/tmp/keeco-p25a-review3-claude.jsonl`。要求纠正版本混用并用独占临时目录的官方 SDK 做真实方法探针；无本仓依赖/PG/业务写入，不与 Office 重叠。
- E01 第四轮已开始将准入编译移入 agent-runtime 的结构化领域端口，保持 model-gateway→runtime 方向，未新增反向依赖。真实接线、技能内容消费、最终模型竞争验证和全部测试仍待交付，不能凭新增文件宣称完成。

## 第八轮：接续确认与协议适配开工（03:39）

- 用户确认 Kimi 已停止，继续由 ZCode 承接 Office，Codex 负责计划/审查/集成。已核实 ZCode 在原任务实际迁入 human-editing、rebuild、production、templates、render-extra 五组纯算法测试；没有恢复已退出的 Office Claude 会话形成双写。Codex 独立复跑 `tests/office-kernel`：11 文件 / 97 项通过，包级编译通过，日志 `/tmp/keeco-office-takeover-current.log`。这不代表 Office 16 工具、多格式、Document 接线或视觉认证完成。
- P25a review3 正常完成。Codex 独立复跑协议 28 项与容器静态 11 项，合计 39 项通过；在独占 SDK 安装目录重跑方法探针，SendMessage 成功、message/send 与 tasks/get 返回 -32601。SDK 安装 lock 的 1.2.0 integrity 与 sources.lock 一致。日志 `/tmp/keeco-protocol-container-0336-independent.log`；数值、oneof、路径反例未被削弱。原混合方法样本的合格推断已撤回，仍不声称生产互操作。
- 新 [P25b 编码卡](2026-09-19-p25b-coding-task.md) 已交原 P25a Claude session；前一 print 正常结束且 PID 消失后才恢复，当前日志 `/tmp/keeco-p25b-claude.jsonl`。已确认读取真实 RunStore/AgentRunService，开始双向 Cordis 插件。独占 protocol-a2a/src 与命名协议测试，不改 E01 核心或 API。外部主体、远端 target、服务主体续接、未知回执是显式待集成门禁，不能用假主体或第二状态机绕过。
- 集成人新增 protocol-a2a manifest/tsconfig，精确 SDK 1.2.0，执行 ignore-scripts 安装成功；lock 新增 SDK、jose、workspace 链接和 manifest 四条记录，所有已有包的 version/integrity 均未改变。SDK 可选 Express peer 使已有 dev 标记改为 devOptional，未新增 Express 适配；apps/api 记录同时同步 E01 已增加的 skills 依赖。源码就绪前尚未登记本包根 reference 或 API 路由。
- 最新 `npm run check` 在 lint exit 1：tags/memory 的无用赋值一项、execution-binding-authority 测试的未用 harness 一项。日志 `/tmp/keeco-takeover-0344-check.log`；没有进入后续类型/全量测试/构建，旧 8 项 lint 与更早全绿均不代表当前结果。branding/tags 包级编译已独立通过；完整十接口、原子性、权限和真实接线仍在实施。
- 原前端三个传输快照再次只读核对通过。完整应用镜像、共享 PG 集成和迁移演练尚未重跑。没有提交、发布或运行生产数据迁移。

## 第九轮：Office 工具接续、独立反例与完整镜像（04:02）

- ZCode 已释放 P14-5a，实际读取并执行 [P14-5b 编码卡](2026-09-19-p14-5b-coding-task.md)：先修 Document latest 前缀误匹配、作用域键碰撞、回调失败不回滚与只读提案可写，再迁 Office 16 工具。已交首轮修复，Codex 独立三文件 49 项通过；额外直接源码探针仍发现返回值克隆失败后修订已写入、历史暂存修订不可读、提案读到旧暂存状态、Buffer 引用损坏数据。日志 `/tmp/keeco-document-milestone1-independent.log`、`/tmp/keeco-document-milestone1-review.log`，已将 [review1](../verification/P14-5b-review1.md) 排队给同一 ZCode 任务。UI 已出现完整英文审查指令，不把排队视为已修复。
- Codex 新建 Office 包 metadata，依赖精确 pngjs 7.0.0、jpeg-js 0.4.4、@types/pngjs 6.0.5；ignore-scripts 安装仅新增五条 lock 记录，已有记录不变。尚未加入根/API reference，等待源码和导出完成。解码发生在受预算计算 worker，Worker 不是安全边界。其他六格式仍在 P14-5c 完整范围，当前能力公告不可假支持。
- E01 review4 正常结束，Codex 复跑 authority + branding 合计 103 项通过，服务端 tsc 通过。但真实 Run 探针发现 sealed tools 未进 Run/model、allowedOperations 收窄未撤权、capabilityVersion 误取包版本。已在原会话正常结束且 PID 消失后交 [review5](../verification/E01-review5.md)，日志 `/tmp/keeco-e01-review5-claude.jsonl`。技能真实字节、领域最终模型客户端、真实能力注册和多 Agent 差异行为继续验收。
- P21a review1 正常结束，Codex 四文件 117 项独立通过，日志 `/tmp/keeco-p21a-independent-current.log`。源码审查又发现候选 assets.revision 无 DEFAULT 而 INSERT 未给值、text[] login_story_lines 却传 JSON 文本。已恢复原会话执行 [review2](../verification/P21a-review2.md)，日志 `/tmp/keeco-p21a-review2-claude.jsonl`，允许编写独占 PG 测试，但共享 PG 执行仍仅 Codex 串行。app/identity/model-gateway 不转交；P21a 尚未接生产权限与 API。
- P25b 继续双向 A2A 插件与官方 SDK 互操作，源码仍在写入；不把半写文件的临时语法失败当作最终交付。核心端口缺口保持显式，不允许假主体、假成功或第二 Run 权威。
- **D01 完整应用镜像已获得实际证据**：03:49 快照真实构建 exit 0，API/原前端同端口、34 生产依赖解析、80 symlink 无悬空、运行用户 node、live 200 / 无 DB ready 503、优雅停止 exit 0、docker save 归档均成功；仅本任务临时资源已清理。详见 [P20 §7](../verification/P20.md)。不是 compose/多平台/升级恢复验收，也不包含随后正在修改的源码。
- 最新完整 `npm run check` 日志 `/tmp/keeco-takeover-0353-check.log` 在 lint exit 1：P25b 在途 server 语法与 Document 新测试两处未用变量；未跑到后续阶段。Document 作者后来已定向修复 lint，完整全量门禁仍待稳定窗口复跑。所有局部结果按时间窗口记录，不回写成整体已完成。
- P21a 后续独立验证使用本机 PostgreSQL 17.10 全新临时集群，只有目录 0700 内的 Unix socket、不监听 TCP。候选 SQL 创建成功，实际 store 调用分别复现 22P02 数组参数错误、23502 revision 非空错误；日志 `/tmp/keeco-p21a-pg-independent.log`。测试集群已停止并清理，不涉及共享 PG、旧库或任何真实配置。原前端三个契约快照再次只读核对通过。

## 第十轮：并行接续与独立复核（2026-09-19 11:36）

用户明确允许分派所有可用智能体。Codex 继续负责计划、架构审查与集成；业务编码交外部工具。上一轮已形成真实缺陷与修复证据，属于进展。所有状态按实际进程/界面核实，不据旧日志宣称持续运行。

- E01 第五轮与 P21a 第三轮已正常结束；A2A 第一轮和 ZCode Office 于凌晨因 429 终止。11:30 核实已过 05:06:59 重置时间，重新领取任务，没有与旧写入者重叠。
- Codex 独立限定测试 105 项通过、29 项明确跳过（其中包括两个 P21a PG 文件的 17 项与 Document 的 12 项 PG）；日志 /tmp/keeco-review-0446.log，实际执行时间 11:29。不能把跳过算通过。Document review1 的五个内存回归已消失。
- P21a 真实 PG 17 项中 16 通过，重建 pool 的标签测试缺 models fixture 而失败；日志 /tmp/keeco-p21a-pg-1132.log。原会话已接 review4 修测试前置，不为缺表伪造 usage。之前 jsonb 故事行、asset revision 与标签去重反例均保留。完整生产权限/API 接线仍待 P01b。
- E01 独立 68 项 authority/dispatch/bound-client 通过，但 v2 技能字节直接按全局摘要读 blob、先全部缓存后核对长度，以及插件 handler 缺可信 invocation/signal 的源码问题仍待处理。[review6](../verification/E01-review6.md) 已交原会话；日志 /tmp/keeco-e01-review6-claude.jsonl。identity 已移交 P01b，model legacy-import 已移交 Cursor，E01 不再修改这两个范围。
- [P01b](2026-09-19-p01b-coding-task.md) 已实际开始读取旧身份最终角色/权限实现；Claude 日志 /tmp/keeco-p01b-claude.jsonl。数据库权限权威、治理事务与 Cordis 生命周期为本批目标，其他身份产品能力保持后续范围。
- Cursor 原 KeeCo P04 会话已显示 [M01b](2026-09-19-m01b-coding-task.md) 指令并开始 Planning next moves，独占模型 legacy-import、导入 CLI 与对应测试/报告。目标是一致源快照、审阅计划、持久恢复与四表对账；不是实际生产数据 apply。
- 两个审查智能体分别复核 A2A 与 Office：A2A 56 项局部测试通过，但独立探针仍发现任务归属、错误分类和关闭等待缺口；Office 16 项失败，worker 的 formats 导入与释放存在问题。审查报告供原编码会话继续修，不关闭 P25b/P14。
- 根 metadata 已登记 Office/API 依赖与 project references、protocol-a2a 根 reference；Office lock 同步仅更改 apps/api 记录。没有据此注册 A2A 生产路由或声称 Office 已可执行。
- 最新 npm run check 在 lint 阶段失败：Office 两项、A2A 三项，共五项；日志 /tmp/keeco-integration-1133-check.log。未进入后续全量类型/测试/构建，不沿用历史全绿。

共享 PG 和全量检查仍仅 Codex 串行执行。编码者只运行各自纯内存/回环用例，并显式过滤自动 PG。前端保持不变，不提交、不发布，不运行旧生产数据迁移。

11:37 验证增补：P21a review4 正常结束后，Codex 真实 PG 2 文件 17/17 全通过（`/tmp/keeco-p21a-pg-review4.log`）；Document 3 文件 49/49 全通过，包含 12 项 PG（`/tmp/keeco-document-pg-1138.log`，实际 11:34 运行）。根 `tsc -b` 通过（`/tmp/keeco-integration-1137-types.log`）。A2A [review2](../verification/P25b-review2.md) 已交原 Claude 会话，日志 `/tmp/keeco-p25b-review2-claude.jsonl`。上述不替代当前失败的完整 check。

11:40 接续句柄：

| 工作           | 当前所有者与证据                                                           | 文件边界 / 下步验收                                                                                                |
| -------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| P01b           | Claude session 97a0cc23-caa5-41c1-8b38-4facec42ce3a，PID 58381 已核实 live | identity 权限/角色、指定适配器及候选 SQL；不改 app                                                                 |
| E01 review6    | Claude session 35cbe54a-1f69-4f31-9ada-c72b98446088，PID 62031 已核实 live | runtime/skills/受信工具上下文；排除 identity 和 legacy-import                                                      |
| P25b review2   | Claude session 3f850847-49b7-4817-89ff-7b5fbcb89df6，PID 64240 已核实 live | protocol-a2a 与命名测试；已读 review2，补充慢 SSE 真实探针见报告末尾                                               |
| M01b           | Cursor 原 KeeCo P04 会话已读取卡及 12 个源码，界面显示继续分析             | 模型 legacy-import 与导入 CLI，禁止真实数据 apply                                                                  |
| P14-5b review2 | ZCode 原任务已显示完整接续消息、“工作中”与停止按钮                         | Office/指定 Document 文件；[review2](../verification/P14-5b-review2.md) 的 worker、授权、16 操作和恢复要求全部保留 |
| P21a review4   | 原 Claude 已正常结束，Codex 17/17 PG 通过                                  | 释放编码窗口，等待 P01b 权威完成后生产组合集成                                                                     |

两个 Codex 审查智能体已交付 A2A/Office 报告与实际探针；没有修改业务代码或运行 PG。技能审查子任务未完成，Codex 已以源码审查形成 E01-review6 并交原编码者补授权行为验证，没有把该子任务计为通过。Cursor CLI 的可用性探针已退出，实际编码通过现有 Cursor UI 会话运行。各任务后续仍须重查 live 状态；此表不是永久运行证明。

## 第十一轮：ACP 开工、协议 PG 与迁移精度复核（11:51）

上一轮已完成真实验证、更新计划并实际分派，属于进展。本轮在确认 E01/P01b/P25b 进程仍 live 后继续独立审查，没有按等待超时重启。

- P21a 原会话转接 [P25c](2026-09-19-p25c-coding-task.md)，当前日志 /tmp/keeco-p25c-claude.jsonl；已经读取官方 SDK。根新增 protocol-acp metadata，安装 SDK 1.4.0（与 sources.lock integrity 一致），lock 只新增 SDK、workspace 链接、manifest 三项，已有 version/integrity/记录全部不变；没有提前加 root/API reference 或 CLI 命令。官方稳定 v1 与 experimental v2 区分保持。
- [P25c SDK API 审查](../verification/P25c-api-review.md) 已提供七项纯 SDK 探针：初始化、并发、取消/关闭、权限选项和流消费均需领域边界补齐。P07 fd3 单次调用宿主不是长期 stdio，现有 RunSubmit 无可信多轮历史端口；精确集成缺口保留，不用拼 system prompt 或类型断言掩盖。
- Cursor 已实现 M01b 首版快照/dry-run/apply/checkpoint 与对账代码，并排队 [review1](../verification/M01b-review1.md)。root 临时调用实际 helper 确认微秒时间被截断、null 变 epoch，要求源摘要和目标核对都保持精度。queued 指令未当作已修复。
- P25b review2 当前五个出站反例已由 root 重跑通过，包括 8 并发一次 wire、主体 context 隔离、非法 continuation 零 wire、scope 编码、unknown 错误脱敏和 close 等待。慢 SSE 仍 produced=2/body=0。日志 /tmp/keeco-p25b-review2-root-recheck.log、/tmp/keeco-p25b-review2-root-inbound.log。
- root 单独创建 PostgreSQL 17.10 Unix-socket 临时集群，32 并发 record/claim 各一个胜者、不同主体与 agent 隔离、字段清除、重建 pool 持久读取均通过。但配置不同 search_path 的两应用仍访问固定 a2a schema，实测第二个返回 duplicate/sameIntent，已写 [review3](../verification/P25b-review3.md)。临时集群已停止并清理。此报告等待原 review2 完成后接续，不声称已分派修复。
- P25b 测试复跑遇到作者半写 recovery 文件语法状态，42 项/3 文件通过，第4文件未加载；日志 /tmp/keeco-p25b-review2-root-tests.log。不得沿用旧56通过声称当前全部稳定，也不在编辑中反复运行相同失败检查。完整 npm check 最近仍是五项 lint 失败，待作者收口后复跑。

## 第十二轮：扩大智能体分工与独立验收

用户再次明确工作可交所有可用智能体，不限 ZCode。继续保持每个模块一个编码所有者；审查智能体只读源码，独占自己的报告，Codex 串行负责共享 PG 和整体集成。

- Claude Code 保留 E01、P01b、P25b、P25c 四个已启动会话；E01/P01b/P25b 的原 PID 再次确认存在，日志显示正在测试或修改源码，不重复启动。
- Codex 智能体 `a2a_review` 接手 A2A review2 的独立验收，复核背压、关闭及任务归属；`office_review` 转接 P01b 权限矩阵和持久授权审查；新增 `migration_review` 审查 M01b 真实约束、事务、恢复与对账。各自报告为 `P25b-review2-independent.md`、`P01b-independent-review.md`、`M01b-independent-review.md`，分派不等于验收通过。
- Cursor 已实际读取 M01b review1，界面确认正在修改转换层、微秒时间与 JSON 数字处理。首版 root 独立测试为 20/20（含一个真实 PG 场景），日志 `/tmp/keeco-m01b-first-root-pg.log`；该结果不覆盖随后精度修复。真实迁移约束与测试 fixture 的一致性另行审查。
- E01 review6 已追加阻塞迭代器取消探针：abort 后仍未 settle、未调用 return，只有人工释放 next 后才得到 skill_read_canceled；见 `/tmp/keeco-e01-skill-cancel-probe.log`。追加反馈尚待原编码会话接续读取，不能记为已修复。
- ZCode AX 仍显示此前工作中状态，但状态长期不更新且截图与 AX 不一致，当前不能确认已经读取 Office review2。保留其写入所有权，不启动重叠 Office 编码者；此前 Document 的 49 项通过不证明 Office 工具完成。
- P25b review3 的部署 schema 隔离反馈、P25c SDK 补充审查仍须在原会话交付时核对落实。完整迁移目标、生产接线和未通过的全仓门禁均保持开放。

12:01 独立审查交付与接续：

- 三个审查智能体均已交付上述报告。A2A 已修复若干旧反例，但仍复现同 messageId 的任务读取隔离、超过 1,000 条意图的归属检查遗漏，以及流关闭/慢消费者 socket 清理问题。P01b 复现停用用户/租户仍改角色、非法模板平台授权、scope 混淆及未认证请求悬挂；其限定测试为 58 通过 / 11 失败。两份报告等待各自当前编码轮次收口后接续，不把报告生成当作修复完成。
- M01b 的 review1 精度修复已正常交付，root 随即运行两文件 24/24 通过，包含真实独占 PG 场景；日志 `/tmp/keeco-m01b-review1-root-pg.log`。随后把独立审查交回同一 Cursor 会话，UI 已显示消息、Thinking 与 Stop。修复内容是并发覆盖、软删除/protocol 比较、完整目标对账及四个业务唯一索引测试；0006 没有 FK 的事实已澄清。该新轮尚未验收，不关闭迁移任务。
- P25b 在途源码已出现 review3 的 schema 隔离实现，说明编码者已主动读取新增反馈；尚无终态交付，需以真实 PG 重跑确认，不能按源码注释宣称通过。

## 第十三轮：真实 PG 复验、原会话接续与 ACP 边界反例（12:08）

上一轮有源码独立审查、实际 PG 验证与已确认接续，属于进展。本轮未缩减原 S0—S4 范围。

- P25b review2+3 已正常终态且原 PID 消失。root 创建只开放独占 Unix socket 的 PG17 临时集群，五文件 **82/82 通过**（包含原先跳过的 9 项 PG），日志 `/tmp/keeco-a2a-review3-root-tests.log`。集群已停止并清理。随后在原 session 启动 review4，日志 `/tmp/keeco-p25b-review4-claude.jsonl`，PID 91225 确认 live，修复独立报告的四个任务归属/流清理问题，不改其他领域。
- E01 review6 正常终态后，root 四文件 **86/86 通过**；阻塞读取反例经正确 TS loader 重跑仍失败，日志 `/tmp/keeco-e01-review6-root-tests.log`、`/tmp/keeco-e01-review6-root-cancel.log`。已在原 session 接续 [review7](../verification/E01-review7.md)，日志 `/tmp/keeco-e01-review7-claude.jsonl`，PID 92295 确认 live。取消/截止时间须抵达 IO 所有者并确认资源释放。
- ZCode UI 已刷新出 11:53 的 Office 终态交付，先前状态不更新不能据此说它一直未执行。报告仍称 import 被 watcher 删除，但该归因无独立证据。已在同一任务送入具体接续要求，UI 确认显示消息与“工作中”：修真实编译/薄适配及全部 review2 行为，重写占位集成测试，禁止 PG 和其他领域写入。未恢复第二 Office writer。
- P01b 原 PID 58381 仍 live，继续完成候选 SQL/测试；独立权限审查已落盘，等待原轮次结束后接续。ACP 原 PID 69691 live，正在实现双角色；新增 [review1](../verification/P25c-review1.md) 实证有换行大帧绕过 maxLineBytes，服务读取 process.env 违反架构门禁。可信历史/长期 stdio 核心接点另由只读架构智能体细化，核心文件仍归现有所有者。
- 最新完整 `npm run check` 在 lint exit 1：Office 14 项、ACP 1 项，合计 15；日志 `/tmp/keeco-integration-1206-check.log`，未进入类型/全量测试/构建。独立 boundary 检查另报 ACP transport 的 YAML 配置违规。源码仍在编辑，该快照不作为最终交付结果，也不沿用历史全绿。

## 第十四轮：标准插件编码与身份终态反例（12:14）

- P01b 首轮正常终态且 PID 58381 消失。root 两文件 **69/69 通过**，日志 `/tmp/keeco-p01b-first-root-tests.log`；直接加载终态源码的四个真实服务探针仍全部复现停用主体/租户可改角色、非法模板授予平台权限和 scope 混淆，日志 `/tmp/keeco-p01b-first-root-probe.log`。已经恢复原 session 执行 [review1](../verification/P01b-review1.md)，日志 `/tmp/keeco-p01b-review1-claude.jsonl`。旧在途 HTTP 挂起测试已转绿，报告没有错误沿用；新增真实 PG 测试由编码者编写、root执行。
- 新 [P25d 格式编码卡](2026-09-19-p25d-format-coding-task.md) 已交原生智能体 `migration_review` 实际编码，唯一窗口为 imports/src 与命名新测试/fixtures/报告。根当日重新读取 Agent Plugins/Agent Skills 官方规范，仍按 Agent Plugins 1.0.0；实现标准发现/解析、真实目录边界、可移植导出和原导入链路交接。MCP Client、平台安装/撤销与实际互操作仍在 P25d 范围，后续单独集成，不能以本切片替代。
- [ACP 核心集成设计](2026-09-19-acp-core-integration.md) 已完成只读交接。H1 历史引用和 R unknown 回执排在 E01 当前轮次之后；P07-L 长期宿主须先明确释放文件，再安排单一 writer。当前规划不自动撤销现有目录写入权。另由只读智能体准备 P01 服务主体/协议认证交接，不能把 trusted-local 或默认管理员当外部认证。
- Cursor 界面确认继续修改 M01b 事务内重读、整行对账及唯一索引。ZCode 确认正在修真实 imports/类型，而非已证明外部 watcher；原生 UI 中重复排队的同义接续已移除，仅保留正在执行的一轮，未中断任务。
- E01 review7、A2A review4、ACP 原会话均有实际存活进程/更新日志；不因观察等待重启。共享 PG、全仓门禁仍由 root 串行。整体迁移没有达到完成条件。

## 第十五轮：按完整目标直接分派本机智能体（12:23）

用户要求尽快按目标分发、直接使用本机智能体。各所有者在目标范围内自主完成盘点、实现、定向验证和修复，不逐步等 root 批准常规选择。根智能体保留跨模块接口、metadata、共享PG及最终验收，单写入者规则不变。

| 执行者                 | 当前目标及写入窗口                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code E01        | 真实执行绑定、技能IO取消与资源关闭；原review7会话，runtime/skills/artifacts与指定API接线                                                   |
| Claude Code P01b       | 持久身份权限/治理、作用域与事务正确性；原review1会话，identity及指定薄适配                                                                 |
| Claude Code A2A        | 双向A2A协议、持久归属和流清理；原review4会话，protocol-a2a及命名测试                                                                       |
| Claude Code ACP        | ACP双角色、多轮/恢复/权限/stdio；原会话，protocol-acp及命名测试，核心依赖显式交接                                                          |
| Cursor                 | 模型四表可审阅迁移、精度、事务并发和完整对账；原M01b会话，legacy-import与CLI/tests                                                         |
| ZCode                  | 完整Office 16工具及Document接线/恢复；原P14-5b会话，不再保留重复排队指令                                                                   |
| Codex migration_review | [P25d标准包格式目标](2026-09-19-p25d-format-coding-task.md)，imports/src与新命名tests/fixtures；已出现实现且作者包级编译通过，等待交付验收 |
| Codex a2a_review       | [P25d MCP运行目标](2026-09-19-p25d-mcp-coding-task.md)，protocol-mcp/src与命名tests/fixtures；已实际派发，非只读审查任务                   |
| Codex office_review    | [P21b WebSearch目标](2026-09-19-p21b-goal.md)，websearch/src、新薄适配及命名测试；已完成源合同盘点并实施                                   |
| Kimi Code              | [P21e转换目标](2026-09-19-p21e-goal.md)，conversion/src、新薄适配及命名测试；新独立会话，禁止继续旧identity任务                            |

Kimi Code 已从 `/Applications/Kimi Code.app` 打开并确认原登录可用；新会话
`session_25c299f0-59d2-43c1-b9bd-226526e57103` 位于 KeeCo，UI显示完整目标消息与请求中/中断按钮。未恢复已停止的旧身份任务，没有第二identity writer。

root已提供 protocol-mcp/websearch/conversion metadata。MCP官方 client/core 2.0.0、开发fixture server 2.0.0的registry integrity与sources.lock一致，ignore-scripts安装成功；SDK安装新增8条lock记录，既有6条仅移除dev标记（cross-spawn依赖链进入运行依赖），既有version/integrity未改变。随后websearch/conversion各仅新增workspace manifest与链接两条记录。尚未提前加root/API/CLI references或声称生产接通。

服务主体的 [P01c接线目标](2026-09-19-service-principal-integration.md) 已准备：复用既有gateway_api_keys唯一凭据权威，C1身份→C2凭据→C3执行→C4协议→C5生产薄接线依次交接；当前P01b正确性收口前不抢写。完整目标、真实供应商/独立对端/生产数据切换门禁全部保留。

## 第十六轮：已交付项独立验收与下一完整目标（12:35）

- A2A review4 四项独立反例全部消失：跨主体同 messageId 隔离、超过
  1,000 意图的精确归属查找、close 等待 stream return、慢消费者真实 socket
  destroy。root 临时 PG 五文件 86/87；唯一失败是测试复用 ctx-1 导致混入
  其他用例。集群已停止清理。原 Claude 会话已实际读取并执行
  [生产 A2A 目标](2026-09-19-p25b-production-goal.md)，先修 fixture，
  再做批准 peer 持久目录、凭据作用域与真实领域/API 适配，不关闭 P25b。
- P25d 格式 writer 12:28 明确释放 imports 窗口。root 五文件 **71/71**，
  日志 `/tmp/keeco-p25d-format-root-tests.log`。静态标准解析、目录读取、
  导出与账本交接已落地；安装、Artifact 关联和 MCP 生产消费者尚缺，详见
  [格式报告](../verification/P25d-format.md)。目录读取要求独占静止 staging，
  不以 Node realpath 检查冒充 OS 并发安全边界。
- Cursor M01b review2 正常交付，root 两文件 **31/31**，包括两个真实 PG
  隔离场景；日志 `/tmp/keeco-m01b-review2-root-pg.log`。旧探针的
  findCompletedBatch 注入点已不在实际调用链，不能沿用其输出判断回归；
  按当前 applyPlan 事务入口重新注入验证，并发编辑/已完成批次缺行均拒绝。
  模型迁移窗口已释放，Cursor UI 确认收到并开始
  [P07-L / W 完整目标](2026-09-19-p07l-goal.md)。其 execution 文件与 E01
  H1/R 严格分开，共享 index 仍由 E01/root 协调。
- E01 review7 已终态，但独立审查在真实 ArtifactService 字节链复现 proof/open
  截止无法唤醒、late reader 未 close、close 跨截止仍成功等新边界；当前
  不认定闭环。[H1/R 后续目标](2026-09-19-e01-history-goal.md) 已实际在原
  Claude session 启动，日志 `/tmp/keeco-e01-history-claude.jsonl`，已确认
  读取独立报告与目标卡；先修反例，再顺序完成 H1/R，无需每一步停工。
  审查另追加真实 FsBlobStore close EIO 被吞的第五项反例，见报告末尾，须在
  后续验收确认作者也处理该补充，不能沿用其先前 close-failure 测试代替。
- MCP writer 已实跑官方 SDK 2.0.0 的 HTTP/stdio × 两协议版本四种往返，
  继续补权限、意图与生命周期反例；不是只读设计任务。Kimi Code UI 确认
  P21e 新会话实际读取旧转换领域并探索集成，未恢复旧身份任务。ZCode
  仍在本轮 Office 类型/行为修复中，不在在途状态重启。

全部迁移仍 active。root 12:36 又跑 `npm run check`，lint 退出 1：Office 13、
ACP 5、WebSearch 2，共 20 项；日志 `/tmp/keeco-integration-1237-check.log`
（文件名与实际分钟相差 1）。WebSearch 错误已反馈当前 writer；Office/ACP
仍在原轮自主修复。尚未进入类型、全量测试和构建，不能以局部绿色替代验收。
另跑原前端只读基线检查：三个契约文件摘要未改变；不等于业务 API 全部兼容。

12:39，Codex migration_review 完成 E01 独立审查后已接续
[标准包安装完整目标](2026-09-19-p25d-install-goal.md)，唯一写入 imports、
plugin-platform、新标准导入薄适配及命名测试。目标覆盖真实 Artifact 绑定、
安装/升级/撤销，skills/artifacts 仍由 E01 所有。MCP writer 当前 36/36 定向
实测通过，PG未运行、生产target尚待R；不把其普通 JSON 返回伪装 unknown。

## 第十七轮：身份 PG 实证、正式迁移与协议边界（12:46）

上一轮属于进展：有源码交付、独立测试、反例与实际新目标分派；没有遇到
必须等待用户才能继续的 blocker。总目标保持完整。

- P01b review1 正常终态，root 内存 82/82；真实 PG 16 项 14 通过/2 失败，
  失败为 undefined tx 的偶然 TypeError 和非法模板 fixture 先触发 NOT NULL。
  自动 42P01 projection-only 降级仍违背显式兼容要求。已将
  [review2](../verification/P01b-review2.md) 与 P01c C1/C2/C5 独占目标一次
  交回原 Claude，日志 `/tmp/keeco-p01c-claude.jsonl`，已实际读取旧
  gateway 管理/认证实现。access 凭据窗口给此会话，catalog/dispatch 不在范围。
- root 将已验收候选接为正式 `0038_branding_tags.sql` 和
  `0039_model_catalog_import.sql`；实际独占 PG 验证 37 条基线上升级两条、
  八表存在、身份/模型行保全、public 无变更、重放为空和 ready。
  详见 [正式迁移验证](../verification/2026-09-19-forward-integration.md)。
- ACP 完整帧/跨块/无换行/多帧超长反例现均拒绝，8 字节边界合法输入通过，
  日志 `/tmp/keeco-acp-line-bound-current-root.log`。process.env 与拼接
  历史仍在当前源中，原会话继续测试，未终态，不因此重启。
- MCP 根探针发现首次 authority 等待在 deadline 之前，close 也被其拖住；
  `/tmp/keeco-mcp-preflight-root.log` 有实证，writer 已确认并修前置/排队/
  late host 的取消责任。尚未冻结，所以 root 没有提前运行其 PG 用例。
- WebSearch 已有25项作者内存/真实网络/API通过，5项PG待root；API依赖与
  TS references 已由root补，lock仅apps/api一项改变。作者继续撤权时序回归。
- Cursor UI 已开始P07-L八文件实际编辑，Kimi新会话已写 conversion/types.ts；
  ZCode仍显示在途，截图与AX一致，未因静默而重启。没有重复writer。

## 第十八轮：根验收、真实安全反例与目标接续（13:03）

全部迁移目标继续 active，本轮有实现交付、根 PG 验证、独立反例和实际回派，
不属于无进展 blocker。没有提交、发布或操作生产数据。

- MCP 五文件 **53/53**（含三项 PG）通过，日志
  `/tmp/keeco-mcp-first-root-tests.log`。首次 authority/credentials 不返回的
  取消与 close 独立探针已恢复有界：`/tmp/keeco-mcp-preflight-fixed-root.log`。
  作者释放 MCP 后，接 WebSearch 独立审查及确认缺陷修复，不重复创建运行者。
- WebSearch 三文件 **37/37**（含五项 PG）通过，日志
  `/tmp/keeco-websearch-first-root-tests.log`。独立审查进一步复现 JSON
  Unicode 编码泄露合成凭据及新策略已被读取却沿用旧 ACL 发包两项缺陷；
  `/tmp/p21b-independent.log` 保留修前证据。a2a_review 独占原 WebSearch
  实现修复及真实用量事实扩展；office_review 独占
  [非模型计量完整目标](2026-09-19-nonmodel-usage-goal.md)，仅 usage 包和新增
  WebSearch usage adapter/index，不与前者同时编辑同文件。root 已加
  websearch→usage dependency/ref，lock 只改变 packages/websearch。
- 标准安装八文件 **87/87**（含一项多场景 PG）通过，日志
  `/tmp/keeco-p25d-install-first-root-tests.log`。真实上传/幂等注册/禁用安装/
  CAS 升级/撤销恢复已有领域证据；外部 owner 的持久 acquisition key 与
  迟到激活 fence 尚待技能/MCP 接线，不能认定完整可执行。migration_review
  释放安装写窗后接 P07 只读独立生命周期审查。
- ACP 原会话正常终态且 PID 已结束；root 四文件 **33/33**，日志
  `/tmp/keeco-acp-first-root-tests.log`。同一 session 已实际接续 H2 集成，
  日志 `/tmp/keeco-p25c-h2-claude.jsonl`：去除实际环境继承、协议文本拼接
  历史，消费 E01 H1/R，准备真实恢复/load 与 P07 接线；不修改其他 owner。
- Cursor P07-L/W 正常交付，root 三文件 **34/34**；但 root 自有临时 marker
  及进程独立实证：未批准兄弟目录可读、detached 后代存活而 released=true、
  祖先目录替换后 O_NOFOLLOW 仍越界读取。见 [review1](../verification/P07-L-review1.md)。
  已在原 Cursor 任务实际发送并确认继续执行，保留原写窗；未将此版本开放给
  不受信 ACP/MCP。Linux/Windows、CPU/内存等能力仍明确未完成。
- ZCode 12:28 是正常终态，旧 UI 快照曾停留生成中。刷新会话后发送了一条
  review3 完整接续指令（含两段同义文字，未创建第二 writer），已实际显示读取
  [Office review3](../verification/P14-5b-review3.md) 并改 service/tests。root
  前次 130/134 的四项失败与原目标全部要求继续保留，不能只修测试即收工。
- Kimi Code 新转换会话已实际写 ports/service/memory/pg，UI 当前 3/10；
  旧身份会话保持停止。Claude E01 H1/R、P01c、A2A 生产会话仍在途；不因
  静默或其他包暂时类型失败启动第二 writer。

root 13:02 再跑 `npm run check`，lint **16 项错误**后退出 1：Office 13、
conversion 1、P01c access/测试 2，均处在相应 writer 的工作窗口。日志
`/tmp/keeco-integration-1303-check.log`（名字 1303，实际开始 13:02）。
没有进入类型、全量测试或构建，不以本轮局部绿色宣布全仓或迁移完成。

13:05 接续：A2A 生产会话正常终态后，root 发现其出站凭据接点错误地指向
不可逆 hash 的入站 gateway_api_keys。已写
[P25b production review1](../verification/P25b-production-review1.md)，在原
Claude session 实际启动出站批准 peer 的加密配置/作用域授权实现，日志
`/tmp/keeco-p25b-credentials-claude.jsonl`。这不改变 P01c 的入站机器
认证权威，不允许转发或持久化本部署入站明文凭据。新生产 PG 尚待root。
P07 独立审查另复现 credentials 等待/close 后 late spawn、文件增长超限、
可变 grant 跨 turn 等反例，交原 Cursor 同轮处理，不另开业务 writer。

13:07，P07 六项独立反例报告已落盘，全部自有子进程和临时目录确认清理，
已作为一条后续消息加入原 Cursor 队列。migration_review 随即接续
[标准安装到 MCP 真实调用完整目标](2026-09-19-mcp-installed-goal.md)，独占
已释放 protocol-mcp、新 mcp-invoker 与命名测试/报告；不修改 plugin-platform、
E01 或 Cursor 文件。三个 Codex 执行位现在分别实现 MCP 安装消费、WebSearch
修复、非模型计量。WebSearch 作者报告45项通过仍在收尾，待冻结后根复验。

## 第十九轮：Cursor 接管分派，十条并行目标（20:20 启动，21:36 补记）

用户要求由 Cursor 接管任务分配。Codex 三个执行位在 13:07—13:13 中断且无终态
报告，本轮由 Cursor 子智能体接续，不再依赖 Codex。没有提交、发布或操作
生产数据；当前分支 `codex/foundation` 仍无提交。

分派材料在 `/tmp/keeco-dispatch-r19/`：`common.md`（通用规则）与每卡一份
`e01 / p01c / a2a / acp / p07l / office / p21e / websearch / nonmodel / mcp.md`。
规则：单写入者窗口；`tsc -b`、`npm run check`、真实/共享 PG、Docker 仅 root
串行执行；PG 测试只写；不得用 Echo/假登录/无条件 allow 掩盖未实现；交付为
更新各自 `docs/verification/<卡>.md` 并附"给 root 的接线清单"。

root 本轮唯一跨窗口改动：`packages/agent-runtime/src/index.ts` 根导出
`process-host / workspace-access / workspace-files / workspace-terminals`
（按 P07-L.md §3），串行构建 agent-runtime dist，解除 ACP 对 P07-L 公开类型的
阻塞。P07-L writer 只能向后兼容地扩展这些签名。

**执行位全部为无头/后台载体，不出现在各桌面客户端的会话列表里**（Kimi 除外）：

| 执行位                           | 目标                                                                                 | 载体                                                                  | 21:36 状态                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------- |
| Claude Code ① E01                | C3 机器主体来源、H1 policy v2、ACP 契约缺口、history/trustedPluginExecutors 生产接线 | `claude -p --resume 35cbe54a…`（无头 print 模式）                     | 21:03 正常终态，202 turns；`E01-history.md` 已更新             |
| Claude Code ② P01c               | §4 复验端口、§5 撤销/轮换、Cordis 插件、旧数据 dry-run                               | `--resume 97a0cc23…`                                                  | 21:29 正常终态，328 turns；自报六文件 72/72、三包 tsc 0        |
| Claude Code ③ A2A                | C4 真实认证事实、当前操作授权、独立 peer 互操作                                      | `--resume 3f850847…`                                                  | 21:01 正常终态；自报 7 套 94 通过/23 PG 跳过                   |
| Claude Code ④ ACP                | 消费 P07-L 隔离宿主、fs/terminal 每 turn grant、C4 admission、CLI stdio 入口         | `--resume 2bd2dee8…`                                                  | 21:10 正常终态；`P25c.md` 第三轮已写                           |
| ZCode Office P14-5b              | 两处编译错误、16 工具、集成测试重写、对齐插件执行契约                                | 无头 CLI `zcode.cjs --prompt --mode yolo`（`launch_zcode.py`）        | 21:00 正常终态；自报 6 文件 84 通过/12 PG 跳过、lint 13 项清零 |
| Kimi Code P21e                   | 转换真实领域端口 sources/experience/construction/collaboration/native 等             | 桌面会话 `session_25c299f0…`（K3），经本地 REST `POST …/prompts` 下发 | 20:45 `P21e.md` 更新，会话 idle                                |
| Cursor 子智能体 P07-L            | 受控出口、资源限额、行范围、生产工厂                                                 | 后台子智能体                                                          | 20:41 首次启动被用户中断随即终止（无产出）；21:36 重启         |
| Cursor 子智能体 P21b             | Unicode 转义泄露、旧 ACL 发包闭合 + 真实用量事实                                     | 后台子智能体                                                          | 同上，21:36 重启                                               |
| Cursor 子智能体 非模型计量       | usage tsc 清零、事件模型、真实 WebSearchUsagePort adapter                            | 后台子智能体                                                          | 同上，21:36 重启                                               |
| Cursor 子智能体 MCP 安装真实调用 | 可注入 owner、SecretsBox、`mcp-invoker.ts`、SDK 2.0.0 loopback                       | 后台子智能体                                                          | 同上，21:36 重启                                               |

会话日志：`/tmp/keeco-{e01,p01c,a2a,acp}-r19-claude.jsonl`、
`/tmp/keeco-office-r19-zcode.log`。Claude 会话可用 `claude --resume <id>`
在终端接续；ZCode 无头会话不进入桌面端会话列表。

ZCode 无头启动实证：CLI 与桌面端配置分离，需 `~/.zcode/cli/config.json`
（`model.main` 为 `provider/model` 字串 + `provider.bigmodel` anthropic 端点）。
CLI 解析 API key 时 `ANTHROPIC_API_KEY` 优先于 `BIGMODEL_API_KEY`，本机 shell
的 Claude 中继 token 会被误发给 bigmodel（表现为 "Client signing credential
must contain one separator"）。启动器剥离 `ANTHROPIC_*/OPENAI_*/ZCODE_*` 后以
桌面端同一 coding-plan key 经环境变量注入，`--mode plan` 探针回复 OK（退出 0）。
key 未写入任何新文件或仓库。`--max-turns` 在 help 中列出但解析器拒绝，未使用。

21:51—21:54 两个子智能体先后终态：P21b WebSearch 自报 48/48（5 PG 跳过），
两项独立缺陷已有回归；其把 `UsagePort.record` 扩为必填 `sentBytes/durationMs`
（超出"只扩展不改形"的授权，但非模型计量 writer 已同步适配，`tsc -p`
usage/websearch 均 0，root 接受为既成事实）。非模型计量自报 36/36、模型回归
22 通过/14 PG 跳过、usage tsc 0，新 `docs/verification/nonmodel-usage.md`；
**违规披露**：其为验证 describePg 守卫实际对真实测试库跑了一次
`tests/integration/nonmodel-usage.test.ts`（7/7，随机 schema 已 drop，未读打印
秘密）。root 记录为规则违反，不追加处罚，串行复跑时以 root 结果为准。两报告
的接线清单（websearch 需先 emit dist、`NonModelUsageMetering` 在 app.ts 588 行
后装配与 onClose 顺序、迁移编号）进入 root 待办。

**21:59 root 分派事故更正**：上表"20:41 首次启动被中断随即终止"判断错误——
第一批四个子智能体实际一直存活。第一批 WebSearch 子智能体 21:59 终态，报告
其独占窗口在 21:38—21:50 被"第二写入者"（即 root 21:36 重启的同卡子智能体）
编辑；它未回滚、等待静默后独立复验并叠加修复（`decodedViews()` 补
`%XX`/混合大小写 `\uXXXX`/实体分层编码缺口，50/50，报告已更新）。因此 P21b、
非模型计量两卡各有两个写入者串行/交叠完成，最终状态 tsc 0、测试通过，root
接受但需在复验时逐文件核对。P07-L、MCP 两卡当时仍双写入者在途：root 22:00
向三个重复者（非模型第一批、P07-L 第二批、MCP 第二批）发中断指令，令其停止
编辑、不回滚、只回报已改文件清单；保留第一批 P07-L 与 MCP 为唯一写入者。
教训：子智能体转录文件在运行中不落盘，不能以其大小判断存活。

22:01 停机回报：非模型第一批**零改动**（只读），其只读观察进入 root 复验清单：
`markFailed` 非法 attempts 时 memory 抛 `invalid_event` 而 PG 静默零行；pending
容量上限为全局非按租户；`index.ts` 不导出 ledger 类（装配应引用
`InMemoryUsageStore/PgUsageStore`）；候选 SQL 未编号。MCP 第二批在 21:40—22:00
**已重写** `installed{,-store,-types}.ts` 并新建 `mcp-invoker.ts`、
`tests/fixtures/mcp-installed/{server.mjs,helpers.ts}`、`tests/mcp-installed.test.ts`
（11 项 7 通过、4 项未修），未重建 dist、未写 PG/SQL/报告。root 已把其改动清单
与其对 13:13 基线诊断出的 10 项缺陷（actor 入指纹、close 全量 tombstone 无恢复、
外部 owner release 恒需 remoteRelease、凭据失败误报 connect_failed、能力名
`plugin.<component>` 与 E01 `plugin.<packageKey>` 不一致等）转交第一批 MCP
writer，令其重读磁盘现状后作为唯一写入者收口，并在报告加"双写入者痕迹"节。
22:02 P07-L 第二批停机回报：其已改 `sandbox-policy / process-host /
workspace-files / workspace-file-host.ts` 与两测试文件、新增两 fixture，自报
p07l tsc 0、三文件 51/51、eslint/prettier 0，未写报告；实证 macOS 上
`ulimit -t` 生效（SIGXCPU）、RLIMIT_AS/DATA/RSS 返回 EINVAL（内存限额不可
宣称）、Seatbelt loopback 单端口放行有效。root 同样把全部改动清单与兼容约束
（ACP 测试字面量 `cpuLimits:false`、`host.ts` 消费签名）转交第一批 P07-L
writer 作唯一收口者。
22:25 P07-L 第一批 writer 终态：其此前无任何编辑，故无冲突，保留第二批设计并补
`exceeded:'cpu_time'`、工厂 `credentialRefs`/`executableSha256` 与 `spawn envRefs`
作用域、`isolated.ts` 源码优先解析、mkdir 后重走未跟随路径、真实 `fetch` 经
CONNECT 代理 fixture；`P07-L.md` 重写含能力矩阵与 §8 双写入者痕迹。**root 复跑**
`tsc -p tsconfig.p07l.json` 0、三文件 **52/52** 退出 0，日志
`/tmp/keeco-p07l-r19-root-tests.log`。明确未完成：内存限额（macOS RLIMIT
EINVAL，保持 false 并拒绝）、Linux/Windows、代理非鉴权边界。接线：串行
`tsc -b agent-runtime`；bootstrap 用 `createOsIsolatedAgentHost(config)` 并在关停
调用 `port.close()`；Node agent 走 `fetch` 需 `NODE_USE_ENV_PROXY` 入 env 白名单且
目标按 `https` 批准。

22:48 MCP 第一批 writer 终态（十条全部落地）：重读磁盘后保留第二批的 owner 设计
并补 `release()` 保留失败原因、连接内租约失败改报 `credentials_unavailable`、修
4 项断言、新增 `tests/mcp-installed-invoker.test.ts`（7，真实 `createPluginTarget`）
与 `tests/mcp-installed-pg.integration.test.ts`（3，只写）、候选 SQL、报告含双写
入者痕迹；自报 6 文件 70/70、tsc/eslint/prettier 0。**违规披露**：22:12 一次合并
运行因文件存在式守卫实际打到测试库（随机 `p25d_mcpi_*` schema 已 drop），第三
个 PG 用例当时失败、修复后未复验。未完成：elicitation 决策端口、approve/revoke
HTTP 管理面。接线：`apps/api/src/plugin-execution.ts` 在 `createPluginTarget`
前 `createMcpPluginExecutor({owner,pluginKey,version})` → `registerTrustedPluginExecutor(mcp.executor)`，
启动 `mcp.resume()`、关停先 `mcp.close()` 再 StandardPluginService；同一 owner 入
`owners['mcp-server']`；stdio 在 P07 宿主验收前保持 `transport_not_enabled`。

**root 串行验收（22:50 起）**：`tsc -b packages/agent-runtime`、`tsc -b
packages/protocol-mcp`、全仓 `tsc -b` 均退出 0（日志
`/tmp/keeco-r19-root-tscb-*.log`）。`tsc -p tsconfig.tools.json`（测试文件
类型）**232 项错误**，集中在 `agent-runtime-service`(37)、`a2a-protocol`(27)、
`a2a-pg.integration`(25)、`execution-binding*`(31)、`execution-history`(13)、
`office-service`(9) 等——主因是 E01 本轮把 `submit`/`claim` 返回改为
`{outcome, run|record}` 判别联合、principal 新增 `authenticatedBy`、A2A message
类型收紧，而各测试未随之更新（vitest 不做类型检查故能通过）；这是
`npm run typecheck` 门禁的当前阻塞，需回派 E01/A2A/Office 三个 writer 修测试类型。
`eslint .` 5 项均在 P07-L 新 fixture（`no-undef` setTimeout/fetch），
`check-boundaries` 1 项为 `process-host.ts` 注释文字含 `process.env` 触发正则；
两者属集成噪音，root 已直接修（加 `/* global */` 声明、改注释措辞），复跑
eslint/boundaries 退出 0。`prettier --check .` 33 文件未格式化（多为历史
`docs/migration/*`、`.vitest/json/output.json`、`P14-5b.md` 等），待 vitest 结束后
root 统一 `--write`。全量 vitest（含 PG）以脱离终端方式运行中，日志
`/tmp/keeco-r19-root-vitest-all.log`。

以上"自报"数字均未经 root 复验（P07-L 除外）。root 后续：待四个子智能体报告落盘后，串行
执行各卡 PG 集成测试、`tsc -b` agent-runtime、`npm run check`；按各报告
"接线清单"处理 app.ts / trustedPluginExecutors / usage plugin 注入；独立复验
反例写入 `docs/verification/<卡>-reviewN.md` 回派原 writer。局部绿色不宣布
整项完成。

## 第二十轮：Kimi 接管规划/编排，root 串行验收结果与修复分派（23:05 起）

用户 23:00 要求由 Kimi（桌面会话）接管任务规划与编排，原 Cursor 的 root/集成分职责移交。
十条并行目标均已终态（最后 MCP 第一批 22:48），无在途 writer，当前为 root 独占
写入窗口。本记录先落盘 root 验收事实，再列修复分派；自报数字仍以 root 复验为准。

**root 串行验收事实（22:50—23:05，日志均在 /tmp）：**

- `tsc -b packages/agent-runtime`、`tsc -b packages/protocol-mcp`、全仓 `tsc -b`
  均退出 0（`keeco-r19-root-tscb-*.log`）。
- 全量 vitest（含 PG）退出 1：183 文件 **7 失败** / 174 通过 / 2 跳过；2541 用例
  **23 失败** / 2481 通过 / 37 跳过（`keeco-r19-root-vitest-all.log`）。
- `tsc -p tsconfig.tools.json`（测试类型）**232 项错误**未关闭，主因 E01 本轮
  `submit`/`claim` 判别联合、principal `authenticatedBy`、A2A message 收紧后各测试
  未更新（vitest 不做类型检查故当时能过）。这是 `npm run typecheck` 门禁当前阻塞。
- eslint / check-boundaries 前一轮已由 root 直接修复，退出 0。
- `prettier --check` 33 文件未格式化；vitest 结束后 root 已统一 `prettier --write`，
  23:05 复跑 `--check` 退出 0。

**23 项失败归因（按错误文本，归口修复 writer）：**

| 失败文件                                    | 失败数 | 错误事实                                                                                                                                         | 归口                                      |
| ------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `tests/identity.test.ts`                    | 6      | PG 报 `关系 "identity_user_roles" 不存在`，身份 schema 与候选 SQL/测试建库不一致                                                                 | Claude Code ② P01c                        |
| `tests/gateway-access.test.ts`              | 6      | `gateway_api_keys 的 "service_account_id" 字段不存在`，另有 INSERT 列数不匹配                                                                    | Claude Code ② P01c                        |
| `tests/api-gateway-admin.test.ts`           | 1      | 同上 service_account_id 链路，HTTP 全生命周期 500                                                                                                | Claude Code ② P01c                        |
| `tests/gateway-service-accounts-pg.test.ts` | 1      | 同上 service_account_id                                                                                                                          | Claude Code ② P01c                        |
| `tests/integration/conversion.test.ts`      | 8      | `INSERT 的表达式多于指定的字段数` / `ConversionError: 无法保存转化任务` / 建任务 500≠201，P21e store SQL 与其候选 schema 不一致                  | Kimi Code P21e                            |
| `tests/integration/office.test.ts`          | 1      | `render returns real vector output` 返回空串（期望 `/<svg/`），渲染链路未产出                                                                    | ZCode Office P14-5b                       |
| `tests/acp-isolated-host.test.ts`           | 1      | ACP 测试字面量期望 `{code:'network_unsupported'}`，实际 IsolationPolicyError `network.egressHosts…`；P07-L 双写入者收口后行为与 ACP 侧契约未对齐 | Claude Code ④ ACP（与 P07-L §8 契约对表） |

**修复分派（第二十轮首批，均限各自窗口，修完只报改动清单，公共接线仍归 root）：**

1. Claude Code ② P01c：对齐身份/gateway 候选 SQL、测试建库脚本与实际列定义；
   复跑 `tests/identity.test.ts`、`tests/gateway-access.test.ts`、
   `tests/api-gateway-admin.test.ts`、`tests/gateway-service-accounts-pg.test.ts` 至全绿。
2. Kimi Code P21e：修 conversion store INSERT 与候选 schema 列不一致、建任务 500；
   复跑 `tests/integration/conversion.test.ts` 8 项至全绿。
3. ZCode Office P14-5b：排查 render 空输出（存储包→向量渲染链路），复跑
   `tests/integration/office.test.ts`。
4. Claude Code ④ ACP：按 P07-L.md §8 实际能力矩阵对齐 `acp-isolated-host` 期望或
   补齐 host 侧 `network_unsupported` 映射，二者取一并记录决策。
5. 测试类型 232 项：回派 E01（`agent-runtime-service`/`execution-*` 等）、A2A
   （`a2a-protocol`/`a2a-pg.integration`）、Office（`office-service`）各自修测试类型，
   以 `tsc -p tsconfig.tools.json` 退出 0 为验收。

**root 待办（串行，修复回派前不启动并发写入）：**

- 各报告接线清单：websearch emit dist；`NonModelUsageMetering` 于 app.ts 588 行后
  装配并确认 onClose 顺序；MCP `createMcpPluginExecutor` → `registerTrustedPluginExecutor`
  与启停顺序、owner 登记；bootstrap `createOsIsolatedAgentHost(config)` + `port.close()`；
  E01 history/trustedPluginExecutors 生产接线复验。
- 候选 SQL 编号统一分配（P01c、P21b、nonmodel-usage、P25d-mcp-installed、P21e 等），
  与 P22 对齐，不动已应用 0001—0005。
- 修复回收后 root 复跑：相关测试文件、`tsc -p tsconfig.tools.json`、全量 vitest、
  `npm run check`、`npm run frontend:check`；独立反例写 `<卡>-reviewN.md` 回派。
- P07-L 唯一 root 复验项（52/52）保持；其余 writer 自报数字继续标记未复验。

**门槛重申：** 232 项测试类型错误与 23 项全量测试失败关闭前，不宣布本轮任一卡
整项完成；`npm run check` 全绿是下一轮分派的前置。

### root 补充（Cursor，23:10—23:35）：归因修正与已完成的 root 串行项

上表两处归因需修正，请编排方按本节分派：

- **P01c 的 14 项（identity 6 / gateway-access 6 / api-gateway-admin 1 /
  gateway-service-accounts-pg 1）不是 writer 缺陷，是 root 未完成的"候选 SQL 编号"待办**：
  这些套件对共享 `keeco` 测试 schema 跑 `migrate('migrations')`，而
  `identity_user_roles`（P01b）与 `gateway_api_keys.service_account_id`（P01c）只存在于
  `docs/verification/*-schema.sql`。root 已处理：
  - 新增 `migrations/0040_identity_authorization.sql`（= P01b-schema.sql 原文 + 4 行来源
    头注）与 `migrations/0041_identity_service_accounts.sql`（= P01c-schema.sql 原文 +
    3 行头注）。先在一次性 schema 里对 0001..0041 全链干跑（41 个文件应用、124 表、
    `gateway_api_keys` 含 `service_account_id/rotation_due_at/purpose/app_kind/hash_scheme`），
    再落盘；候选文件保留作评审留痕。
  - 新增 `tests/helpers/migration-baseline.ts`（`migrateBaselineBefore(pool,'0040',schema)`
    对 `migrations/` 做过滤副本仅应用 <0040；`migrationFile('0040')`），
    `tests/identity-authorization-pg.test.ts` 与 `tests/gateway-service-accounts-pg.test.ts`
    的"基线→旧世界→前向迁移"彩排改为从 0039 基线开始、应用提升后的 0040/0041 文件本体，
    语义不变且避免双重应用。
  - `tests/identity.test.ts` 共享 schema 清理 `TRUNCATE … CASCADE`（0040 新增 FK 子表）。
  - `tests/gateway-service-accounts-pg.test.ts` 旧世界建用户改用
    `new PgIdentityStore(pool, { preMigrationProjectionWrites: true })`（P01b 评审后严格
    store 对 42P01 必须失败，P01c 彩排未跟进——这一项是 P01c writer 的测试缺陷，root 顺手修）。
  - 复跑：identity / gateway-access / api-gateway-admin / identity-authorization-pg **全绿**；
    gateway-service-accounts-pg **9/11**，剩 2 项为 **P01c 真实产品缺陷**：
    `PgGovernedKeyStore.markRotationDue`（`governed-pg.ts:238`，由 `governed.ts:438` 旋转
    事务调用）先写 `replacement_key_id` 再插入替换键，违反
    `gateway_api_keys_replacement_key_id_fkey`；writer 只写不跑 PG 所以未暴露。
    **→ Claude Code ② P01c 修此项即可**，无需再动 SQL/建库。
- **`tests/gateway-access.test.ts` 一行的"INSERT 列数不匹配"归因有误**：该错误属
  `tests/integration/conversion.test.ts`（`packages/conversion/src/pg.ts:364` `insertJob`
  VALUES 个数多于列清单），P21e 行已正确。

root 还在本时段完成/发现：

- **A2A PG 套件不在全量 vitest 里**：`tests/a2a-pg.integration.test.ts` 以
  `KEECO_A2A_PG_TEST_URL` 环境变量守门（其余 PG 套件用 `.local/test-database.yaml`
  文件守门），全量运行中 23 项全部跳过。root 传入测试库连接串单跑：**7 失败 / 17 通过**
  （`/tmp/keeco-r19-root-a2a-pg.log`）：3 项 `approvePeer` 抛
  `a2a pg peer approvals: approve arbitration failed`（`protocol-a2a/src/pg.ts:716`，INSERT
  … ON CONFLICT … WHERE 条件下首次批准也返回 0 行）；4 项测试侧 `ReferenceError: SCOPE_A is
not defined`（`a2a-pg.integration.test.ts:886` `credInput`）。**→ Claude Code ③ A2A**，并建议
  其把守门改为与其它 PG 套件一致的文件守门，否则 root 门禁永远看不到它。
- 第十九轮新 PG 套件复跑通过：`integration/nonmodel-usage`、`integration/websearch`、
  `mcp-installed-pg.integration`（MCP 报告中"未复验的第三例"已通过）、
  `integration/a2a-interop`；`acp-isolated-host` 仍 1 失败（同上表第 7 行，实际返回
  `code:'invalid_args'`，消息 `network.egressHosts…`）。
- `.vitest/json/output.json` 为某 writer 遗留的 vitest json reporter 产物，root 已把
  `.vitest/` 加入 `.gitignore` 与 `.prettierignore`；`prettier --write .` 后
  `prettier --check .` 退出 0。
- 前端工作区未被本轮触碰，独立复验：`lint -w @keeco/client` 0 错 4 警告、
  `typecheck` 0、`test:client` 390 文件 / 2984 用例全绿。

**修正后的全量测试失败余量（root 复跑口径）**：conversion 8（P21e）、office 1（P14-5b）、
acp-isolated-host 1（ACP）、gateway-service-accounts-pg 2（P01c）、a2a-pg 7（A2A，需环境变量
才会跑）= **19 项**；测试类型 232 项不变。root 待办中"候选 SQL 编号"已完成 P01b/P01c 两项，
P21b / nonmodel-usage / P25d-mcp-installed / P21e 候选仍未编号（P21e 需先修 store 再编）。

**第二十轮修复分派启动（23:38—23:40，root=Kimi）：** 分派材料
`/tmp/keeco-dispatch-r20/`（common + 六卡），六路修复全部发出并确认存活：

| 卡     | 载体                                                      | 标识                                                         | 任务                                                   |
| ------ | --------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------ |
| P01c   | `claude -p --resume 97a0cc23-caa5-41c1-8b38-4facec42ce3a` | pid 36771，日志 `/tmp/keeco-p01c-r20-claude.jsonl`           | 身份/gateway PG schema 三方对齐（14 失败）+ 2 类型错误 |
| E01    | `--resume 35cbe54a-1f69-4f31-9ada-c72b98446088`           | pid 36773                                                    | 约 110 项测试类型适配判别联合/principal                |
| A2A    | `--resume 3f850847-49b7-4817-89ff-7b5fbcb89df6`           | pid 36775                                                    | 78 项 a2a 测试类型适配                                 |
| ACP    | `--resume 2bd2dee8-a361-4a92-91dd-5b1446520ff7`           | pid 36777                                                    | acp-isolated-host 契约对齐（1 失败）+ 26 类型错误      |
| Office | ZCode 无头 CLI（launch_zcode.py）                         | pid 36787，日志 `/tmp/keeco-office-r20-zcode.log`            | render 空输出根因 + 13 类型错误                        |
| P21e   | Kimi Code 桌面会话 `session_25c299f0…` REST 下发          | prompt_id `msg_01M2X53B1X436EZ9V0Z56A4YJ3`（status running） | conversion store SQL 三方对齐（8 失败）                |

PG 测试仍只编写、root 串行复跑；类型验收 `tsc -p tsconfig.tools.json --noEmit`
按文件 grep 清零。无主类型错误 `tests/mcp-installed-invoker.test.ts` 2 项由 root
串行处理。回收后 root 统一复跑：五个 PG 相关文件、`tsc -p tsconfig.tools.json`、
全量 vitest、`npm run check`。

**root 串行处理（23:49—23:55）：**

1. 无主类型错误 `tests/mcp-installed-invoker.test.ts` 2 项已修：`InstalledMcpOwner` 是含私有成员的类（名义类型），测试侧四个文件从相对 src 路径导入、app 侧从 `@keeco/protocol-mcp`（dist）导入导致双重身份。root 将 `tests/fixtures/mcp-installed/helpers.ts`、`tests/mcp-installed.test.ts`、`tests/mcp-installed-invoker.test.ts`、`tests/mcp-installed-pg.integration.test.ts` 的 protocol-mcp 导入统一为包名（dist 22:48 为最新）。`tsc -p tsconfig.tools.json` grep 该簇 0 错误；`tests/mcp-installed{,-invoker}.test.ts` 20/20 通过。
2. 迁移编号盘点（不晋升，仅登记映射）：P01b 候选已由 `0040_identity_authorization.sql` 全覆盖（同 7 表，含 `identity_user_roles`——故 identity 测试失败是测试建库未应用 0040 而非缺迁移）；P21a 已由 `0038_branding_tags.sql` 覆盖；P01c 已由 `0041_identity_service_accounts.sql` 覆盖；P05 草案即 0007；E01-history 为只读核验非迁移；M01b 由 0006/0039 覆盖。**待晋升候选 8 份**（下一空号 0042）：P21b、P21e（本轮修复中，晋升待回收后）、P25b、P25c、P25d-install、P25d-mcp-installed、P25d-mcp、nonmodel-usage。晋升动作在修复回收、候选定稿并经 PG 验证后由 root/P22 串行执行。

**第二十轮收口（00:20，root=Kimi）：六路修复全部回收，门禁全绿。**

writer 回收事实（自报均经 root 复验）：P01c（55 turns）修 rotate 事务 FK 顺序 + 2 类型错误；
E01（108 turns）110 项类型适配清零，另发现 artifacts 展开丢原型方法与 history 省键两个
潜伏缺陷；A2A（89 turns）78 项清零，另修 SCOPE_A 越界与 withResolvers 兼容两个潜伏缺陷；
ACP（52 turns）选方案 b 断言 P07-L 实际契约（裸主机名 → invalid_args 如实上报），26 项清零；
ZCode Office 统一 render 旧契约单页形状并修 3 类类型错误（13 项），47/47；
Kimi P21e 修 INSERT 占位符 $39→$38 与 lease 认领用例的共享 schema 污染（改用例级独占
schema）。两轮补充下发均经 REST/无头通道，载体终态正常。

root 串行事实：

- 复跑：P01c 四 PG 文件 42/42；office PG 10/10；E01 十七文件 351/351（54 PG 孪生执行）；
  A2A+MCP 七文件 56/56；conversion PG 8/8（先重建 dist——writer 内存测试走 src，
  PG 集成走包名 dist，同一陷阱 P01c 已自披露一次，后续卡片须写明"需 root 重建 dist"）。
- root 自修：mcp 簇 9 个测试文件 protocol-mcp 导入统一为包名（消除 src/dist 双重身份
  TS2322/TS2717）；`tests/helpers/p21a-pg.ts` describeP21a 显式标注（TS4023）；
  `tests/identity-migration.test.ts` 两处 TRUNCATE 补 CASCADE（0041 新增
  owner_user_id→identity_users FK 所致，root 晋升引入的回归，root 自修）。
- **事故与恢复**：23:03 prettier --write 把 4 个字节锁定协议 fixture 重排导致
  sources.lock.json 摘要失配（官方 schema×2、手写样本×2）。恢复：官方 schema 按 lock
  pin 提交重新下载并核对 sha256；ACP 样本从 P25a 会话日志提取原始 Write 内容；
  A2A 样本按 review3 的 `json.dump(indent=2)+\n` 规则重建——三者摘要均与 lock 逐位
  一致后落盘。`.prettierignore` 新增 `tests/fixtures/protocols` 防再发。教训：
  字节锁定资产目录必须先入 ignore 再允许全仓格式化。

终验（00:15—00:20）：全量 vitest 183 文件 181 通过/2 跳过、**2515 通过/26 跳过/0 失败**
（`/tmp/keeco-r20-root-vitest-final.log`）；`tsc -p tsconfig.tools.json` 0 错误；
`npm run check` 退出 0；`npm run frontend:check` 退出 0。r19 的 23 项失败与 232 项类型
错误全部关闭。各卡仍未勾选整项完成；接线 backlog（websearch dist、NonModelUsageMetering
装配、MCP executor 注册、P07-L bootstrap、8 份候选 SQL 晋升）转入第二十一轮。

## 第二十一轮：root 接线（00:45—01:20，root=Kimi）

**已接线并验证：**

1. **NonModelUsageMetering 装配**（`apps/api/src/app.ts`）：复用 585 行同一
   `PgUsageStore`（`PgNonModelUsageLedger` 已实现），`onError` 告警不内存顶替；
   onClose 在 `usageFlusher.stop()` 之后、`pool.end()` 之前 `await nonModelUsage?.close()`。
   下游消费（WebSearch adapter 注入）待 P21b 生产装配轮；无数据库时 null 注入即
   unavailable。`tsc -b apps/api` 0；计量/生命周期 28/28。
2. **8 份候选 SQL 晋升并应用**：0042 usage_nonmodel_events、0043 websearch、
   0044 capability_conversion、0045 protocol_a2a、0046 protocol_acp、
   0047 plugin_standard_install、0048 protocol_mcp_intents、0049 mcp_installed
   （逐字晋升 + 3 行头注，沿袭 0041 模式）。`npm run cli -- db migrate` 对开发库
   应用至 0049，无表名冲突、无事务不兼容语句。
3. **自查回归修复**：0047 的 `plugin_standard_*` 外键引用 plugin_installations/packages
   导致四个既有 TRUNCATE 失败（14 项），root 补 CASCADE（api-plugin-platform×2、
   imports-ecosystem-api、plugin-platform），复跑 30/30。与 0041 引入的
   identity-migration 回归同类——晋升含 FK 的迁移后必须全仓 grep 受影响 TRUNCATE，
   已记为 root 晋升检查项。
4. **核验无需动作**：E01 history 接线（app.ts:860 `createRunHistoryReader`）r19 已关闭；
   websearch dist 在根 tsc -b 引用内（tsconfig.json:107），check 构建即最新。

**延期决策（两项，均非缺陷，是前置缺失）：**

- **MCP executor 注册**：`StandardAuthority` 生产实现全仓不存在（P01 的资源授权端口
  尚未发布，app.ts:315 目录管理面临时角色映射即为该缺口的既有注记），且 MCP writer
  自报 approve/revoke HTTP 管理面、elicitation 决策端口未完成。没有授权端口的
  interim 适配会变成事实上的永久安全边界，违反不假装接通原则。延期至 P01 授权端口
  交付后的专门轮；dist 已随根构建保持最新，`registerTrustedPluginExecutor` 注册签名、
  owner 组装参数、启停顺序以 P25d-mcp-installed.md 接线清单为准。
- **P07-L bootstrap / ACP CLI stdio**：`acpHostFromOsIsolatedPort` 与
  `createOsIsolatedAgentHost` 均无生产消费点，ACP CLI 命令未注册（acp.ts 是纯库）。
  需要 CLI 命令 + 隔离 profile 配置 schema + principal 来源的完整功能轮，不做半接线。
  配置约束以 P07-L.md §4 为准（不填 memoryBytes、credentialRefs ⊆ 工厂批准集、
  关停走 port.close()）。

**门禁：** `npm run check` 退出 0（含 390 测试文件 2984 通过、构建、lint、format）；
`npm run frontend:check` 此前已 0。`trustedPluginExecutors` 生产注册表仍为空，与
E01-history.md 缺口 5 一致，随上述延期项一并关闭。

**第二十二轮分派启动（01:52，root=Kimi）：** P01 资源授权端口（身份侧）发往
Claude P01c 会话（`--resume 97a0cc23-caa5-41c1-8b38-4facec42ce3a`，pid 10425，
日志 `/tmp/keeco-p01authz-r22-claude.jsonl`，材料
`/tmp/keeco-dispatch-r22/`）。范围：StandardAction/InstalledMcpAction 权限码
注册表与 seed、服务账号主体授权、确定性映射规范（root 薄适配器的唯一契约）、
内存+PG 测试（PG 只编写）。app.ts 适配器与 CATALOG_ADMIN_ROLES 收编归 root，
候选 seed SQL 下一空号 0050。回收后 root 接线 StandardPluginService/MCP owner，
并评估 ACP CLI stdio 功能轮。

**第二十二轮收口（08:25，root=Kimi）：** P01 资源授权端口交付回收并完成 root 接线。

**writer 交付与 root 复验（全部以 root 复跑为准）：**

- 交付：`packages/identity/src/resource-permissions.ts`（10 权限码 plugin._/mcp._ +
  三张镜像映射表 + 全角色显式矩阵 + combined 助手）；authorization-service 服务主体
  支持（subjectKind 'service'，7 步判定次序，fail-closed 抛
  AuthorizationUnavailableError）；映射规范（模块头 + P01c.md §映射规范双写，root
  适配器唯一契约）；内存 27 测试 + PG 演练。
- root 复跑：内存 battery 181/181；PG 串行——新演练 7/7（writer 自报 8，实文件 7 个
  it，已核对无缺失）、identity.test 14、identity-migration 1、identity-authorization-pg
  16、gateway-service-accounts-pg 11、gateway-access 12、api-gateway-admin 5，全绿。
- writer 诚实记录 (t)：其首轮 battery 误含两份 PG 文件（PG 门为本 checkout 存在的
  .local/test-database.yaml），8 个 PG 测试在共享库真实执行且通过；root 已按清单
  串行复跑确认。(u) 注释 `*/` 提前终止已修；(v) dist 已重建，root 复核 dist 存在且最新。

**0050 晋升：** `docs/verification/P01-authz-seed.sql` →
`migrations/0050_resource_authorization.sql`（逐字复制 + 3 行头注），
`npm run cli -- db migrate` 已对开发库应用（applied: 0050）。0050 无新表/新 FK，
无需 TRUNCATE CASCADE 巡检。PG 演练 seedSql() 已自动切读编号文件并复跑通过。

**root 接线（app.ts + config）：**

- 授权平面：hoist identityStore/gatewayKeyStore；双实例断环（userAuthorization 供
  ServiceAccountService 自门控，resourceAuthorization 携 serviceAccounts.authority
  做资源判定），构造模式与 PG 演练一致。
- 薄适配器（唯一依据 = 映射规范）：standardAuthority（StandardAction→权限码，恒
  tenant scope）与 mcpPolicy（InstalledMcpAction→权限码；activationPrincipal 生产
  恒 null——管理面未落地前无受信激活调用方，StandardActor 无法携带 workspace 维度，
  拒激活优于伪造）。
- 标准栈装配：InstalledMcpOwner（PgInstalledMcpStore/PgMcpIntentStore/SecretsBox/
  late-bound platform delegate）→ StandardPluginService owners['mcp-server']；
  createMcpPluginExecutor 按 config.mcp.servedPackages（新增配置节，操作员声明显式
  暴露集，默认 null=不注册，fail-closed）逐包 registerTrustedPluginExecutor（先于
  createPluginTarget 快照）；启动 resumeSuspended（逐绑定失败记 monitor 不阻断启动）；
  onClose 中 installedMcp.close() 在 pool.end() 之前。
- executionBindingPlugin services 接线：serviceAccountLivenessAuthorityOf(
  serviceAccounts.authority, gatewayKeyStore)，关闭 E01 round-9 遗留的 services:null
  占位（执行绑定授权 69 测试全绿）。

**CATALOG_ADMIN_ROLES 收编：试接后回滚（本轮最重要发现）。** 收编后 5 个 API 测试
文件 7 个用例 403 回归，根因不是测试注入差异而是真实生产缺口：0040 只回填存量
identity_users.roles → identity_user_roles，迁移后经 IdentityService.createUser 新建
的用户不维护目录分配，目录判定会对新管理员静默 deny。收编以目录为唯一权威的前提
是 provisioning↔directory 同步存在，而该同步不存在。已回滚全部 17 调用点与
isCatalogAdmin 本体（保留 asr/memory/knowledge 三模块 resolveActor 的 Promise 放宽
——向后兼容，为下次收编预备），app.ts:346 留阻塞注记。同一缺口意味着 user 主体的
plugin._/mcp._ 判定对新建用户同样空授予：本轮 MCP 栈无生产 HTTP 调用方，无回归；
**MCP 管理面落地轮必须同带 provisioning↔directory 同步**。

**门禁（终态）：** tsc -b apps/api 0；tsc -p tsconfig.tools.json 0；全量 vitest
2549 通过 / 26 跳过 / 0 失败（/tmp/keeco-r22-root-vitest-final.log）；
npm run check 退出 0（/tmp/keeco-r22-root-npm-check2.log，含构建/lint/format）。

**下一轮候选（优先级序）：**

1. P01 provisioning↔directory 同步（createUser/角色变更维护 identity_user_roles，
   或目录惰性播种分配）→ 之后 CATALOG_ADMIN_ROLES 收编与 MCP 管理面才可持续。
2. MCP 管理面 HTTP（approve/revoke/elicitation 决策端口，P25d §7 未做项）。
3. ACP CLI stdio 功能轮（约束见 P07-L.md §4）。

## 第二十三轮收口（2026-09-20 晚，root）

**P01c（provisioning ↔ directory 同步）交付回收。** Claude 会话因 zai/GLM-5.3
模型失效中断，但交付已完整落盘（docs/verification/P01c.md 第二十三轮节）：
pg.ts 锚点 upsert、memory.ts opt-in provisionTenantAnchors、legacy-migration
仅全新行物化绑定、tests/helpers/directory-subjects.ts（mirrorDirectorySubjects）、
内存 8 + PG 8 目录同步测试、0051 候选 SQL、7 个 app 测试 setup 接镜像。
root 复验：内存 battery 189/189；identity-directory-sync-pg 8/8；
identity-migration 1/1；identity.test 14/14；identity-authorization-resource-pg
7/7；gateway-access 12/12；api-gateway-admin 5/5。

**0051 晋升并应用。** docs/verification/P01-directory-sync-backfill.sql 逐字晋升
为 migrations/0051_directory_sync_backfill.sql；`npm run cli -- db migrate`
输出 applied: ["0051_directory_sync_backfill.sql"]。数据-only、幂等、无新表/FK。

**root 修复（串行 PG 复跑发现的回归，两处）：**

1. 窄模式探测条件失效：writer 的锚点 upsert 使 pre-0040 schema 的首个失败从
   42P01/identity_user_roles 变为 42703/identity_tenants（status 列是 0040 加的），
   projection 回退不再命中。pg.ts 探测改为两种签名或关系（42P01∧identity_user_roles
   ∨ 42703∧identity_tenants），接口注释同步；identity-authorization-pg.test.ts strict
   断言改 42703（fail loudly 语义不变）。
2. fixture 语义对齐：锚点 upsert 使「有用户的租户即已注册」，
   t-ghost 未知租户场景改为建用户后 DELETE 锚点行；t-susp 手工 INSERT 撞唯一键
   改为 UPDATE name。两文件串行复跑 27/27 转绿。

**CATALOG_ADMIN_ROLES 收编正式落地（方案甲，r22 阻塞解除）。** app.ts
isCatalogAdmin 改为 async 目录判定（resourceAuthorization.authorize
model.manage，tenant scope），**fail-closed**：无授权面装配=admin false，不留
角色集第二权威；model.manage 持有集与原角色集精确等集，行为零变化。
knowledge 派生本轮仍判 model.manage（D2 只增不缩：workspace.content.manage
不含 model_admin，矩阵修正留给 D1/D2 卡 0052+）。16 个 resolveActor 回调
async 化（17 调用点 await）；channels.ts requireAdmin 改异步 user 对象签名；
r22 阻塞注记删除。回归处置：writer 的 7 个镜像文件之外，root 补接
api-gateway-admin、api-agent-construction、api-agent-runtime-package、
api-metering-wiring 四个 PG 文件的 mirrorDirectorySubjects；api-channels
bot-link 守卫测试转为 PG 拓扑（describePg + appWithPgIdentity）。

**测试确定性修复（因果链实证）。** api-agent-construction 的 native construction
断言失败：stack 实证为协调器 queueMicrotask 任务的采样时点问题（镜像接入改变了
setup 时序，detail 读取从「未启动 accepted」变为「管线中途 parsing」；pool-ended
崩溃是测试结束后后台任务的既有无害模式）。断言改为轮询 detail 至脱离瞬态管线
状态（10s 截止），实证健康终态为 succeeded。临时调试物（env 短路、onError
日志、DEBUG 输出）全部清除。

**并行 writer 事故处置。** deploy/edge 的 nginx-security-headers.conf 与 Caddyfile
被改名 writer 重写（KeeCo 品牌化）时丢弃了 CSP frame-src/img-src——前端契约
测试强制该边界。已在保留其 HSTS 取舍的前提下恢复完整 CSP 头。
API 覆盖率台账因 channels.ts 行号漂移执行 --write 再同步并过 prettier。
仓库目录已更名为 KeeCo，LinKeeDeck 为软链；包名全仓 @keeco/*。

**门禁（终态）：** 全量 vitest 2569 通过 / 26 跳过 / 0 失败；前端工作区
2984/2984；tsc -p tsconfig.tools.json 0；npm run check 退出 0（lint/boundaries/
build/format 全过）。注：npm run check 的前端段曾出现一次 2 文件抖动失败，
复跑消失，留观察。

**下一轮候选（优先级序）：**

1. D1/D2 角色-权限矩阵修正（迁移 0052+：member += workspace.access、
   system_admin += workflow.author、L1 角色补 B0；含 knowledge 派生的
   workspace.content.manage 归属修正）。
2. MCP 管理面 HTTP（P25d §7：approve/revoke/elicitation 决策端口；
   activationPrincipal 生产恒 null 待解）。
3. ACP CLI stdio 功能轮（约束见 docs/verification/P07-L.md §4）。
4. ToB/ToC 双模式落地预备（docs/plans/2026-09-20-identity-rbac-target-design.md
   §7/§8：tenants.kind、企业识别码颁发/兑换/吊销面、personal 空间呈现裁剪）。

## 第二十四轮（2026-09-20 晚，root）：D1/D2 角色-权限矩阵修正落地

**0052 迁移交付并应用。** migrations/0052_role_matrix_widening.sql：10 笔
放宽授权（member+=workspace.access；system_admin/tenant_admin+=workflow.author；
L1 四角色补 member 基线缺失码；model_admin+=workspace.content.manage），
INSERT-only + ON CONFLICT 幂等 + 存在性 DO 断言（不用全局计数，容忍既有
手工授权）。头注写明分叉点：自 0052 起矩阵不再是 legacy 纯回放，而是产品
语义。已应用到本地库（applied: 0052_role_matrix_widening.sql）。

**常量与判定同步。** ROLE_PERMISSION_GRANTS 平铺常量同步放宽（D1 派生式
结构重构留作本卡第二步，本轮先保行为一致）；app.ts knowledge 面从判
model.manage 派生改判 workspace.content.manage——放宽后两个码的角色集
精确相同（system_admin/tenant_admin/model_admin），语义债务关闭。
isCatalogAdmin 重构为通用 hasTenantPermission helper。

**pin 随动（D2 既定动作，均注明 0052 理由）：** identity-roles LEGACY_FINAL_MATRIX
放宽 + 「system_admin 不持 workflow.author」翻转为持有；union/模板合并/
none 模板三处权限清单补新码；「member 打不开目录」翻转为可打开
（workspace.access 开门）；identity-authorization resource 组合目录 pin
（system_admin 53=43+10、member 含 workspace.access）；resource-pg 的 129
计数**保持不动**（该套件是定点 0050 回放演练，0052 不在其范围，注释说明）；
identity-authorization 三处拒绝语义用例改用无角色用户承载（member 已持证）。

**只增不缩验证（实库）：** permissions=53、grants=139（129+10），10 笔放宽
行逐条点名核实存在；迁移结构上无 DELETE/UPDATE 旧行，129 笔存量全部保留。

**顺带修复（门禁抖动根因）：** src/client NotificationsPage.test.tsx 缺
afterEach(cleanup)，Antd 异步渲染任务在 jsdom 拆除后触发 window undefined
未捕获异常——上轮观察项的根因。已补 cleanup（对齐其余 135 处模式）。

**门禁（终态）：** 全量 vitest 2569 通过 / 26 跳过 / 0 失败；npm run check
退出 0（/tmp/keeco-check-r24b.log）。

**下一轮候选（优先级序）：**

1. D1 派生式常量重构（B0 + 专项增量 + 超集聚合，pin 锁展开结果；零行为
   变化，纯结构防漂移）。
2. MCP 管理面 HTTP（P25d §7）。
3. ACP CLI stdio 功能轮（约束见 P07-L.md §4）。
4. ToB/ToC 落地预备（tenants.kind、企业识别码面、personal 呈现裁剪——
   设计 §7/§8；Q1-Q3 默认值仍待所有者确认）。

**D1 派生式常量重构（同轮补落地）。** role-directory.ts 从平铺码表改为
派生声明：B0（member 基线 3 码）+ L1 四角色专项增量 + A0（tenant_admin
管理专属 27 码）+ PLATFORM_ADMINISTRATION（5 码），expand() 去重展开为
平铺行——展开结果与 0052 后矩阵逐码等价（identity-roles/resource/
authorization/directory-sync 117 pin 原样通过，全量 vitest 2569/0）。
结构防漂移由常量构造承担，判定 SQL 不动、无运行时继承。

**前端抖动根治（全局化）。** 继 NotificationsPage 后 KeyValueEditor 又出现
同类 window undefined——rc-component useDelayState 的定时 setState 在 jsdom
拆除后触发。逐文件补 cleanup 是打地鼠；改为 vitest setupFiles 全局注册
afterEach(cleanup)（shared/test/cleanup-setup.ts，幂等，与既有 135 处
手动 cleanup 兼容），NotificationsPage 内的点修保留。前端 390 文件
2984 测试全绿，npm run check 退出 0（/tmp/keeco-check-r25b.log）。

## 第二十五轮（2026-09-20 深夜，root）：MCP 管理面 HTTP + elicitation 决策端口 + activationPrincipal 生产接线

P25d-mcp-installed.md「未做」清单清零（dist 重建此前已做，提交不在本窗口）：

1. **elicitation 决策端口（包级）。** `InstalledMcpOptions` 新增可选
   `decisions: McpInputDecisionPort`，owner 创建 McpClientRuntime 时透传。
   缺省不宣告 elicitation capability，对端要输入保持 decline/unknown
   （fail-closed 语义不变）。fixture server 新增 `confirm` 工具（现代
   input_required 流程）；tests/mcp-installed.test.ts 新增 owner 级用例：
   无端口→unknown；有端口→恰好一次决策回调（连接/意图/nonce/round 身份
   齐备），accept 内容真实送达对端（14/14 绿）。

2. **activationPrincipal 生产接线。** app.ts 从恒 null fail-closed 改为
   真实派生：tenantId/subjectId/subjectKind 取自平台可信 actor（owner 侧
   principal_mismatch 校验仍在），workspaceId 取 config.runtime.workspaceId
   （本 profile 唯一工作区维度，与 httpExecutionPrincipal 同源），source
   标 'trusted-local'（启动 resume 无 live 请求通道，不冒称会话）。
   source 不参与批准 scope 匹配，HTTP 批准（'http-session'）与激活
   （'trusted-local'）在同一 scopeKey 上对齐。

3. **HTTP 管理面（apps/api/src/mcp-admin.ts）。** 全新面，无 legacy 契约，
   按现有 API 惯例设计：`GET/POST /api/v1/mcp/approvals`、
   `POST /api/v1/mcp/approvals/revoke`、`GET /api/v1/mcp/input-requests`、
   `POST /api/v1/mcp/input-requests/decide`。五条路由全部走
   PROTECTED_API_PREFIXES 会话守卫 + 每请求目录判定 `mcp.approve`
   （fail-closed）。principal 由会话+配置派生，body 永不供身份；批准列表
   经 store 事务读投影并二次剥除 sealedHeaders；McpBoundaryError/
   StandardPluginError 映射有界错误码（approval_conflict 409、
   approval_missing/mcp_installation_missing 404、endpoint_not_approved
   422 等）。`McpInputDecisionRegistry` 为生产决策端口：对端输入请求驻车
   （上限 64 满即 decline）、nonce 不出进程（HTTP 只交 requestId，回带
   由服务端补齐，stale_input_decision 防线保留）、signal abort 即撤、
   onClose 兜底 cancel。buildApp 返回值带出 registry 句柄供测试驻车。

4. **测试。** tests/api-mcp-admin.test.ts（PG 拓扑：内存会话 + 镜像目录
   主体；种子经同 schema/同 blob 目录的 test-side StandardPluginService +
   ArtifactService）：未认证 401、member 403 五路由全验、批准→列表→乐观
   并发冲突→再批准→撤销全链（密文与明文密钥断言不出响应）、未知安装
   404、决策驻车/跨租户不可见/abort 撤销/关闭兜底。共享 schema 残渣幂等
   修复：每轮唯一 packageKey（内容寻址资产重新上传本轮 blob 目录）、
   断言按 installationId 过滤而非绝对计数。连跑两遍幂等绿。

**门禁（终态）：** 全量 vitest 2574 通过 / 26 跳过 / 0 失败（基线 2569

- 新增 5）；tsc tools 无发射通过；npm run check 退出 0。

**下一轮候选（优先级序）：**

1. ACP CLI stdio 功能轮（约束见 P07-L.md §4）。
2. ToB/ToC 落地预备（tenants.kind、企业识别码面、personal 呈现裁剪——
   设计 §7/§8；**Q1-Q3 默认值所有者尚未确认**，仍按默认：不加 viewer/
   team_owner、留 L1、infra 码不剥离）。
3. Office 执行器与 HTTP 装配（ZCode 线验收后）。

## 第二十六轮（2026-09-20 深夜）：ACP CLI stdio 生产接线

关闭 P07-L.md §4 / P25c 第三轮接线清单中的生产入口缺口。不做半接线。

**交付：**

- `packages/config`：`acp.serve` / `isolation` / `peers`。isolation 拒绝
  memoryBytes、`network: open`、相对路径；凭据值必须覆盖 `credentialRefs`
  且无多余键（值只属于 gitignored local YAML）。缺省 `acp: null`。
- E01 `PrincipalSource` 增 `'acp-stdio'`；`executionPrincipalFromTransport`
  映射到该字面量。机器通道仍是 `'acp-host-grant'`。协作允许名单与
  plugin-target 走 `PRINCIPAL_SOURCES`。
- `acpHostFromOsIsolatedPort` 转发 `credentialRefs` → `spawn.envRefs`；
  每对端 network/cpu/memory/id/sha/timeouts 继续精确拒绝。
- `keeco acp serve`：YAML subject → 进程内 admission → stdio Agent 角色，
  stdout 仅协议。`keeco acp connect --peer`：组合期 `createOsIsolatedAgentHost`，
  无 isolation / 非 macOS 直接失败。关停走 `port.close()`。

**验证：** 定向 10 文件 151/31 skip；全量 vitest 2584 通过 / 26 跳过 /
0 失败（基线 2574 + 10）；前端 2984；lint / tsc-b / tools tsc / build 通过；
README 表行 prettier 收窄后 `prettier --check .` 退出 0。详见
[P25c.md](../verification/P25c.md) 功能轮。

**未做：** ACP PG 复跑、跨进程 `acp-host-grant`、模型目录数据库化、提交。

**下一轮候选（优先级序）：**

1. ToB/ToC 落地预备（tenants.kind、企业识别码面、personal 呈现裁剪——
   设计 §7/§8；**Q1-Q3 默认值所有者尚未确认**，仍按默认：不加 viewer/
   team_owner、留 L1、infra 码不剥离）。
2. Office 执行器与 HTTP 装配（ZCode 线验收后）。
3. 跨进程 `acp-host-grant` admission（CLI 现为同进程 C4 handle）。

## 第二十七轮（2026-09-21）：Office 执行器与 HTTP 装配

ToB/ToC 按设计 §7 仍是「后期要加、非本轮迁移范围」，且三个新增界面不能改前端；Q1–Q3 未确认。本轮改做已验收的 P14-5b 生产接线。

**交付：**

- Document + artifacts 同时存在时注册 `keeco/office@1.0.0` 执行器，并接通
  `POST /api/self/v1/plugins/deployment:keeco.office.office/tools/{op}`
  （人类调用，confirm 不按模型路径拒绝）。缺平面则 503，其它插件安装 404。
- 关停按实例从生产注册表卸下，避免测试多次 `buildApp` 撞 duplicate。

**验证：** `tests/api-office-http.test.ts` + plugin-tools / artifacts / mcp-admin /
execution-binding / mcp-invoker 定向绿。全仓门禁见收口数字。

**下一轮候选（优先级序）：**

1. ToB/ToC 落地预备（仍等 Q1–Q3；设计默认不加 viewer/team_owner、留 L1、
   infra 码不剥离）。后端可加 `tenants.kind` 与识别码面，不改前端页面。
2. 跨进程 `acp-host-grant` admission。
3. P14-5c 其余 Office 格式 / render preview 附件端口。

## 第二十八轮（2026-09-21）：Office render preview 附件与下载口

前端 `invokeOffice('render')` 在 `result.preview` 存在时走
`GET /api/self/v1/agent-attachments/download` 并校验 SHA-256。上一轮 HTTP
接线若只内联 SVG，这条契约仍是空的。

**交付：**

- render 经 AttachmentsPort 发布 preview 附件（身份同 Host preview 回调），
  HTTP 信封 `result.preview` 带 attachmentId / mediaType / sizeBytes / 裸 hex digest。
- 下载口读 Document Host 附件平面；无平面 503。未实现 upload/parse/text。

**验证：** office-service + api-office-http（含 download 往返）。
`npm run check`：lint / tsc / 后端 2591 通过 26 跳过 / 前端 2984 / build /
`prettier --check .` 退出 0。

**下一轮候选（优先级序）：**

1. ToB/ToC 落地预备（仍等 Q1–Q3）。
2. 跨进程 `acp-host-grant` admission。
3. P14-5c 六格式引擎。
