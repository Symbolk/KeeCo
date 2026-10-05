# Cordis 与 Session 接线复查（2026-09-30T11:33:52+08:00）

## 判断

**最新主开发目录仍不可发布。** 上轮 F1 请求契约错误仍在，F2 构建阻断仍在，F3 个人配置目录刷新修复保留但未部署。本轮新确认 F4—F6 三类业务接线缺陷，详见下面的优先级和复现证据。

已部署 Cordis 固定版本继续正常：首页、live、ready 都返回 200，数据库 ready=true，远程 schema 到 0167，只有一个 admission owner。现有数据计数为 49 个协作、83 个运行。发布源码与上轮摘要清单的 3,016 个文件一致。本轮没有重新运行旧发布的 13 项 PostgreSQL 业务验收，不能把历史通过数算作本轮新增证据。

本次是审查：没有修改业务实现、没有切换服务、没有迁移业务库。最小复现仅写入本地证据目录，不加入正常测试集合。

## F4 / P1：切换会话后迟到响应覆盖当前页面（新增，已复现）

位置：`src/client/app/session/useSessionView.ts:116`、`:124`、`:140`。

触发：会话 A 的 detail 请求尚未完成时切换到 B。共享 loadingRef 使 B 的 loadDetail 直接返回；A 的响应随后仍 dispatch detailLoaded，且没有按 sessionId 或请求代次校验。结果是 URL/当前 hook 参数为 B，state.session.id 却为 A，旧条目、状态和游标进入新页面。

最小复现使用真实 useSessionView，控制两个详情请求的完成顺序；预期 B，实际 A。错误断言见 `contract-probes.log`。这证明跨会话展示串数据，不等于已证明跨租户越权。

关闭条件：会话切换时立即清理旧会话状态；按会话和请求代次隔离加载标志，取消或忽略旧详情/items/events 请求；B 必须独立加载。增加 A→B、A→新建、慢 A/快 B、卸载后回包等竞态用例，并验证旧游标和运行控制状态不会污染新会话。

## F5 / P1：Surface 动作成功与冲突响应未正确适配（新增，已复现）

位置：`src/client/app/session/sessionApi.ts:180`；`src/client/app/session/SurfaceRenderer.tsx:129`；服务端 `apps/api/src/session-surfaces.ts:199` 和 `:209`。

- 服务端成功返回 `{ result: { outcome: 'accepted' } }`。通用 apiCommand 不解包；actOnSurface 却声明直接返回 SurfaceActionResult。组件读取顶层 outcome 得到 undefined，因此已接受动作被显示为“该动作未被准入或令牌已失效”，不调用刷新回调。
- 服务端版本冲突返回 HTTP 409。通用客户端抛异常，组件只进入通用 catch；其 outcome=conflict 分支不可通过真实 409 到达，旧 dataRevision 不刷新，无法完成所声称的保留草稿后重试。

复现调用实际 sessionApi/SurfaceRenderer，通过通用 API 边界注入与服务端源码一致的成功 envelope/409 错误。两个正确行为断言均失败。此为受控接口边界复现，不宣称已在业务库执行真实动作。

关闭条件：在 API 适配层明确解包成功结果；对 ApiError.status=409 / code=data_revision_conflict 保留用户草稿、刷新新版本和动作令牌，并提示重试。成功、duplicate、409、403 分别按真实 HTTP 语义验收；不能用 mockResolvedValue(conflict) 代替 409 的异常路径。

## F6 / P1：持久问题投影与回答区域契约不一致（新增，已复现）

位置：`packages/session/src/projection.ts:83`；`src/client/app/session/sessionReducer.ts:271`；`packages/session/src/delegation.ts:688`、`:758`。

后端把 question.asked / question.answered 投影为 notice；前端 openQuestions 只选择 kind=question，回答区域得不到真实问题，因此等待人类回答的工作没有对应的回答入口。答案事件携带 answer 和 lastEventType=question.answered，而选择器只检查 answered 布尔值或 status=resolved；仅把 kind 改名仍不足以完成问题关闭。

复现一使用实际 SessionItemProjection 折叠 question.asked 再交给实际前端选择器，预期 1 个问题，实际 0 个。复现二用真实答案载荷语义验证已归类 question 的行应关闭，当前仍保留在回答区。第二项说明修复必须同时统一生命周期字段，不能仅修改类型标签。

关闭条件：统一问题语义、答案终态和历史投影处理；问出→显示→回答→关闭→等待工作继续必须经过实际事件/投影/API/UI 链。重建和重放也必须一致，避免已有 notice 历史永远失去回答入口。

## 上轮问题复核

| 项目                                  | 当前状态                                                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1：提交 attachments 与严格契约不一致 | 未关闭。useSessionView.ts:241 仍发送 attachments: []；服务端只接受 attachmentVersionIds。正常文本及选定插件的会话页提交仍受影响。                      |
| F2：构建                              | 未关闭。本轮完整日志为后端 19 条、前端 19 条诊断。后端较上轮增加 workflow-session 与 collaborations 兼容接线诊断；数量是诊断条数，不能当作独立缺陷数。 |
| F3：Session 目录个人配置刷新          | 上轮源码修复仍在。本轮组件回归通过；新 Session 尚未部署。                                                                                              |

## 验证记录

目录：`.local/verification-cordis-recheck-20260930/`。

| 检查                 | 结果                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm run build:server | 失败，19 条诊断；build-server.log。构建失败后没有启动主目录后端。                                                                                                               |
| 客户端类型检查       | 失败，19 条诊断；client-types.log。                                                                                                                                             |
| 现有前端定向测试     | 5 文件、27 项：25 通过、2 失败；existing-focused.log。失败在 SurfaceRenderer：文本匹配方式与组件 DOM 不一致、第一次刷新夹具移除了动作导致第二次无法点击。未删除断言或伪造通过。 |
| 新增审查复现         | 3 文件、5 项正确行为断言均失败，确认 F4/F5/F6；contract-probes.log。复现源码在 probes/，由独立 probe.config.mts 运行，不污染正常测试集合。                                      |
| 已部署版本完整性     | release-integrity.json：3,016 个既有摘要文件无变化；不把这称作整个 Git 仓库审计。                                                                                               |
| 运行状态             | deployment-after.json；远程数据库只读核验。                                                                                                                                     |
| 本次审查源码定位     | audited-source-sha256.json。主目录仍在研发，本结论只对应检查时代码。                                                                                                            |

## 发布前优先顺序

先关闭 F1 与 F2，确保实际请求可受理且前后端可构建；随后关闭 F4/F5/F6，补齐真实前后端契约与竞态验收。F3 随新 Session 完整批次发布。冻结该批次后统一验收，不能再用旧发布快照或只模拟理想返回值的组件用例给新页面背书。

**准确状态：已部署 Cordis 核心版本正常；最新 Session 业务接入仍不完备。**
