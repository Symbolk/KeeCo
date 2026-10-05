# Cordis 继续复查（2026-09-29 23:39 CST）

## 结论

已部署的固定快照仍健康，本轮重新执行 Cordis 核心业务验收 5 文件 / 13 项全部通过。**不能把该结果扩展为主开发目录最新统一 Session 全部完成或可发布。** 主目录新增页面及接线仍有下列阻断。此前“新 Session 已适配”的证据准确指后端受理、授权封存、执行与重放，不包括冻结后新增的 `/session` 前端。

服务继续运行 `/Users/zhpeng/.codex/worktrees/cordis-release/KeeCo`；本次未切换服务、未更新线上静态资源、未迁移远程数据库。复查确认 0167、ready=true、唯一 admission owner、原生活动代次正常，49 个协作及 83 个运行不变。

## 按优先级排列的发现

### F1 / P1：新 Session 页的提交请求与后端严格契约不匹配（未关闭）

`src/client/app/session/useSessionView.ts:241` 总是发送 `attachments: []`；`sessionApi.ts:45` 的请求类型只有 `attachmentVersionIds`；`apps/api/src/sessions.ts:29` 使用 strictObject，不允许未知 attachments 字段。经过该 hook 的正常文本/插件提交会被后端拒绝，而桌面首次文本 handoff 使用另一条正确请求路径，因此首次发送的测试不足以发现会话页继续发送失败。

修复要求：统一使用权威请求契约；附件必须解析成真实、可访问且封存的版本引用，不能简单把附件 fileId 改名当成 versionId，也不能丢弃用户已上传附件来换取文本发送通过。增加页面 hook → 请求序列化 → 真实受理接口的验收，至少覆盖无附件选定 Cordis 工具、合法附件、不可访问附件、连续发送及网络重试。当前结论来自源码契约和 TypeScript 双重证据，未用构建失败的主目录运行后端来伪造动态验收。

### F2 / P1：最新主目录仍不可构建（未关闭）

本轮后端构建共 10 条 TypeScript 诊断；前端类型检查共 19 条。具体见 `build-server.log` 与 `client-types.log`，诊断数不等于独立缺陷数。

- 后端：delegation-pump 向 readonly 数组 push；delivery-channels 解构参数后仍访问不存在的 input；worker 从 ExecutionTarget 读取不存在的 capabilities；ArtifactPutPort 与 ArtifactService 类型不匹配；session-members 的可选字段、状态联合和 replay 分支处理不匹配。
- 前端：新组件 JSX 命名空间；SessionAnswerResult 和 SessionViewState 导入缺失/位置错误；F1 的非法 attachments 请求字段。

修复要求：按现有严格类型与真实运行接口逐项修复，冻结源码后构建并验证新 Session 页面真实发送；不要关闭严格检查、强制类型断言或只依赖旧 dist。不能直接将当前主目录替换运行中的固定快照。

### F3 / P2：新 Session 目录漏接个人配置刷新（已修复源码，尚未部署）

SessionComposerAdapter 原使用 `['session-cordis-tools', userId]`；个人插件配置 mutation 仅失效共享 collaborationPluginCatalog 键，因此已挂载的新 Session 目录不会随该配置更新刷新。管理员原生启停、升级和回滚使用全局 invalidateQueries，这些管理入口不受本问题影响。

本轮改为共享目录键前缀下按 tenantId/userId 隔离的 Session 查询。回归验证目录刷新后仍保留原选择的 controlVersion，明确提醒移除后重新选择，不会静默换版授权。修改仅为 `SessionComposerAdapter.tsx` 与其测试。它们属于尚未发布的新 Session 页面，未将整套新页面强行复制到发布快照。

## 本次验证

证据目录：`.local/verification-cordis-followup-20260929/`。

| 验证                         | 结果                                                                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 已部署快照的真实 Cordis 验收 | 5 文件 / 13 项通过，无跳过；`deployed-cordis.json`。包括目录一致性、隔离安装、真实工具调用、配置切换、坏候选保留旧代次、取消释放、升级回滚、治理模型及 Session 封存。 |
| 主目录前端定向回归           | 3 文件 / 18 项通过；`session-composer.log`。包含新增缓存刷新回归、原生管理控件及目录弹窗。此结果不替代新 Session 整体类型检查。                                       |
| 主目录后端构建               | 失败，10 条诊断。                                                                                                                                                     |
| 主目录前端类型检查           | 失败，19 条诊断。                                                                                                                                                     |
| 在线只读健康核验             | `deployment-after.json`，首页与健康接口正常、数据库就绪。                                                                                                             |
| 源码差异                     | `source-comparison.json`，所检查代码目录中新文件 33、移除 21、修改 32。早先仅比较已有文件的 32 项不包含新增和删除；这不是完整 Git 工作区统计。                        |

PostgreSQL 测试使用本地随机隔离 schema；测试结束删除临时数据库配置，各测试自行清理 schema。远程业务库只读核验。发布目录额外前端构建在发现新页面不属于该快照后已中止，未替换运行中的资源；该中止构建不作为通过证据。

## 下一次切换的关闭条件

1. 关闭 F1，真实页面请求及附件权限符合统一契约。
2. 关闭 F2，主目录冻结快照前后端构建、类型检查通过。
3. 将 F3 随完整新 Session 批次发布，验证已打开的会话在个人配置变更后刷新且不会扩大已封存授权。
4. 完成新页面与已验证 Cordis 后端的真实认证端到端链路后，再更新“整套最新实现可发布”的判断。

本轮判断：**已部署 Cordis 核心主链复测通过；最新主目录统一 Session 适配尚未全部完成。**
