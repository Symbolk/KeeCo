# A05 手工/阻塞验收台账（A05 18 项 + 附则 #7-D 移交的 I09/H23/R13/R14）

本文件只服务 A05 在 `gate.md` 写入 `verification-authorized` 且全员写冻结后的
**统一隔离验收**。它不修改 A01 拥有的 `acceptance-matrix.json`，只把每条 A05 项
落成可执行的步骤、预期观察与证据格式。

> **附则 #7-D（2026-10-18 16:00）移交**：I09/H23（owner A01）与 R13/R14（owner A04）
> 的人工记录写入本文件，记录载体归 A05，属主与判据不变。四条在真实执行人按
> §2.8–§2.11 观察并签署前一律留在**未验证桶**；本文件不预签，不以提案代替记录。

## 0. 必须遵守的规则

- `manual` 与 `blocked` **永不计为通过**。只有按本文件实际观察并留下证据才算
  `pass`；未实现、缺生产端、缺真机一律记 `not_implemented` / `blocked`，并写明原因。
- 只在隔离资源中操作：临时 `dataRoot`（`mktemp -d` 下、0700）、空闲回环端口、
  per-run cookie 名、必要时 throwaway PostgreSQL TEST schema（用后删除）。
  **不触碰**日常 8080/4310/5173 服务、真实 `~/.keeco`、真实钥匙串条目与真实数据库。
- 开发期（本文件落盘时）不运行其中任何命令；命令仅在授权验收阶段执行。
  不使用 `npm test`（会先 build 再跑全量），一律按文件/按脚本精确执行。
- 每条证据落到验收报告（JSON + 终端输出 + 必要的截图），记录 `commit/脏树状态`、
  时间、平台、隔离路径前缀；失败与跳过同样记录，不删证据。

## 1. 状态总表（2026-10-18 静态核对）

| ID      | 类型    | 当前可执行性                                                                                                                                                                                                                              | 结论     |
| ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| H02     | manual  | 可执行（需 A01 完成 staging 构建）                                                                                                                                                                                                        | 见 §2.1  |
| H06     | blocked | 需真实 NAT/中继/IPv4-6/企业网络环境                                                                                                                                                                                                       | 见 §3    |
| H08     | blocked | 需真机休眠/换网/推送环境                                                                                                                                                                                                                  | 见 §3    |
| H12     | blocked | 需真机后台/权限撤销环境（M0–M2 真机）                                                                                                                                                                                                     | 见 §3    |
| H13     | test    | `tests/mobile-entry.test.ts`，可执行                                                                                                                                                                                                      | 见 §4    |
| H28     | test    | `tests/personal-local-host.test.ts`，可执行                                                                                                                                                                                               | 见 §4    |
| S13     | manual  | 部分可执行：A05 半边＝钥匙串丢失 fail-closed；"按预设恢复"整链需 A02 预设件                                                                                                                                                               | 见 §2.2  |
| S23     | manual  | **已交付未运行**：A01 维护 sweep（boot pass + 6h 间隔 + `sweepNow()`）与 A05 能力 chip 恢复点展示均已静态落地；待 v4 隔离运行真实触发                                                                                                     | 见 §2.3  |
| R11     | blocked | 软件半片已交付并执行（E-MDRV exit 0）；仅缺 M2 真机被杀/重启证据；PC 转发不得冒充                                                                                                                                                         | 见 §3    |
| R12     | blocked | 软件半片已交付；8 例已执行（E-DHOST exit 0），ingress 第 9 例为本轮新增、静态未运行；仅缺真实 IoT 采样/指令时序                                                                                                                           | 见 §3    |
| U01     | manual  | **可执行**：A01 `GET /api/v1/connections` + A05 `connectionsStatus.ts` / `ProfileConnectionsSection`（/profile/connections）已接线                                                                                                        | 见 §2.4  |
| U02     | manual  | **可执行（2026-10-18 复核更正）**：同步半边已接 `SystemOverview`；执行半边读面在盘（personal-local `registerRunRoutes`：`GET /api/v1/runs`、`/runs/:runId`、`/runs/:runId/events`），会话提交走 token 轮询 + SSE，HTTP 202/200 不等于终态 | 见 §2.5  |
| U03     | manual  | **可执行**：`sourceView` 已由连接来源页的失败横幅消费（按来源限定）                                                                                                                                                                       | 见 §2.6  |
| U04     | manual  | **部分可执行**：`localRuntimeStatus.ts` 已把 `/api/v1/system/local-runtime` 的能力/原因接到 `SystemOverview` chip；插件未就绪/无授权/解析原因码仍缺生产端与映射                                                                           | 见 §2.7  |
| I09     | manual  | **可手工执行**：飞书主体绑定权威；唯一已验证邮箱仅可解析首次绑定；冲突/缺失需决策                                                                                                                                                         | 见 §2.8  |
| H23     | manual  | **可手工执行**：身份/存储是 composition 密封行，租户安装生命周期不可卸载                                                                                                                                                                  | 见 §2.9  |
| R13     | manual  | 队列满半面已自动化；磁盘满需可控空间；中继超额=A2A 入站预算（覆盖缺口）                                                                                                                                                                   | 见 §2.10 |
| R14     | manual  | 发布排队有实现；云 Run→原 Session 离线可查的端到端人可观察面待验                                                                                                                                                                          | 见 §2.11 |
| E-MDRV  | test    | 九份手机环用例（含 `mobile-execution`），可执行（见 §4）                                                                                                                                                                                  | 见 §4    |
| E-DHOST | test    | `tests/device-host.test.ts` + `tests/device-gateway.test.ts`，可执行                                                                                                                                                                      | 见 §4    |
| E-CVIEW | test    | 客户端宿主视图（`shared/host/` 全目录 + 两个 `/profile/*` 页面），可执行                                                                                                                                                                  | 见 §4    |
| E-PKG   | test    | `tests/personal-local-package.test.ts`，可执行（构建 dist 后）                                                                                                                                                                            | 见 §4    |

