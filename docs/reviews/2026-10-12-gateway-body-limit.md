# 模型网关请求体限制

报错 `413 body_too_large / Gateway security policy denied the request` 来自网关安全策略的 1 MiB 默认值。2026-10-12 只读检查线上策略表无记录，Caddy 对公网与内部网关均允许 32 MiB，因此本次不修改数据库策略与代理配置。

默认值及策略可配置上限统一提高到 32 MiB（33,554,432 字节）；JSON 与 multipart 的 0 值回退共用后端常量。已保存的显式较小上限保持不变。管理台同步标明默认值与范围。字节上限不等于 Token 窗口，供应商上下文限制继续有效。

## 验证

- 服务端构建、目标 ESLint/Prettier 通过。三个相关测试文件共 16 项通过，覆盖长上下文 UTF-8 JSON、32 MiB 精确边界、超一字节、显式小上限及 JSON/multipart 路由。
- `scripts/acceptance/gateway-body-limit.mjs` 在本地及候选发布镜像使用独立 TEST 数据库、临时 schema、附件与 cookie，通过完整 API 验证 Bearer/个人入口的 8,000,063 字节请求到达模拟上游；显式 1 MiB 拒绝，0 使用新默认值，超过 32 MiB 返回 413。仅三次模拟上游调用，没有真实供应商调用。schema、附件及远端测试数据库容器/网络均清理。
- 工作区全量 `tsconfig.tools.json` 类型检查仍有其他测试文件和 Cordis 声明的错误，未宣称全仓类型检查通过；此次候选镜像的服务端与前端构建均通过。
- 本地仍由当前工作区 `scripts/dev.ts` 驱动，8080 页面包含 Vite 入口，API readiness 正常。

## 发布

候选镜像 `keeco:gateway-body-limit-20261012`，版本 `independent-execution-62440ad9c1dd`。基于线上 `keeco:unified-plugin-20261012` 的固定源码，只修改四个文件；源文件清单和摘要差异核验通过，未携带工作区其他修改。

证据目录：本地 `.local/gateway-body-limit-20261012/`，服务器 `/mnt/deploy/keeco-gateway-body-limit-20261012/`。部署脚本使用互斥锁、前置版本核对、业务排空、维护窗口与失败回退。

已于 2026-10-12 上线。运行中镜像为 `keeco:gateway-body-limit-20261012` 且 healthy，公网 `/health/ready` 返回 `ready=true` 和上述版本；运行中容器回读策略默认值为 33,554,432，8 MB 合成正文的纯内存策略判断返回允许（未向生产业务 API 写入测试请求）。Caddy 活动配置与发布前备份深度比较一致，维护入口已恢复。

## 第二次调整：128 MiB

用户随后要求进一步放大。安全策略默认值及可配置上限提高到 128 MiB（134,217,728 字节），所有 Bearer/个人网关协议和媒体解析入口共用该常量，消除之前 API 的 64 MiB 限制。管理台说明、KeeCo Caddy/Nginx 模板和本地 Nginx 的 KeeCo server 同步更新；本地 community server 的继承上限保持原值。

本地 15 项针对性测试通过，真实 API 隔离验收接受 80,000,063 字节请求并拒绝超过 128 MiB 的请求。显式较小策略及 0 的默认回退继续生效。所有测试都使用合成内容，不调用真实模型。

准备发布期间线上已切换为 `keeco:cordis-session-v2-20261012`，故原候选未发布；补丁重新应用到该版本，新的候选为 `keeco:gateway-body-128-v2-20261012` / `independent-execution-2b147e0db424`。源清单验证只修改五个应用文件，另有三个代理模板修改。代理线上变更仅针对 `platform.tlaic.ac.cn` 与 `gateway.internal` 的请求体限制，不修改其他站点。

该版本已上线，容器 healthy、公网 readiness 正常，运行中策略默认值回读为 134,217,728 字节。Caddy 活动 JSON 与自动保存 JSON 均和预期配置一致：两个 KeeCo 入口为 128 MiB，其他站点仍为 32 MiB；`--resume` 启动继续使用自动保存配置。此前在同一候选镜像与独立 Caddy、独立测试数据库内，通过真实 HTTP 完成 80,000,063 字节请求、显式小上限、默认回退及超限 413 验证；schema、附件、测试容器和网络已清理。证据位于 `.local/gateway-body-128-20261012/` 与服务器 `/mnt/deploy/keeco-gateway-body-128-v2-20261012/`。
