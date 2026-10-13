# 2026-10-12 网页搜索超时与部署默认服务

## 事件与证据

- 会话：`01a12e20-38f8-7684-a37a-57bb397e6a78`，运行：`01a12e20-3911-705d-92bb-11f507fd7a5c`。
- 11:20–11:22 四次 `web.search` 均约 30 秒后返回 `deadline_exceeded`。网络审计记录每次已发送一次请求，响应字节均为 0；运行本身没有设置总截止时间。
- 该账号没有 `websearch_policies` 记录，原实现的默认策略固定选择 DuckDuckGo。生产未配置代理或 DNS 覆盖。
- 从生产容器使用相同 `SafeWebTransport` 只读诊断：DuckDuckGo 在 12 秒诊断时限内没有响应字节；已有 Bing 接口 `https://cn.bing.com/search?q=openJiuwen&format=rss` 约 132 ms 返回 HTTP 200、5373 字节，解析得到 5 条有效结果。
- 因此本次失败来自默认搜索端点在生产网络不响应，而非搜索词、模型或计划检查。会话随后通过 `web.fetch` 继续获取资料，最终自行完成；本次排查未重跑或改写会话。

## 修复边界

新增部署配置 `websearch.defaultProvider`，支持不需要账号密钥的 `duckduckgo` 与 `bing`，未设置时保持原默认值。生产显式设置为 `bing`。

`PgPolicyStore` 仅在账号没有策略记录时使用部署默认值，不持久化隐式策略，不覆盖显式选择、禁用状态、凭据或 ACL。API、执行 worker 与宿主 capability 三处装配均传入该配置。原有鉴权、限流、SSRF 防护与请求时限保持不变。

超时错误仍使用 `deadline_exceeded`，增加固定诊断说明，提示检查搜索服务与网络，避免只换搜索词重复等待。错误文本不包含上游响应、内部地址或凭据。

## 验证与发布

- 先重现三个回归失败，再通过 71 项相关测试，包括独立测试数据库临时 schema 中的默认策略、显式策略优先、禁用与 ACL 保留、未知账号拒绝和清理验证。
- 后端构建与改动文件 ESLint 通过。
- 第一份候选镜像通过隔离验收，但排空窗口内仍有模型请求，因此未切换。随后另一个已授权发布上线了首页修复；重新基于 `keeco:desktop-agent-fix-20261012`（`independent-execution-722efe6681ff`）构建，只修改搜索相关 6 个源文件。首页的三个修复文件及计划进度修复均与最新基线逐项核对哈希，不打包工作区其他未提交改动。
- 新镜像：`keeco:websearch-default-v2-20261012`，版本：`independent-execution-df1878c2e192`。
- 发布证据目录：`/mnt/deploy/keeco-websearch-default-v2-20261012/`，第一份候选证据保留于 `/mnt/deploy/keeco-websearch-default-20261012/`。配置只变更默认搜索服务，以 systemd 加密凭据保存；回滚同时恢复旧镜像及原加密配置。
- 最终镜像的独立数据库验收全部通过：创建/自动优化、个人使用与问题续接/自动摘要、测试暂停、优化器，以及部署默认策略专项检查。临时 schema、数据库容器和网络均清理完成。
- 已上线上述最终版本；容器及公网 `/health/ready` 核验一致，实际加载的 `websearch.defaultProvider` 为 `bing`。
- 发布后在运行中的生产容器中，以该会话的实际账号读取策略（`revision: 0`，没有新增策略记录），调用同一安全网络传输及结果解析链路：`openJiuwen` 查询 HTTP 200，194 ms、5373 字节、5 条结果，包含官网、GitHub 和华为云。只读诊断没有向共享数据库写入测试实体、审计或计费记录；未重放用户会话。
- 本地证据副本：`.local/websearch-default-20261012/{public-readiness,live-default,live-search-check,image-validation,websearch-default-check,cleanup}.json` 及 `deployed-at`。