## 2. 手工项步骤

### 2.1 H02 精简 Profile 发行包依赖闭包

**前置**：A01 的 release staging 产出 `staging/node/`（官方 Node 24）与
`staging/backend/`（生产依赖安装 + `dist/` + `migrations/`），`dist/client/` 已构建。
所有操作在隔离临时目录中的**副本**上进行，不写回工作树。

1. 打包校验器（只读、不启服务）：

   ```sh
   node apps/desktop/scripts/verify-package.mjs \
     --resources <staged-resources> --app <安装后的 bundle 路径>
   ```

   无签名证书/无已安装构建时**不要**加 `--strict`（`blocked` 会按设计返回非 0）；
   只有在证书与安装产物齐备的正式发行验收中才用 `--strict`，此时任何 `blocked`
   都必须判失败。预期：`bundled-node` v24.x、`node-sqlite` 还原演练通过、`backend-entry` 为
   `local-entry.js`、`migrations` 有编号 SQL、`backend-dependencies` 有 fastify、
   `client` 引用 `/assets/`、`config-template` 无明文 `masterKey`/无 dev fallback。
   签名/更新通道缺失记 `blocked`，不得改写成 `pass`。

2. 依赖闭包（精简 profile 的核心）：用**随包 Node** 在 `staging/backend` 内解析入口：

   ```sh
   (cd <staged-resources>/backend && \
     <staged-resources>/node/bin/node --input-type=module -e "\
       const { pathToFileURL } = await import('node:url'); \
       await import(pathToFileURL(process.cwd() + '/apps/api/dist/local-entry.js').href); \
       console.log('closure-ok')")
   ```

   预期：打印 `closure-ok`，无 `ERR_MODULE_NOT_FOUND`。任何缺失都是 fail（说明
   staging 漏装生产依赖），不得用工作树 `node_modules` 顶替。

3. 生产依赖清单核对：`npm ls --omit=dev --all --json`（在 staging 副本中）不得有
   `missing`/`invalid`/`extraneous`；抽样确认 `electron`、`vitest`、`playwright`
   等开发/宿主包**不在** `backend/node_modules`。

> **预检（不替代上述第 2–3 步）**：`npm test -- tests/personal-local-package.test.ts`
> 只验证已构建 `apps/api/dist/local-entry.js` 的**直接**依赖在工作区安装布局可解析且均为
> production dependency，并用合成 staging 树核对 `verify-package.mjs` 的判定（`blocked` 永不
> 变 `pass`）。随包 Node 在 `staging/backend` 内的解析与 staging 副本的 `npm ls` 仍是 H02
> 的通过条件，预检通过**不**代表 H02 通过。

4. 真实启动冒烟（隔离）：用打包内的 `node` + `backend` + 临时 `dataRoot` 启动
   `local-entry.js --config <tmp>/config.yaml`，直至 `GET /health/ready` 返回
   `200` 且 `ready===true`；`GET /api/v1/system/local-runtime` 返回 200 JSON。
   然后 SIGTERM，确认有界退出、无残留进程。

**证据**：verify-package JSON 报告、closure 输出、`npm ls` 摘要、ready 响应、
进程退出码。**失败条件**：任一依赖缺失、入口不是 `local-entry.js`、随包 Node 非 24。

### 2.2 S13 主密钥/全部设备丢失按预设恢复不伪造

**前置**：真实 OS 钥匙串（macOS Keychain / Windows DPAPI / Linux libsecret），
隔离 `dataRoot`，不触碰真实用户金库条目。A02 的恢复预设件是否已交付需在验收时
核对（当前未见预设实现；缺失时本项只能记部分证据）。

1. 首次启动：`<dataRoot>/vault/master.key` 生成、0600；`vault.status` 为
   `available`；主密钥不出现于 argv、YAML、日志、渲染进程内存。证据：状态 JSON。
2. 正常退出后删除该 key 文件（模拟主密钥丢失），再次启动：
   预期 `host_key_not_found`，凭据相关能力锁定（`secrets: unavailable`），
   **不得**生成新 key、不得使用 dev fallback、不得把旧数据"解密"成功。
   `apps/desktop/src/vault.ts` 的错误码与 `host-key-provider.ts` 的 fail-closed
   语义必须一致。
