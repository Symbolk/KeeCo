# 2026-11-01 App Store 会话与消息内置应用（Task8）

## 最新实施（2026-11-01，Codex 直接执行）

用户已收回 Claude 会话，后续不再委派。当前新增页面增量：

- HTTP 拒绝/不存在及 SSE 撤权清除 Session、角色、输入、正文、预览、分页与继承历史；请求中止和访问轮次阻止旧响应/旧订阅恢复内容。临时网络错误保留既有内容，重新授权后从新快照恢复。
- 从获准详情提取原会话 ID、控制版本和停止资格，单独保留最小控制信息；停止与撤回消费原成功回执的控制版本，保持原 CAS、目标及幂等语义。连续两次停止在拒绝读取时通过；继续、编辑与发送不获得豁免。
- 共享页面在拒绝读取时保留停止入口，复用已有“重新加载”；普通历史列表拒绝时清除标题/游标，旧分页不能恢复已失效列表。项目导航不整体删除，项目会话及其他跨域缓存覆盖仍需后续核对。
- 用户未发送文字与附件保持原草稿存储；未引入新实体、授权库或执行权威。

证据目录：`.superpowers/sdd/2026-10-31-app-store-implementation/task-8-evidence/`。`d16-hook-red.log` 两项预期失败、`d16-page-red.log` 缺少停止入口失败、`d16-layout-red.log` 撤权后标题残留失败，均已实施修复；`d16-ui-final.log` 6 文件 209 项通过。扩展回归中原文档引用测试错误地对 Select 输入触发原生 change，单测仍复现；改为实际选择选项后通过，未改文档授权产品逻辑。测试是确定性 UI/状态验证，不是模型或浏览器验收。

新隔离开发预览 http://127.0.0.1:49659/market ，新进程 PID 28689 / exec 95487；强制编译 API 引用树成功后启动，HTTP 准备证据 `.local/app-store-codex-preview/readiness.json`。保留该进程供用户操作；旧预览及数据不删除。浏览器工具仍明确返回禁用，未截图验收。

本轮最终限定检查：客户端 TypeScript 检查退出 0；8 个改动文件 ESLint 退出 0；实际预览代理返回包含本轮实现的 Vite 模块（`.local/app-store-codex-preview/frontend-current.json`）。完整检查与源码摘要见 `task-8-d16-root-verification.json`，不以模块可达代替截图。

尚未完成：拒绝读取时外部控制版本冲突的原权威恢复契约、各跨域/导航缓存、原生/后台/真实来源最终校验、Web/PG、真实模型、平台和全仓检查；完整 Task8 未冻结或通过。本段不替代后续全部要求。

## 用户要求（来源：task-8-brief.md + task-8-decisions.md，控制器已裁决）

把「会话与消息」接入应用商店系统：内置应用无需安装动作，由受信宿主真实准备并直接打开；
权限声明统一进入应用商店权限页，本地实现当前授权边界（读、发、建、管），并保留原会话域
（路由、服务、SSE、成员、委派、原生工具）的既有权威与隔离验收规则。

## 四个应用权限（D1/D2，控制器定稿）

| 权限                       | 覆盖                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `sessions.read` 读取会话   | 元数据/标题/列表/历史/上下文/派生内容，含经其它路由消费的真实源 Session                                                         |
| `sessions.create` 新建会话 | 管理面/原生创建、由首条输入或 fork 建立的新持久会话（首建输入=create+send；已有 Session 输入不需 create；草稿令牌不是已建会话） |
| `sessions.send` 发送与继续 | 新的人/模型可见内容、编辑排队文本、问题作答、执行继续/resume、排队输入重发                                                      |
| `sessions.manage` 管理会话 | 重命名/归档/恢复、成员变更、分支采纳、项目指派                                                                                  |

原资源角色与企业/对端上限仍与每个操作相交。拒绝态下离开/撤销自己的访问仍须可经原权威完成。

## 关键裁决（不还原、不缩水）

- D3：拒绝「stop/continue 一揽子豁免」。仅原 stop、cancel_queued/withdraw、取消结算、授权对账
  与不含内容的受信记账独立于 read/send；continue、resume 许可执行、edit_queued、远端续跑
  不是取消，须在当前授权下守卫继续派发与最终上下文消费。
- D5：拒绝后 own 提交令牌经 `admission.getSubmission` 只读结果；拒绝后已提交命令重放不得产生
  新效果；草稿分配=自有过期恢复原语（不泄露内容），带内容的恢复需 read，新执行变更需 send。
- 压缩/标题生成/后台上下文不是纯记账：在实际源消费处 read、派发处原模型授权、用户可见变更处
  manage/send。不得为省边界停结算或杀 Run。
