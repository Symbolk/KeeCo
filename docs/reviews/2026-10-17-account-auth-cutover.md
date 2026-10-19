# 统一账号认证切换与本机恢复

## 范围与决策

用户要求 Browser Use / Computer Use 全面采用新账号认证，删除运行时旧成员密码和旧 Cookie 回退。2026-10-17 用户批准停用共享弱密码；随后明确 localhost 是日常入口，KeeCo 自有账号是基础，飞书仅为扩展渠道。因此密码重设同时提供受信本机操作入口，不强制绑定飞书。

## 已落地

- HTTP、WebSocket、A2A 和交互资源入口统一解析 `identity_account_sessions`，再在资源边界复核账号凭证、成员关系和权限。`IdentityService` 不再提供旧密码登录、签发或解析旧会话、旧账号升级登录等接口。
- 密码注册、登录、改密、退出及设备管理使用统一账号服务。弱 SHA-256 密码验证分支已移除，运行时无 legacy pepper 降级。
- 飞书只通过服务端验证的提供方/应用作用域身份绑定到同一 accountId；设置初始密码需要最近五分钟的有效飞书证明。已有独立密码登录不依赖飞书。
- 受信本机 CLI `users reset-password --email <email> --config config/local.yaml` 使用隐藏输入和二次确认，直接重设统一账号凭据、提升凭据版本、撤销旧会话并写审计。未新增匿名网页重设口令接口，也不因请求来自 localhost 就授予历史账号。
- 钉钉/企微尚无统一账号适配器的旧登录签发路径已停用，不再签发成员会话。
- 历史身份、成员、资源引用和迁移归档保留；它们不是登录凭证。历史非 UUID 标识没有在本轮未经迁移重写。

## 本地实际迁移

工具：`scripts/identity/account-auth-cutover.mjs`；先只读计划，再按审核指纹执行事务，冲突或计划变化立即拒绝。

2026-10-17 17:35 本地 `config/local.yaml` 指向的 keeco schema：96 个旧模式账号转换为统一账号认证，44 条未撤销旧会话撤销。迁移前后账号 ID、属主和 132 个业务引用列的计数一致；89 个相同弱密码及 7 个无可用密码均未提升为独立账号密码。旧哈希仅保留于历史记录以支持恢复审计，运行时不验证。

审计报告 `.local/account-auth-cutover-applied.json`，后续清点 `.local/account-auth-cutover-after.json` 确认旧模式账号和未撤销旧会话均为零。迁移已添加数据库约束拒绝重新写入旧认证模式及有效旧会话。

用户确认的 `zhpeng@tlaic.ac.cn` 和 `zhoupeng@tlaic.ac.cn` 对应两个原有独立账号。用户于 17:48–17:49 在本机终端分别输入新密码完成重设，复检两者 `password_enabled=true`、ID 不变。没有合并账号，也没有读取用户新密码。localhost 飞书配置保持关闭。

## 隔离验收

`scripts/acceptance/account-auth-cutover.mjs` 21 项通过，包含计划变化原子拒绝、原身份/引用保留、旧 Cookie 拒绝、个人强密码延续、真实 Chromium 启停、旧弱密码停用、飞书扩展绑定/独立密码、撤销和迁移幂等。另含未启用飞书时的本机恢复、旧会话撤销、同账号独立密码登录、零外部身份绑定。

证据 `.local/acceptance/account-auth-cutover.json`，运行时间 2026-10-17 17:47。数据仅在独立 TEST 临时 schema，schema 和附件目录清理已确认。飞书上游验证与浏览器绑定另由 `tests/feishu-oauth-isolated.pg.test.ts` 覆盖；不宣称 localhost 已接通真实飞书应用。

本轮未发布或推送生产；日常运行仍为当前工作区 scripts/dev.ts。

## 18:00 登录“服务暂时不可用”修复

用户密码重设后遇到的本次错误来自服务就绪状态：8080 和直连 4310 的健康接口同时返回空 503。原开发启动器使用 `node --watch --watch-path=packages`，源文件修改和 tsc 逐文件输出都会重启 API，甚至在包导出尚未完整生成时启动。日志同时出现连续重启、半编译包缺失导出和未完成初始化。

`scripts/dev.ts` 改为监听 tsc 完整构建的结束状态：首次启动和后续更新均等待零错误，编译开始取消排队更新，失败保留已有 API；成功后等待 5 秒安静期，并限制相邻更新至少间隔 30 秒，避免持续修改反复中断初始化。技能文件仍可触发更新，但同样服从构建状态。没有使用发布快照或旧检出目录；完成的最新工作区构建自动生效。正常更新仍有单实例停启窗口，不声称实现零停机发布。

验证：新增开发重启回归 7 项通过，修改文件 ESLint 和独立 TypeScript 检查通过；全仓 `tsconfig.tools.json` 仍存在其他模块/历史测试类型错误，未宣称全仓通过。账号验收改走临时端口的真实 HTTP，在独立测试 schema `auth_cutover_a0577b1d3e` 再次通过 21 项（18:04），临时 schema 和附件目录均已清理。日常 8080 登录路由只以空请求核验参数校验返回 400，不提交用户密码、不创建测试账号、不写登录失败记录。

实际进程由现有 LaunchAgent 启动本工作区 `scripts/dev.ts`，API 为工作区 `apps/api/dist/index.js`，Vite 为工作区 `src/client`；8080 源码含 `/@vite/client`。独立密码登录保持启用、飞书保持关闭。持续健康和登录配置采样记录位于 `.local/acceptance/login-runtime-stability.json`。

## 18:08 用户反馈仍未解决后的实际页面复核

前一节的健康采样不能代表用户实际登录成功。用户实际打开的是 `localhost:5173`；18:07 又一次正常代码更新产生停启窗口，Vite 日志出现连接拒绝，用户表单保留“服务暂时不可用”。18:08 在该用户标签页提交其已填写的登录表单后进入首页，原项目和会话显示；未读取或记录密码。实际页面截图：`.local/acceptance/login-recovered-5173.jpg`。

进一步发现 `AuthContext.tsx` 对 `/me` 的所有错误均执行 `markSessionAbsent()` 并清空用户，网络中断和 5xx 会导致有效会话被前端当作退出。改为此类临时故障保留已确认用户，首次身份未知时维持验证中状态，每 3 秒复查；明确 401 仍清除会话。激活后的身份探测同样容忍临时 5xx，只重查身份，不重放密码登录或激活命令。

验证：AuthContext、AuthChallenge、LoginDialog 共 25 项通过，含首次 503 自动恢复、已登录遇到网络/500/502/503/504 后保留状态、随后 401 清除、激活不重放；前端类型检查、相关 ESLint 通过。5173 实际返回的 AuthContext 模块包含修复，已通过 Vite 热更新生效。此处只证明登录恢复，不将其他首页业务请求或 Computer Use 尚未完成的验收混称全部完成。