3. 全部设备丢失：撤销所有已配对设备后再启动：本地会话仍可用（单机数据不依赖
   设备凭据），但云侧/委托路径必须以明确授权错误拒绝，不得转发全局 cookie。
4. 预设恢复（若 A02 已交付）：只走用户显式确认的预设流程，恢复产物落在**新的**
   隔离 `dataRoot`；验收记录恢复点、预设 id 与操作者确认；禁止覆盖在用个人库。
   若验收时仍未交付预设件：本项记 `not_implemented`，不判定通过。

**证据**：两次启动的状态 JSON、错误码、vault 目录列表（不打印 key 内容）、
恢复流程截图/日志（脱敏）。**禁止**在证据中记录明文密钥或密钥指纹以外的秘密。

### 2.3 S23 同盘快照/超一天未备份显示实际恢复点

**现状（静态核对，2026-10-18 16:01）**：生产者与展示面均已落地，但**均未运行**；
本项在 v4 隔离统一验收中由执行人真实触发、核对并签署。

- 生产者（A01 组合层，`apps/api/src/local-maintenance.ts`，由
  `apps/api/src/local-entry.ts` 装配）：`verifiedBackup()`（SQLite online backup +
  读回 integrity_check）写入 `<dataRoot>/backups/keeco-snapshot-<epoch>.sqlite3`，
  紧邻写 `<snapshot>.manifest.json`。只有**快照文件与其 manifest 成对**才计为
  恢复点，manifest 只在 `integrity: 'ok'` 之后写入；中断只会留下未计数文件。
  启动先扫描既有成对文件并立即跑一次 boot pass，之后每 5 分钟检查、按 6h 间隔
  产生新快照；保留最新 8 份 / 14 天；失败保留旧恢复点，`lastError` 给稳定错误码。
- 展示面（A05，`src/client/shared/host/localRuntimeStatus.ts` → `SystemOverview`
  能力 chip）：把 `maintenance` facts 原样渲染进 chip 的 detail（tooltip，亦是
  `title`）与限制项——`最近恢复点 <本地时间>` / `无可用恢复点`、`恢复点 N 个`、
  `同盘`、`保留 8 份 / 14 天`、`下次扫描 <时间|未安排>`、`最近错误：<码>`。
  `available` 只表示驱动在运行且上次通过，**不**表示有恢复点；无恢复点时明确
  显示"无可用恢复点"，不出现 0/1970/"刚刚备份"。超过 `staleAfterMs`（默认 24h）
  时 chip 变 warning，detail 标注"超过 1 天未备份"。`diskScope` 恒为同盘，
  客户端不得改写为异地/云。

验收步骤（真实执行，缺一不可）：

1. 启动 personal-local 入口，确认能力投影 `maintenance.state: 'available'`
   （若上次失败则为 `unavailable + backup-sweep-failed`；先查明原因再验收，
   不得把失败态记成通过）。
2. 触发一次 sweep：在宿主进程内调用维护对象的 `sweepNow()`（进程内触发，
   **不是** CLI flag），或重启触发 boot pass、或等待 6h 定时。以
   `<dataRoot>/backups/` 下真实 `keeco-snapshot-*.sqlite3` 的**文件 mtime**为准，
   并核对同名 `.manifest.json` 含 `integrity: 'ok'`；**不得**用目录存在、文件
   数量或"驱动 available"冒充恢复点。
3. 打开 `SystemOverview`，读出能力 chip 的 detail（tooltip / `title` 与
   `aria-label` 文案），确认：
   - "最近恢复点"等于步骤 2 记录的真实文件 mtime（本地时间，分钟级）；
   - 明确标注"同盘"，无任何异地/云备份暗示；
   - 恢复点数等于磁盘上成对文件数。
4. 无恢复点分支：**不能只靠重启**——boot pass 会立即补出一份新快照。做法：在
   隔离副本中移走全部成对文件，并令本次 sweep 无法写入（例如临时去掉
   `<dataRoot>/backups/` 的写权限），再触发/重启。此时 facts 应为
   `lastRecoveryPointAt: null`、能力 `unavailable + backup-sweep-failed`；界面
   显示"无可用恢复点"并原样给出 `lastError`，不出现 epoch/当前时间。恢复写权限
   后再触发一次，新恢复点应出现（证明这是真实测量而非缓存）。
5. 过期分支：**只回拨 mtime 不够**——`mtime + intervalMs` 一旦早于当前，`due()`
   会立即补出新快照、过期态随即消失。做法：在隔离副本中把最新快照 mtime 回拨
   超过 `staleAfterMs`（默认 24h），并令本次 sweep 无法写入（同上）。触发后
   chip 为 warning，detail 显示**被回拨的实际恢复点**并标注"超过 1 天未备份"，
   同时原样显示 `lastError`。
6. 失败分支与恢复：保留一个**新鲜**恢复点，令一次 sweep 写入失败 → 能力
   `unavailable + backup-sweep-failed`，限制项原样显示 `lastError`，旧恢复点仍在
   且**不**误报过期（`lastRecoveryPointAt` 仍为原 mtime）；恢复写权限再触发 →
   能力回 `available`、`lastError: null`、恢复点更新。
