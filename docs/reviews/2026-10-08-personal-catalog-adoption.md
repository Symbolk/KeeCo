# 个人来源材料的受控采用

本轮实现设计第 6、7、10、11 节中的一个闭环：独立账号持有的原文，经用户单独授权，可成为匹配个人任务的参考；读取与发送前检查当前权限、来源版本和任务身份。没有接入外部记忆服务，也不依赖 Workbench 管理门面。

## 分层实现

- Contracts：新增 `PersonalCatalogUsage` 和独立的 CAS 设置命令。缺少 usage 的旧记录解释为仅查阅，保留旧归档 digest；上传 schema 不接受 usage。个人任务模式必须填写非空主题。
- Memory：内存/PG 两种存储提供使用设置、匹配候选及按身份批量读元数据的端口。设置变更递增 revision，保持原文和 contentDigest；相同命令可重试，过期版本不能覆盖新设置。导入端口拒绝授予采用权限，重复导入保留现有设置，遗忘保留 tombstone。
- Memory 检索：`personal-catalog-topic-v1` 先取用户允许且主题匹配的候选元数据，再读取完整原文，验证 ID、revision、digest 和适用主题。全部正文读取后再批量复核已选元数据，拦截读取中的撤销或遗忘。精确复核不重新扫描目录。
- Execution-plane/Context：`createPersonalCatalogContext` 使用既有当前 Run、个人账号与目的地权威，只从原始任务及已采用的用户修正形成查询。注册在 API 和 worker，普通执行与原生 Harness 共享参考 envelope；企业、多人共享、委派和其他资源 context 不使用此个人授权。
- API/UI：独立账号接口增加 `POST /api/v1/account/memory-catalog/:id/usage`；个人材料新增“任务参考”设置、状态提示、主题输入与撤销说明。无企业成员关系也可管理材料与设置；运行时使用仍需要通过个人任务身份验证。

采用的材料保持 `untrusted-import`、完整原文和来源元数据。主题匹配不证明内容正确，材料中的 persona/工具请求不提升为系统指令、偏好、正式经验或技能。默认最多选择 10 条，按 ID 确定顺序，返回 `hasMoreCandidates`；这是可见的候选选择规则，不是字符截断或语义排名。超大原文仍经过已有模型容量治理，本轮不宣称 token 节省。

## 验证

最终后端 7 文件 65 项通过：

```sh
npx vitest run tests/personal-catalog-context.test.ts tests/personal-memory-catalog.test.ts tests/personal-memory-catalog-routes.pg.test.ts tests/personal-memory-routes.pg.test.ts tests/personal-memory-context.test.ts tests/personal-experience-context.test.ts tests/production-execution-wiring.test.ts
```

覆盖两种存储的 CAS、重试、并发冲突、撤销前提交检查、原文读取中撤销/遗忘、来源完整性与全量原文、候选边界、无目录重扫的选中身份验证、账号隔离与账号关闭。普通执行使用真实 AgentRunService 派发，原生执行验证最终模型发送钩子；原生实际循环包含启用→撤销→重建 orchestrator 恢复→重新授权→遗忘，确认新输入不重发旧 host 来源快照，历史审计仍保留原记录。

前端 2 文件 9 项通过：

```sh
npm run test -w @keeco/client -- app/pages/memory/PersonalCatalogPanel.test.tsx app/pages/memory/personalCatalogImport.test.ts
```

覆盖完整文件预览和失败重试、正文按需加载、遗忘清缓存、切换账号舍弃迟到正文、新增主题必填与 CAS 命令、版本冲突保留编辑内容，以及仅撤销使用而不删除原文。

`npm run build:server`、`npx tsc -p tsconfig.tools.json --noEmit`、客户端 typecheck、相关 ESLint 和格式检查通过。PG 测试使用随机隔离 schema，完成后清理；本轮无新迁移，未迁移共享或 drill 数据库。

本地 API PID 31652 由现有 watch 55730 管理，cwd 为当前工作区。8080 live/ready 正常，首页包含 Vite 客户端；运行编译产物含新 contributor，未登录的 usage 请求返回 401。浏览器重新读取后确认当前 Chrome 8080 已退出登录，因此没有声称登录后的真实页面交互验收完成；已请求用户重新登录。

## 后续边界

- 本轮阻止的是后续来源读取、当前来源快照采用和新模型发送。不能撤回已发送内容；历史调用审计保留规则独立。
- 模型自由文本对原材料的复制/改写尚需派生依赖治理，不能据此保证所有历史派生文本在撤销后失效。
- 单任务授权、目录/片段回源、语义排序与质量评测、共享/委派授权、自动晋升均未由本轮完成。
- 完整设计的其他恢复、组件替换、质量和成本基准仍需继续，不能由这组通过测试推定完成。
