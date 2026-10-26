# GitHub / Gitee 网页授权与连接器路径（2026-10-26）

## 当前实现

GitHub、Gitee 的新连接和重新授权统一打开平台网页，用户在平台确认后返回 KeeCo。应用端不再展示这两个平台的账号密码、访问令牌、App ID 或 App Secret 表单，也不再链接到个人令牌创建页。现有令牌建立的连接仍可通过同账号网页授权更新，连接 ID 与已授予的操作不变。

共享入口覆盖连接器列表、代码仓库窗口和智能体配置。过期账号不再藏在历史列表；可原处重新授权。智能体新增 GitHub/Gitee 连接不再错误依赖 HTTP 连接器。新连接成功后仓库窗口自动选中返回的连接，分页失败保留已加载仓库并重试失败页。普通 HTTPS API 连接仍按其协议使用服务令牌，仅授予指定 origin 的 GET；表单准确标为“保存连接”，不伪称已联网验证服务。

## 授权边界

- 授权码、平台令牌与应用 Secret 留在后端；公开状态仅包含连接视图、官方授权 URL、阶段和不含凭据的错误。
- 授权请求绑定当前账号、提供方、目标连接、有效期和请求 nonce。GitHub 使用 PKCE S256；状态单次消费，旧标签不能取消或完成新请求。
- 平台回调只交换令牌。原应用在当前已认证、同源请求中完成保存，防止回调直接写入另一个账号。统一账号绑定发生变化时拒绝保存。
- 外部账号由 `/user` 验证；重新授权必须匹配原外部账号。保存继续使用连接服务与凭据存储，不修改个人/企业数据归属。
- GitHub OAuth `repo` 与 Gitee `projects` 的平台权限包含仓库写入；界面明确区分这一平台权限与 KeeCo 新连接初始仅开放的仓库、信息和分支读取。写操作仍需已有授权路径。
- 授权窗口关闭、取消、过期、平台拒绝均可重试。临时授权保存在当前 API 进程内，10 分钟失效；API 重启需重新发起，多实例部署须保持这一流程落在同一实例。
- 本次不保存或自动使用 refresh token。访问令牌失效后沿用连接服务的过期状态，通过网页重新授权恢复。

## 部署前置条件（尚未完成真实平台注册）

当前工作区未找到 KeeCo 的 GitHub/Gitee OAuth 应用配置。本次完成代码与隔离流程，不把合成平台验收当成真实账号已接通。以下配置属于产品部署，普通用户无须填写；缺失时界面如实显示“此服务的网页授权尚未启用”，不回退成个人令牌输入。

每个平台须由 KeeCo 的运营主体注册应用。后端 YAML 使用绝对路径 `repositoryOAuthFile` 指向操作系统凭据服务提供的 0600 JSON 文件；内容为 `github`／`gitee` 对象，分别包含 `clientId`、`clientSecret`、`redirectUri`。Secret 不放进普通配置、源码或桌面包。回调路径为 `/integrations/connections/<provider>/callback`。未配置文件时保持不可用；文件权限、格式或回调不正确时拒绝启动且不输出凭据。

回调必须和平台注册值、实际处理该流程的后端一致；受控本机开发允许 loopback HTTP。不能将测试应用凭据或生产应用 Secret 打包进分发的桌面客户端。面向分发客户端的统一授权服务及固定回调部署尚未实施，本地代码并不自动提供公网回调中转。反向代理的回调访问日志不应记录查询参数中的 code/state。

协议依据：[GitHub OAuth 网页流程与 PKCE](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)、[Gitee OAuth 官方文档](https://gitee.com/api/v5/oauth_doc)。

## 验证

- 后端：`repository-web-authorization.test.ts`、`repository-connections.test.ts`、`connector-authorization.test.ts`，54 项通过；涵盖双平台、PKCE、固定令牌端点、服务端 Secret、回放、超时、取消、旧标签、统一账号变更、异账号重授拒绝及原连接恢复。
- 前端：共享授权表单、仓库、连接器页、智能体配置、状态映射与语言检查，39 项通过。
- API TypeScript 构建与前端类型检查通过。
- `scripts/acceptance/repository-web-authorization.mjs`：真实 API 路由、连接服务、前端与浏览器，在独立内存凭据存储和提供方夹具下，走通 GitHub/Gitee 的 1280px / 390px 键盘授权、取消回放拒绝、仓库读取、不同平台账号拒绝、原连接重新授权。不存在日常库、附件或真实平台凭据写入。报告 `.local/repository-web-authorization/report.json` 要求 `passed=true`、`cleaned=true`、`errors=[]`。
- 通用授权入口脚本更新为使用普通 HTTPS 服务验证令牌表单，GitHub/Gitee 由专用网页授权验收覆盖。