7. 恢复演练：恢复到**新的**隔离 `dataRoot`，显式启用后才生效；在用库不被覆盖。

**证据**：`<dataRoot>/backups/` 文件清单（名称/大小/mtime）、manifest 内容、
`GET /api/v1/system/local-runtime` 的 `maintenance` 段、能力 chip detail 截图
或 a11y 文本、回拨/失败分支前后对照。**不得**把"目录存在"或"驱动 available"
当作恢复点证据。

### 2.4 U01 同页本机/服务/企业受限资源逐项显示来源

**现状（静态核对，2026-10-18）**：A01 已注册 `GET /api/v1/connections`（`listDevices`
端口直调，路由只补 `direction:'inbound'` + `scopes:[]`）；A05 已接线
`src/client/shared/host/connectionsStatus.ts`（严格解析 `connectionSummarySchema[]`，
无生产者猜测）与产品页 `/profile/connections`（`ProfileConnectionsSection`），并在
`SystemOverview` 头部加连接来源 chip。本机行由页面固定渲染，不来自任何路由。

验收步骤（已在页面上落地，验的是真实渲染）：

1. 同一页面同时呈现三类资源：本机（local）、服务（paired cloud）、企业受限
   （restricted）。每一行/卡片必须带**来源标签**（设备/服务/租户），不得把
   服务端资源画成本机资源。
2. 来源标签只能来自 `ConnectionSummary`（`peer.kind/label`）或本机固定标签；
   未知来源显示"未知来源"，不得默认为本机。
3. 计数一致：界面的"健康来源数"＝列表中 `status='active'` 的连接数。
4. 断开一个来源后，其余来源与本机数据的呈现不变（配合 U03 验证）。

**证据**：页面截图（脱敏）、`GET /api/v1/connections` 原始响应（脱敏）、
行数/健康数与响应一一对应。**通过条件**：逐项来源可见且无错标。

### 2.5 U02 保存/同步/执行分别显示不以 HTTP 成功代任务成功

**当前可验部分（2026-10-18 复核更正）**：三个半边都可执行，且读的都是服务端权威状态。

- **同步**：`SystemOverview` 的同步 chip 已接 `POST /api/v1/sync/status-view`：
  `queues.pendingIntents > 0` 时显示 "同步 N 项待提交"；契约漂移/401/404 时不渲染任何数字。
- **保存**：保存 API 的 200/201 是"已受理"；持久化与待同步事实只从同步状态视图读，
  不从保存响应推断。
- **执行**（更正旧文"缺 A04 读侧"）：personal-local 入口已注册
  `registerRunRoutes`（`apps/api/src/local-entry.ts:1942`；路由在 `apps/api/src/runs.ts`）：
  `GET /api/v1/runs`（列表）、`GET /api/v1/runs/:runId`（`run.status`/`failure`/
  `barrier`/`usage`）、`GET /api/v1/runs/:runId/events`（游标分页，
  `snapshotRequired` 时按协议从头重读；不可见/不存在一律 404）。会话提交使用服务端签发的
  `submissionToken`；结果不明时客户端以 `GET /api/v1/session-submissions/:token` 的
  `accepted` 判定是否已被受理，受理后进入会话 SSE 流。`accepted` 只表示 Run 已持久受理，
  **不是**完成。此前"未交付"的表述已作废。

验收步骤：

1. 保存一个资源：保存 API 返回 200 只证明"已受理"，界面必须另外显示持久化/
   待同步事实；若保存后立刻断网，chip 必须变为待提交而不是"已完成"。
2. 离线再改一次：chip 计数增长，措辞为"按原顺序提交，遇到失败即停"；恢复连接
   后 chip 回到"同步已跟上"才表示队列清空。
3. 执行一个 Run：提交后界面必须显示"已受理/进行中"，随后按 SSE/轮询推进到真实
   终态；对照 `GET /api/v1/runs/:runId` 的 `status`/`failure` 逐字段一致。
   HTTP 202/200 不得被渲染成"任务完成"；失败/取消必须显示对应终态而不是停在
   "已发送"。若某终态在界面上不可达，记 `not_implemented`，不得用响应码冒充。
4. 提交后立即断网再恢复：界面不得因 HTTP 成功而直接显示完成；恢复后应以服务端
   Run 状态收敛（404=不可见，不是"未开始"）。

**证据**：三步的界面截图 + 对应 `/api/v1/sync/status-view` 与
`/api/v1/runs/:runId` 响应 + Run 事件页 JSON。**通过条件**：三种状态分列，
界面终态与 Run 权威状态逐字段一致，且无"HTTP 成功＝任务成功"。

### 2.6 U03 来源认证失效只处理对应连接不转发全局 cookie

**现状（静态核对，2026-10-18）**：`connectionsStatus.ts` 把 `revoked`/`expired`/
`degraded` 映射为来源级 `SourceFailureView`，由 `sourceView.sourceFailureSummary`
生成限定横幅，渲染在 `/profile/connections`；其他来源计数进入横幅措辞。
`/api/v1/connections` 只返回展示事实（无凭据、无地址），页面不发起任何凭据转发。

验收步骤：