- §3 原生覆盖：session-management（current/search/read/messages.read/status→read；
  create→create；update/archive/restore/project.assign→manage）与会话运行时工具逐项映射；
  `session.continuation` 非受信调度器；`session.prompt`/`surface.publish`=send+原交互权威；
  evidence.read/agent.result 在披露 Session 内容处加当前源 read；resource.read=源 read+原资源
  权威；跨域别名（attachment.read→files.read、office→documents、meeting.*→meeting）是交集不是
  替换；不按名字重映射 model.media/embed。
- §4：拒绝无主 `require(permission, task)`；用
  `withPermissions<T>(principal {tenantId,userId}, permissions, task)`，principal 只来自原
  resolveActor/受信请求证据；服务/通道/原生调用方同样覆盖；缺失权威在已配置执行处 fail-closed；
  可用性绑定原 Cordis 所有权/incarnation。
- D14：SSE 复用既有 access/revision/resync 契约，帧披露在 hydration 与全部 await 之后检查；
  撤销后只发非内容控制/resync 帧。
- D16：拒绝后清空受保护标题/正文/历史/导航缓存；保留未发送草稿/附件/命令令牌+最小控制元数据；
  验证拒绝后 stop 可用、continue 不可用、返回/存储上下文保留。
- D12/D13（2026-11-01 控制器更正实际 Cordis 身份，取代原提案值）：前向修订 `2026.11.01.1`
  （前驱 `2026.10.31.1`）、entryId `personal-local-sessions`、注册名 `@keeco/personal-local-sessions`
  （profiles/index.ts:237 与 personal-local.ts:399-405 的真实注册；内层 Plugin.name
  `keeco-personal-local-sessions` 是另一字段，不作实现身份）、版本 `0.1.0`、ABI
  `keeco-sessions-local-v1`、foundation `personal-local-sessions`；探针核对/返回真实快照
  entry.id/name，不新增包装入口。保留原描述/历史 ID/摘要；首期仅 desktop manifest（诚实暴露边界）。
  Task8 前向修订在写入源码后、任何引导/持久化发生前完成更正（无已接受发布物）；若事后证明
  这些字节已成为不可变发布物，须再出一版前向修订而不是改写。
- D15：拒绝「永久 Web 缩水」。先本地片，真实共享 Web/PG 应用授权仍在目标内；PgSessionAdmission
  持有 PoolClient 事务，共享 PG 管道先行方案须回报控制器裁决。本地 scoped freeze ≠ 整体完成。

## 仍然开放的全量范围（本次首步之后继续）

1. 本地实现链：applicationDomains.sessions + 别名 → 前向 native 描述 → sessionsHost 定义/挂载/
   探针 → 声明策略行 + currentScope 分支 + 4 权限定义 → withPermissions 路由缝（sessions.ts /
   session-events.ts / session-members.ts / app-core.ts）。
2. §3 原生矩阵（session-management + sessions 运行时工具逐项）与服务/通道调用方覆盖。
3. D3/D5/D14/D16 控件、恢复与缓存清理；共享页面恢复（AppStorePage builtinPermissions、
   expectedPath、SessionPage 拒绝态）。
4. Web/PG：attachApplications、PG withPolicyGuard、PgSessionAdmission PoolClient 事务缝——
   机制方案先回报再实施。
5. 对端/平台：peer 会话路由守卫、mobile hostProfile 暴露、legacyPending 白名单（除非测试）。

## 进度

- 2026-11-01：完成只读架构检查（task-8-checkpoint.md，sha256
  186a266287b283f8b7699424b7cedd9514acdb83dd0e882db288adc3d5b22047）；控制器裁决落
  task-8-decisions.md。开始实现：`task-8-owned-inventory.json` 已捕获 16 个计划-owned 文件的
  改前字节哈希；首步 TDD=写真实隔离失败测试（内置会话项准备/直开 `/session`，不建业务对象），
  产物与命令记录于 task-8-checks.jsonl / task-8-evidence/，失败事实见 task-8-first-red-report.md。
- 2026-11-01（续）：根方独立核验通过（task-8-first-red-root-verification.json，报告 sha256
  `6d65da1e…`，16 文件零漂移、3 日志哈希一致、实际 Node tmpdir 零残留）。根方另行保存 16 份
  改前字节快照（task-8-root-before-snapshots.json / task-8-evidence/root-before-*），已逐字节
  校验并链接进 inventory。开始本地实现链：applicationDomains.sessions+四权限+精确 ID 别名、
  isApplicationCapability 分段（sessions 与 documents/meeting 同列，未接策略键的组合保留原行为）、
  前向描述 sessionsCurrent（2026.11.01.1）、sessionsHostDefinition/attachSessionsHost/AppStoreServices
  插槽、local-entry 挂载+探针（真实 composition 入口身份+服务同一性+healthIssues+store 探测）、
  声明策略行（domain 'sessions'）、currentScope 分支、4 个权限定义、客户端 builtinPermissions/
  expectedPath。期间按控制器更正将探针/ABI 修正为真实 Cordis 身份（personal-local-sessions /
  @keeco/personal-local-sessions）。composition/index.ts barrel 导出补一行（before 字节由精确
  单行插入重建并记录）。
