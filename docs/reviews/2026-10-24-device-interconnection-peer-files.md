# 无云局域网文件只读、材料传输与续传实施记录

日期：2026-10-24。

基线：[已确认协议设计](../plans/2026-10-24-device-interconnection-protocol-design.md)、[实施计划 P2](../plans/2026-10-24-device-interconnection-delivery-plan.md#4-p2文件读取与可靠材料传输)。延续 P1 独立账号、设备配对、单向有限授权和固定证书 TLS；没有调用账号绑定、认领或合并流程。

用户在本批明确纠偏：设备间传输由智能体操作，插件供智能体调用，可传输内容受权限控制。此前实现的人工文件浏览、保存、传输记录及恢复按钮偏离要求，已删除，不能作为本批完成依据。

当前实现将无云材料传输接入原生工具目录、执行绑定、能力授权和会话材料读取。人的页面只管理设备信任与内容授权。两端账号独立；不引入账号合并、另一套智能体运行时或任务系统。物理双机 LAN、Windows、Android/iOS 宿主及安装包未验收，P3 远程任务委托、P4 多云仍按原阶段推进。

## 1. 所有者与 Cordis 装配

| 责任                 | 本批落点                                                                   | 复用边界                                                                                                              |
| -------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 设备、配对与短期凭据 | 原 `peerConnections` / `SqlitePeerTrustStore`                              | 原账号会话、密钥环、证书固定、审计及信任时钟；没有云登录前提                                                          |
| 目录批准             | 原 `SqlitePeerAuthorizationStore`                                          | 新动作 `project.files.read`；具体 projectId 与目录前缀；不允许文件写入、执行、通配或反向隐式授权                      |
| 文件读取             | 原 `LocalProjectFolders` / `LocalCodeFiles` / `SqliteProjects`             | 宿主选择并绑定的本地项目，现有账号、目录、生命周期和路径验证；新 `readBytes` 复用版本所有者，不读取父目录 AGENTS 内容 |
| 文件传输适配         | 原 project-files 中 `keeco-peer-files` Cordis 插件                         | 注入 `peerConnections`；装配现有项目、文件、材料策略端口。只协调已有领域，不拥有账号、项目或正式文件副本              |
| 分块与恢复           | `@keeco/artifacts` 的 `ResumableMaterialTransfer`                          | 原 SQLite 所有者中的材料暂存事实；完成后仍由 `MaterialTransfer` → `ArtifactService` 发布并保留引用                    |
| 发布失败恢复         | 原 `ArtifactService.resumeMaterial/retireMaterial`                         | 受信材料所有者串行调用；原 artifact ID / 幂等 key 不变，普通上传不获得接管在途写入能力                                |
| 智能体消费材料       | 原 `DocumentHostAttachments`、`session.attachment.read` 和 Office 解析端口 | 返回原 attachmentId 与 contentDigest，保留各格式与大小限制，不新增人工文件工具                                        |

`personal-local` 在原领域服务就绪后装配插件，卸载会中止接收任务、释放定时器。文件源只有已装配的受信本地目录能力才能批准；未装配时失败关闭。每分钟清理过期暂存，启动时恢复中断状态并清理到期记录。

源文件、源版本、原项目 ID、账号 ID 都保留。传输 ID 与接收端 artifact ID 是原后端分别分配的 UUID v7；传输 requestKey 由原 runId/callId 派生，模型及前端不能自行填写；前端不生成实体 ID。两端保存副本，不赋予同一个账号身份或数据权威。

## 2. 智能体执行与授权

1. 人通过原 P1 确认设备信任，在“内容授权”中批准原项目的具体目录及有效期；这不启动传输，也不授权文件写入、命令或任意任务。
2. 智能体在原生工具目录中发现设备及可用内容范围。工具经原 NativeAgentTools、Cordis 所有者及能力目录注册，沿用执行绑定、ask/plan/execute 限制、能力批准和调用回执。
3. 智能体查询获准目录，选择任务需要的材料并调用接收。actor/accountId/sessionId 来自原任务、统一身份和会话权威；请求参数不能填写账号、会话、执行 ID、凭据或 requestKey。
4. 接收调用等待完成或中断，按块持久确认；每块请求前及落盘前重查任务存活、执行绑定、会话访问、能力授权、原账号与配对。源端每个操作另查当前 Grant、证书、目录权限和材料策略。提交前再次检查。
5. 原材料描述绑定 sessionId，查询、恢复和取消限于该会话。两端重启后，原会话中的新获准运行通过 status/resume 接续同一传输；其他会话即使知道 transferId 也不能接管。没有用人的 cookie 冒充智能体授权。
6. 已验证材料由原 Artifact 所有者提交，工具返回 artifactId 及 `material: { attachmentId, contentDigest, mediaType, purpose }`。智能体继续调用原读取工具。`session.attachment.read` 当前支持 PDF/DOCX/XLSX/PPTX 且受原文档大小限制；传输其他格式不等于新增这些格式的解析能力。
7. 任务取消、能力撤销或插件卸载会终止接收；部分数据保持暂存状态。不会在工具返回后继续执行不受原运行约束的后台任务。个人材料不会因会话新增其他人的成员关系而扩大接收对象，本批对该情况失败关闭。

| 智能体能力                | 参数                       | 结果                                         |
| ------------------------- | -------------------------- | -------------------------------------------- |
| `device.files.devices`    | `{}`                       | 已配对设备的 pairingId、deviceId、label      |
| `device.files.grants`     | pairingId                  | 该设备当前批准的只读 Grant 与 scope          |
| `device.files.list`       | pairingId、grantId、prefix | 获准前缀下的一层目录；包含截断状态           |
| `device.material.receive` | pairingId、grantId、path   | 等待本次接收后返回真实状态；成功才有材料引用 |
| `device.material.status`  | `{}`                       | 本会话的持久传输事实                         |
| `device.material.resume`  | transferId                 | 重新验权，仅补缺块，保留原版本及正式对象 ID  |
| `device.material.abort`   | transferId                 | 清理未完成暂存，不能删除已提交材料           |

接收、恢复、取消标记为 idempotent 副作用；ask/plan 不获得传输执行能力。工具调用有 120 秒上限，超时/中断按真实状态记录，可在再次授权的原会话运行中恢复。插件退出同时撤回工具注册并取消在途调用。

有限只读授权允许明确取得副本。撤销阻止后续读取及提交前源授权检查，不承诺远程抹除已在授权期接收的字节。已完成副本仍服从本地原材料治理。

## 3. 协议字段与兼容

沿用严格 DTO、`version: 1`、固定 TLS 对端身份和 Bearer 使用凭据。数据块是二进制响应；其余为 JSON，不以 Base64 包裹大文件。

### 3.1 目录授权

`grant` 原批准命令增加：

- `action: project.files.read`。
- `scope: { projectId, pathPrefix }`：原项目 ID、规范相对目录；空前缀只表示明确批准的项目根目录。
- 既有 `resourceId` 继续是设备 audience（保留原外键）；具体文件目标来自 scope 中的原项目 ID，不能混用两个标识。
- 既有 `pairingId, purpose, ttlSeconds`；协议时长 60 秒至 24 小时，页面提供 1 小时/24 小时。

身份迁移 v3 为原 Grant 增加 `scope_json`，唯一性包含 scope；v4 将批准范围写入原身份审计。保留 v1/v2 迁移文本，不重建账号或设备。相同有效批准返回原 Grant；调整同一范围的期限须先撤销。

使用凭据仍绑定设备证书、Grant 和 revision，最长五分钟且不超过批准期限。每个源端操作检查当前配对、密钥、凭据、Grant、范围及项目权限；已撤销的权限不会因拿着旧凭据而继续生效。

### 3.2 能力与路径

| 路径                 | 请求主体                                                 | 响应与边界                                                                                                                              |
| -------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/v1/hello`          | `version`，可选 `capabilities` 请求文件能力              | 无扩展请求时仍只返回 P1 的 `device.status.read`。文件端明确请求并验证 `project.files.read` 与 `material.transfer`，老端不支持则失败关闭 |
| `/v1/grants`         | 原 `version, pairingId`，可选 `action`                   | 未指定动作时只返回 P1 状态读取授权，避免旧严格解析器收到文件 Grant；文件适配器明确请求文件动作                                          |
| `/v1/files/list`     | `version, pairingId, resourceId, grantId, prefix` + 凭据 | 原目录列表，名称、类型、大小；仅该前缀及其后代，截断有明确标记                                                                          |
| `/v1/files/snapshot` | 同一授权主体 + `path, requestKey`                        | `transferId, manifest, expiresAt`；先固定源版本和摘要、持久确认完整源快照，再返回可读事实                                               |
| `/v1/files/status`   | 同一授权主体 + `transferId`                              | 同一不可变清单及截止时间；当前授权仍须有效                                                                                              |
| `/v1/files/chunk`    | 同一授权主体 + `transferId, index`                       | `application/octet-stream`、准确 Content-Length、`Content-Digest: sha-256=:base64:`；接收端同时检查传输清单的分块摘要                   |

`manifest`：`sourceDeviceId, resourceId（原项目）, path, version, name, mediaType, sizeBytes, digest, chunkBytes, chunks[{index,sizeBytes,digest}]`。摘要采用 SHA-256，`digest` 格式 `sha256:<小写十六进制>`；版本来自原文件版本所有者。

本地管理前缀沿用 `/api/v1/connectors/devices/lan/`，P2 仅保留授权选择需要的 `files-projects, files-local-list`，沿用本机会话与同源校验。远程目录浏览、材料接收、记录及恢复/取消不作为人的 HTTP 操作路由开放；原管理 service.command 同样拒绝这些操作。

### 3.3 原材料操作映射

本批由接收端智能体按任务发起获准材料拉取：插件通过 TLS 读块，再调用原材料所有者的 `putChunk`。没有开放匿名上传或对端未经本机请求的推送入口。

| 原材料操作 | 已实现语义                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| prepare    | 校验清单和描述；分配 UUID v7；为 account/pair/direction/requestKey 持久幂等占位，绑定源 transferId、Grant、清单、截止和本地发布描述 |
| status     | 从 SQLite 返回状态、已持久确认块和原材料回执，不以已发出网络请求冒充确认                                                            |
| putChunk   | 校验位置、长度、摘要；写入临时块、flush、rename 后记录确认。POSIX 再同步目录；同块同内容重传返回原确认，不覆盖不同内容              |
| verify     | 对全部已确认块重新计算总长度与总摘要；缺块、损坏不得提交                                                                            |
| commit     | 再验当前身份和源权限；调用原 `MaterialTransfer` 策略与 Artifact 发布，使用传输 ID 作为原幂等 key，发布后保存回执                    |
| abort      | 停止接收并清理本地暂存；已发布或正在提交不能伪装成取消。源快照遵循原截止清理，取消并不承诺对端立即删除所有暂存                      |

原 Artifact 内容路径保留原认证及可读状态检查，支持固定摘要 ETag、单段 HTTP Range、If-Range 和 416。响应对应不可变字节版本，读流结束/断开时释放。Range 在原流中跳过前段，不宣称随机寻址性能；本批不提供人工传输/预览/下载面板。

## 4. 状态机、恢复与资源约束

`prepared → transferring → verified → committing → committed`。

- `prepared/transferring/verified → paused`：执行取消、网络错误、权限失败。重启把遗留 transferring 投影为 paused，确认块保留。
- `paused → transferring`：重新验证身份、配对、Grant 和源清单，仅读取尚未确认的块；完成后重新总校验。
- `verified → committing`：仅在提交前源权限有效时执行；提交中失去本机授权会中断原发布。
- `committing → committed`：响应丢失或传输状态写入失败时，查询/重放原材料提交。中断的原 Artifact 写入在材料锁下恢复同一 ID，不新造等价副本掩盖未知结果。
- 非提交状态可取消为 aborted；过期 cleanup 在材料锁下处理。遗留 committing 若原对象已 available，保留成功事实；否则由原 Artifact 所有者退役未发布记录，再清理暂存，防止日后恢复成越期可读对象。
- 提交成功后删除分块暂存；失败的清理可由周期 sweep 重试。正式材料继续由原引用/GC 管理。

源快照已经完成后，源路径内容变化不影响该固定版本；新请求才取得新版本。若快照制作中断后原路径版本改变，原版本复读检查会拒绝，不能拼接新旧字节。文件路径不转换成可指定的服务端暂存路径；暂存仅由后端 UUID 和块序号定位。

当前硬上限：单文件 32 MiB；每块 256 KiB，最多 128 块；接收作业最多两个，源端数据操作同时最多两个；每实例最多 16 个未终结暂存、256 MiB 清单预留，并检查实际剩余磁盘空间。传输截止不超过授权期限且最多 24 小时。原 Artifact 容量限制继续生效。

控制操作与数据操作使用独立限流桶：每 IP 每分钟控制 60、数据 512；数据占满两个处理名额不阻塞 hello 等控制操作。总 TLS 连接仍最多 32；JSON 请求 32 KiB、响应 64 KiB，目录列表控制在约 60 KiB 并标记 truncated；二进制响应独立限定 256 KiB。无无限缓存、无控制消息静默降级到明文。

材料的 `retentionUntil` 沿用原引用保留语义，默认本批提交描述为一天；它不是账号授权、不是设备 Grant，也不是副本自动删除期限。

## 5. 隔离验收

验收分两部分，不以按钮或直接调用内部端口冒充智能体闭环：

- `tests/peer-files-native.test.ts`：两个完整临时 personal-local 实例，原账号、模型配置、会话提交、原生能力发现、执行绑定与授权、真实 TLS 和材料/Office 所有者。模型协议为本机确定性夹具，不调用真实外部模型。智能体查询设备→授权→目录→接收 DOCX→原附件解析；ask 模式不能获取接收工具；结束的运行不能继续传输；模型不能传入 requestKey；实际关闭 TLS 监听后两端重启，在原会话只补最后缺块；其他会话看不到且不能恢复该传输。
- `scripts/acceptance/peer-files.mjs`：当前工作区 Vite 与隔离双后端，浏览器只验收配对确认、内容授权、持久化、撤销、390px 布局、没有人工传输入口和数据面 HTTP 操作。8 项通过，报告 `passed=true, cleaned=true, pageErrors=[]`。

组件回归 `peer-files.test.ts` 明示其受信执行上下文为测试夹具，用于真实传输、固定版本、越界路径、符号/硬链接、源授权撤销、原对象幂等、容量隔离及 Range；不替代上述原生运行验收。`material-resumable.test.ts` 覆盖持久确认、重复/损坏块、缺块、错误账号、磁盘不足、取消/过期、同 ID 发布恢复和丢失回执。其余原身份、项目、材料、插件目录和附件权威测试继续回归。

最终专项结果：`peer-files-native` 1 项、`peer-files` 8 项、`material-resumable` 6 项，共 15 项通过；插件目录回归 58 项通过，目录总数随本批 7 个实际工具更新为 175。API 构建、前端类型检查、源码 ESLint 通过。

扩展回归中 `system-capability-catalog.test.ts` 的“projects concise product copy without modifying model instructions or execution identity”仍失败：当前工作区的本地化改动将模型原说明保存在目录 description，测试要求它不出现在展示投影的 JSON。此项在未由本批修改的全局文案投影路径，单独保留失败记录，不将扩展回归报为全绿；本批工具提供独立简短展示字段，不将工具调用说明作为新增页面正文。

后续状态：上述全局文案投影回归已在 [P3 首批](2026-10-24-device-interconnection-peer-delegation.md)修复并复验通过；这里保留 P2 当时的验收事实。

所有数据存于临时 SQLite、附件/项目目录，cookie 和随机测试密钥各自独立，结束清理；不写日常库，不连接云业务库。网卡事实为 loopback 适配，广播禁用；浏览器非 loopback 请求被阻断。不声称整机 OS 已离线或全应用离线资源全部打包。

```sh
node node_modules/typescript/bin/tsc -b apps/api
node node_modules/vitest/vitest.mjs run tests/peer-files-native.test.ts tests/peer-files.test.ts tests/material-resumable.test.ts
node scripts/acceptance/peer-files.mjs .local/peer-files-acceptance http://127.0.0.1:5173
```

浏览器证据：`.local/peer-files-acceptance/report.json`、`content-authorization.png`、`content-authorization-narrow.png`。旧人工传输截图不是现行能力或验收依据。

尚未验证：物理双机 LAN、Windows、手机宿主密钥/网络适配、安装包、长时间掉电与文件系统损坏。当前来源为已绑定的本地项目目录，企业/云源权威不会因此开放。该交付不代表 P3 任务远程执行、多云或全平台退出条件完成。

## 6. 日常工作区启动修复

最终运行核对发现原自动化模块 `automation-changes` 的 v1 SQL 曾追加 `ON DELETE CASCADE`，导致已使用此前 v1 的日常 SQLite 校验失败，4310 未启动。修复保留两种已知 v1 的严格校验，用 v2 重建游标表并逐行保留 taskId、摘要和游标；没有重写历史 checksum，也不接纳未知迁移内容。常规迁移框架在升级前保留备份。

新增隔离 `automation-change-migration.test.ts` 两项通过，分别覆盖此前 v1 与增加 CASCADE 的 v1、重复打开、游标保留和级联行为。未向日常库写入测试任务或材料。

修复后由现有 `scripts/dev.ts` 自动编译并重启受信桌面宿主；4310 进程 cwd 为当前工作区，8080 返回 200 且页面包含 Vite 当前 `/app/main.tsx` 源码入口，本机业务认证边界仍由原接口承担。没有切换配置、云库或服务快照。