1. 让一个配对连接的凭据过期/撤销：只出现该来源的横幅
   （`sourceView.sourceFailureSummary` 的单条措辞），其他来源继续工作。
2. 全局登录态不得被清空：其他标签页/本机数据的请求仍成功；不得把该连接的
   凭据或 Cookie 转发给其他来源（检查网络面板：无跨来源 Cookie/ Authorization）。
3. 网络中断只产生宿主侧 `network` 横幅（tone=`pending`），不得显示"已登出"。
4. 恢复该连接后横幅消失；其他来源从未受影响。

**证据**：截图、网络面板导出（脱敏）、连接列表响应、恢复前后行为对比。

### 2.7 U04 插件未就绪/无授权/宿主不支持准确原因展示

**当前进度（2026-10-18）**：本机能力投影已接产品界面——
`src/client/shared/host/localRuntimeStatus.ts` 严格解析
`/api/v1/system/local-runtime`，把 `unavailable`/`locked`/`unsupported` 逐域显示
在 `SystemOverview` chip（"本地能力受限 N 项"，tooltip 列原因；已知码给中文说明，
未知码原样显示"原因代码：X"）。这覆盖了"宿主不支持/能力未就绪"的一半：
例如 `models: a2-slice-routes`、`secrets: host-control-not-configured`、
`maintenance: backup-sweep-pending` 都会如实出现在界面。

**仍缺**：插件解析原因码（`plugin_resolution_*`、
`plugin_materialization_unavailable` 等）没有面向用户的原因映射，且本地入口未挂
插件执行面；"插件未就绪/无授权"两个子场景当前不可验收。

落地后的验收步骤：

0. 能力投影（现在即可验）：打开桌面头部，确认 chip 文案与
   `/api/v1/system/local-runtime` 返回逐域一致；`available` 域不出现，非可用域
   一条不少；未知 reason 原样显示，不被猜成已知原因。
1. 插件未就绪：界面显示具体原因（未安装/解析未完成/材料化不可用），不是"未知错误"。
2. 无授权：界面显示"未授权"及所需授权项；不得退化成"插件不存在"。
3. 宿主不支持：界面显示宿主能力原因（例如执行端口不可用
   `capability_unavailable:execution`），并给出可用替代或明确不可用，不伪造成功。
4. 所有原因文本与服务端返回的 reason code 一一对应；未知 code 显示"未知原因
   （code）"，不得猜测成已知原因。

**证据**：每类各一张截图 + 对应服务端 reason code JSON。**通过条件**：三类原因
均可区分且与服务端一致。

### 2.8 I09 飞书邮箱唯一匹配遵守既有例外（owner A01；记录载于本文件）

**承载面（静态核对，2026-10-18）**：

- `packages/identity/src/account-identity.ts` `authenticateFeishu`：按
  `provider='feishu' AND client_id AND open_id` 查到的**既有主体绑定永远权威**；
  只有服务端验证过的回调（`kind:'login', autoLinkEmail:true`）才允许首次邮箱解析。
- `verifiedFeishuEmails`：`email` 与 `enterprise_email` 归一、去重；只接受 ≤254、
  形如邮箱且**不以 `.invalid` 结尾**的地址（既有例外）。
- `emailOwners`：只认账号凭据与原始 owner 用户邮箱，**目录成员（directory membership）
  不算 owner**。
- `resolveVerifiedFeishuEmail`：唯一 owner ⇒ 仅在目标账号**没有任何飞书外部身份**、
  且主体/组织不冲突时完成首次绑定并写 `account.feishu.bind`；多个 owner、目标已有
  飞书身份、或 open_id/组织冲突 ⇒ **不自动归并**，返回 `bindingRequired` + 一次性
  `flowToken`（10 分钟、单次）；无 owner ⇒ 注册新账号（邮箱已存在则
  `email_already_registered`）。
- 历史 open_id-only（无 client 作用域）行：`external_identity_unbound` /
  `external_identity_already_bound`，绝不当作跨应用登录；组织不一致
  ⇒ `external_identity_org_mismatch`。
- 自动化佐证（非替代手工记录）：`tests/feishu-oauth-isolated.pg.test.ts`
  （并发首回调、同邮箱第二身份不合并）。

验收步骤（隔离服务 + 隔离 PG schema；不触碰真实飞书生产租户）：

1. 用已绑定的 open_id 登录：必须回到**原绑定账号**，即使该飞书账号后来改了邮箱。
2. 从未绑定的 open_id、其已验证邮箱唯一命中一个**尚无飞书身份**的本地账号：
   首次登录完成绑定，写 `account.feishu.bind` 审计行，账号 id 与邮箱 owner 一致。
3. 同一已验证邮箱命中**两个**本地账号：必须 `bindingRequired`（流程 token），
   不得任选其一、不得建重复账号。
4. 邮箱为 `.invalid`、或飞书未返回有效邮箱：`verified_email_required` /
   `external_identity_unbound`，不自动关联。
5. 目录成员的邮箱与账号邮箱相同但不是 owner：不得被当作 owner 归并。
6. 目标账号已有一个飞书身份（不同 open_id 或组织）：不得用邮箱改绑，
   必须显式账号证明（`bindingRequired` / `external_identity_already_bound`）。
7. 企业组织不一致：`external_identity_org_mismatch`，不跨组织归并。

**证据**：每次登录的响应（含 `bindingRequired`/错误码）、审计行、前后账号 id；
**失败条件**：任何跨账号自动归并、任选其一，或以目录成员邮箱作为 owner。

### 2.9 H23 停用身份/存储基础插件受保护（owner A01；记录载于本文件）

**承载面（静态核对，2026-10-18）**：

- 身份与存储是 **composition 密封行**（`packages/plugins/src/composition/profiles/index.ts`
  的 `keeco-account-identity`、`keeco-team-spaces`；SQLite 宿主为
  `packages/plugins/src/composition/sqlite-owner.ts` 的 `storage-sqlite`），由
  Profile/Loader 在进程启动时装配，不是租户市场安装。
- 租户安装生命周期（`apps/api/src/plugin-runtime-lifecycle.ts`）只解析本租户的
  installation：composition 行 `findInstallation` 为 null ⇒ **404 `plugin_not_found`**；
  且要求 admin、`idempotency-key` 与合法的 `expectedControlVersion`。
- 内置目录把进程自有能力标为 `catalogOnly: true`、`actions: []`；租户不能借此卸载
  （`apps/api/src/bundled-plugin-catalog.ts` 头注即此语义）。
- `/api/v1/plugin-market/configurations/disable` 只改租户配置/生命周期，不改
  composition 条目。

验收步骤：

1. 以 admin 调 `POST /api/v1/plugin-installations/<身份或存储行 id>/runtime/disable`：
   必须 404 `plugin_not_found`（或等价的受保护拒绝），不得返回 202/200 的“已停用”。
2. 以非 admin 调同一路径：403 `plugin_unauthorized`（授权检查先于存在性）。
3. 在插件市场/配置面寻找身份或存储的停用动作：不得存在可停用动作（`actions` 为空）。
4. 上述尝试后复核：登录/会话仍工作；一次 Run 与一次数据读写仍成功——身份与存储
   未被卸载。
5. 重启隔离进程：identity/storage 行仍由 Profile 装配，`npm run cli -- doctor` 或
   `GET /api/v1/system` 暴露的服务/插件清单不因尝试而减少。

**证据**：两次请求的原始状态码与 body、市场/目录响应、尝试前后的插件/系统状态、
登录与一次读写操作。**失败条件**：任一操作能让 identity/storage 停止服务。

### 2.10 R13 磁盘满/队列满/中继超额有界拒绝用户修改保留（owner A04；记录载于本文件）

依据：A01 附则 #7-C 增补（15:44）与 A04 提案（`a04-manual-R13-R14-proposal.md`）。
自动化佐证（`manual` 项下 runner 不执行，需人工或 W4 点名复跑）：
`tests/personal-local-delegation-inbox-capacity.test.ts` 8 例——构造期拒绝非正/小数 cap、
第三个新键 `paused` 且**零 durable 痕迹**、既有键在满容量下照常应答（重放/冲突）、
`window_closed` 优先于水位探测、续租不受容量门禁、缺省 cap=无界、发起端把 paused
映射为“稍后重试”、**磁盘满向上传播、绝不误报 created/paused**。

**A. 队列满（可完全离线人工复核）**

1. 宿主以 `maxLiveOrders: 2` 组合（或等价配置）；可不 bootstrap 云租户。
2. 连续投递 3 个**全新** order key：第 1、2 个 `accepted`，第 3 个必须得到 `paused`
   类答复，发起端显示“稍后重试”，不得显示为 accepted/rejected 判决。
3. 检查账本：第 3 个 key 无任何 durable 行（inbox/outbox 均无）。
4. 满容量下重放已在册 key 与 `window_closed` 场景：照常应答，不被容量门禁误伤。
5. drain 一个在册 order 后重投第 3 个 key：必须成功落地。
6. **用户修改保留**：暂停发生时，Session 界面中用户已编辑的输入/附件不得被清空或回滚。

**B. 磁盘满（需可控空间）**

1. 将 `personal.dataRoot` 所在卷压到无剩余空间（或挂载小容量卷）。
2. 投递一个 order：必须得到**显式失败**（向上传播的写入错误），不得 fake accept、
   不得报 paused。
3. 检查账本：无半写行（既无 inbox 行，也无 outbox 行）。
4. 用户输入/附件仍在；释放空间后重投，恰好落地一次。

**C. 中继超额（覆盖缺口，非实现缺口）**

承载面：`apps/api/src/app.ts:7709-7718` A2A 入站预算（每 peer 120 次/60s、
`maxDepth: 4`、每 run 64 calls / 2 attempts / 30 min）；校验
`packages/protocol-a2a/src/plugin.ts:115-146`（`validateBudgets`；`maxDepth: 0` = 拒绝一切被中继消息）；
自动化佐证 `tests/a2a-lifecycle.test.ts:427-432,638-647`（depth-2 中继以 -32055
在 intent 落账前拒绝，无 ledger、无 run）。**行号随 A01 `app.ts` 增长会漂移（2026-10-18 A04 复核更正，
原 7396-7414/110-131 作废）；v4 时可再以 `maxSubmissionsPerWindow` 实搜重取，不断言旧行号。**

1. 宿主以 `maxDepth: 1` 启动（或对某 peer 配 `maxDepth: 0`）。
2. 由被中继的 depth-2 消息触发一次委托：必须 -32055 类拒绝，且发生在 intent 落账前。
3. 核对账本：无 inbox/outbox 行、无 run 行，不得出现“已接受后失败”的残留。
4. 以 `maxDepth: 0` 对同一 peer 重试：一切被中继消息拒绝，本地消息不受影响。
5. 速率面：单 peer 60s 内超过 120 次提交，超出部分有界拒绝；已接受 intent 的重放不计数。
6. **用户修改保留**：拒绝后界面中用户的输入/附件仍在，未被清空。

**证据**：每步的界面截图/原始响应、账本查询结果、磁盘满时原始错误文本。
**失败条件**：误报 accepted/paused、半写行、拒绝发生在落账之后、或用户输入被清空。

### 2.11 R14 云 Run 完成原 Session 权威离线结果可查发布排队（owner A04；记录载于本文件）

依据同上。自动化佐证：`tests/delegation-inbox-outbox-pg.test.ts`（PG 孪生：admission
幂等/冲突、tombstone 与 retention、崩溃窗恢复扫描、outbox 单调 seq 与 payload 逐字封印、
单 delegation 读取 join 键、续租不复活、保守与实付 usage 并存、每租户未决 order 上限）。

发布排队承载面（A01 附则 #7-C 增补：**有实现，非软件缺口**）：
`apps/mobile/src/pending-queue.ts`（排序/身份/上限/拒绝类）+ `apps/mobile/src/pending-transport.ts`
（**仅 2xx 移除**、幂等键随字节、401 瞬态 / 403、409 终态（409 记 `mobile_send_conflict`）/
3xx `mobile_send_redirect_refused`），组合于 `apps/mobile/host/local-host.ts:106-116`；自动化佐证
`tests/mobile-pending-queue.test.ts`、`tests/mobile-pending-transport.test.ts`。

人工步骤：

1. 在宿主上完成一次云 Run（真实委托，非 echo 替身），确认原 Session 收到完成回执。
2. 断网（物理断网或代理黑洞，非仅停进程），刷新原 Session：结果必须**可查**且标明
   离线/本地权威副本；不得显示空白、不得重新发起委托。
3. 断网期间的发布/回传进入 `pending-queue`：可见 queued 状态与稳定幂等键，不得静默丢弃。
4. 恢复网络：队列项**恰好发布一次**（幂等键随字节，服务端按 key 去重）；401 视为瞬态
   自动重试，403 视为终态停止重试并保留可查，**409 视为终态（`mobile_send_conflict`）：队列项
   保留可查、停止重试，不得按瞬态自动重试**，3xx 记 `mobile_send_redirect_refused` 不跟随。
5. 非 2xx 一律不移除队列项（仅 2xx 移除），失败原因可查。
6. 重启宿主后重复第 2 步：离线结果仍可查（账本权威，进程内存非权威）。

**证据**：委托/回执与 Session 读取响应、断网/恢复前后的队列快照与网络面板、重启前后对比。
**失败条件**：离线结果丢失或被内存态伪造、重复发布、非 2xx 被移除、3xx 被跟随、
409 被按瞬态自动重试。

## 3. 阻塞项（blocked）— 需要的外部条件

| ID  | 验收所需环境                                             | 可先用的协议/源码半面                                                                                                                                                                                                                                                                    | 记法                             |
| --- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| H06 | 真实局域网、跨 NAT、中继、IPv4/IPv6、企业代理/防火墙分组 | 连接传输（§9.3）与 `connectionView` 状态机                                                                                                                                                                                                                                               | 无环境记 `blocked`，不出具"通过" |
| H08 | 真机休眠/换网/推送丢失/进程被杀                          | 恢复与幂等由 A04 ledger + `SyncReplica` 承载                                                                                                                                                                                                                                             | 真机证据缺失记 `blocked`         |
| H12 | 移动真机后台/权限撤销                                    | `apps/mobile` M0 入口与 M1/M2 能力契约、`tests/mobile-entry.test.ts`                                                                                                                                                                                                                     | 真机证据缺失记 `blocked`         |
| R11 | M2 真机独立执行 + 同一账本恢复                           | **软件半片已交付并在 #7-D 判决轮执行**：`apps/mobile/host/execution.ts`（`apps/mobile/host/app.ts:298` 装配，同一移动 SQLite 账本）+ `tests/mobile-execution.test.ts`（E-MDRV exit 0）；**禁止 PC 转发冒充**                                                                             | 无真机记 `blocked`               |
| R12 | IoT 真机重复/乱序采样延迟与时序                          | **软件半片已交付**：`apps/device-host/src/event-sequencer.ts`（去重/乱序/有界延迟/有界内存）8 例在 #7-D 判决轮执行（E-DHOST exit 0）；本轮新增 `attachDeviceEventIngress` 生产装配（`apps/device-host/src/event-ingress.ts`）+ 第 9 例，**静态交接、未运行**，待清单 v4 后由全新副本复跑 | 无硬件记 `blocked`               |

R11/R12 的**软件半片不再是欠项**：软件面已实现并装进真实宿主路径。R11 的全部断言
（含 `tests/mobile-execution.test.ts`）已在附则 #7-C/#7-D 的隔离判决轮由矩阵命令实际执行通过；
R12 的 8 例同样执行通过，本轮新增的 ingress 装配与第 9 例尚未执行——在清单 v4 后的
全新副本里复跑之前，不得写作「已运行」。剩余 blocked 仅指
「M2 真机被杀/重启的最终实证」与「真实 IoT 硬件采样/指令时序」，属外部设备阻塞；
不得以 PC 转发或伪造采样冒充，也不得反过来用真机阻塞遮盖已完成的软件面。

每条阻塞项在验收报告中必须写明：缺什么、由谁提供、届时执行哪些步骤；
不得用源码存在或单元测试代替真机/网络证据。

## 4. 测试项（test）— 精确命令

按矩阵 command 逐项执行（与 `acceptance-matrix.json` 保持同一口径）：

```sh
# H13（矩阵已含 mobile-pwa-shell）
node node_modules/vitest/vitest.mjs run tests/mobile-entry.test.ts tests/mobile-pwa-shell.test.ts

# H28（default 半片；A05 另跑 mobile-local-host 作宿主通道半片，见下）
node node_modules/vitest/vitest.mjs run tests/personal-local-host.test.ts \
  tests/mobile-local-identity.test.ts tests/mobile-drafts.test.ts

# E-MDRV 手机环九套件（含 M2 独立执行适配 tests/mobile-execution.test.ts）
node node_modules/vitest/vitest.mjs run \
  tests/mobile-sqlite-driver.test.ts tests/mobile-pending-queue.test.ts \
  tests/mobile-run-ledger.test.ts tests/mobile-drafts.test.ts \
  tests/mobile-authorization-cache.test.ts tests/mobile-secure-storage.test.ts \
  tests/mobile-local-identity.test.ts tests/mobile-local-host.test.ts \
  tests/mobile-execution.test.ts

# E-DHOST
node node_modules/vitest/vitest.mjs run tests/device-host.test.ts tests/device-gateway.test.ts

# E-CVIEW（客户端 workspace）
npm run test -w @keeco/client -- shared/host/ \
  app/pages/ProfileExitPlanSection.test.tsx app/pages/ProfileConnectionsSection.test.tsx

# E-PKG（会先构建）
npm test -- tests/personal-local-package.test.ts
```

H28 的矩阵 command 现已包含手机侧断言源（`tests/mobile-local-identity.test.ts` +
`tests/mobile-drafts.test.ts` + `tests/personal-local-host.test.ts`，A01 已改），即“建 default
存草稿”的 default 半片由矩阵直接执行。A05 在验收时**额外**执行 `tests/mobile-local-host.test.ts`
作为宿主通道半片（单 owner driver、重启回环、无 sender 拒绝、fail-closed 打开）的直接证据，
并单列报告；它不替代矩阵 command，也不把同一断言重复计为两项通过（该文件同时是 E-MDRV
九套件之一——同一文件在两处出现时必须分别执行并各自记录，不合并计分）。

后端用例从 `dist` 导入，运行前由 A01 书面授权的构建步骤产生 `dist`；
不执行 `npm test`、不跑全量。

## 5. 与其他脚本/矩阵的关系

- **客户端单元用例不在矩阵执行器内**：`edge-cloud-matrix.mjs` 只跑根 Vitest 用例；
  `src/client/**` 的 `.test.tsx/.test.ts`（host 视图、S14 退出计划页、`/profile/*` 页面）
  需要 jsdom 与客户端自己的配置，必须单独执行。验收阶段固定执行本批 A05 客户端用例
  （失败即失败，不得跳过）：

  ```sh
  npm run test -w @keeco/client -- \
    shared/host/ \
    app/pages/ProfileExitPlanSection.test.tsx \
    app/pages/ProfileConnectionsSection.test.tsx
  ```

  以目录形式执行 `shared/host/`：该目录当前有 13 份用例（含 `connectionsActions`、
  `identityClaimStatus`），逐文件列举曾漏掉后来新增的文件，目录口径不会漂移。
  `ProfileConnectionsSection.test.tsx` 钉认领读行的诚实性（typed 503=不可用，绝不“未关联”）。

  报告中将客户端用例单列为一行，与根 Vitest 结果并列，二者不可互相顶替。

- `scripts/acceptance/personal-local-persistence.mjs`：A05 的隔离持久化/执行
  自动化入口，报告中对未挂载 surface 记 `skip`；S13 的 fail-closed 半边与
  H28 的宿主事实可与之互相佐证，但 `skip` 不等于通过。
- `scripts/acceptance/edge-cloud-matrix.mjs`：只负责按 A01 映射执行 `test` 项；
  `manual`/`blocked` 不会被执行器自动判过。
- A01 的 `acceptance-matrix.json` 仍是唯一矩阵；本文件是 A05 的操作细则，
  两者冲突时以矩阵的 kind/owner 为准，并回写 A05 邮箱请 A01 裁定。
