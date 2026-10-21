# 企业连接与管理员授权：隔离验收与第二阶段

2026-10-19。依据已确认的 UX，落地企业模型权限闭环。实现保存在当前工作区，未发布生产。

## 已实现

- 企业管理 → 企业集成：分为「成员与权限」「登录与连接」。权限列表支持搜索、分配和撤销；表单放入共享 Drawer，撤销使用共享 Modal。仅选择成员／团队／全企业及模型，不再要求选择客户端、设置授权期限或执行草稿／校验／启用步骤。
- 登录与连接沿用现有渠道绑定和邮箱域配置，展示可复制的当前服务地址，说明私有部署的网络要求。
- 用户端只连接账号、确认设备、查看可用企业资源。设备码仍使用原有 16 位输入、生成、inspect、approve、轮询、取消、过期和撤销链路；没有新增设备码协议。
- 企业模型权限来自现有 `model_grants`。API 与执行 worker 每次调用都检查身份凭据、实时企业成员关系及授权。直接成员授权独立生效；团队模型池继承最近配置层，没有配置时使用全企业授权池。
- 撤销一项授权后，后续调用按剩余有效来源重新判断；不承诺中止已经开始的请求。断开设备只撤销该设备连接，不删除企业授权、个人账号和本地资料。
- 修正成员、模型和授权 DTO 中缺失的企业归属字段，统一前端 active/revoked 与 enabled/disabled 的映射，避免空列表和漏显示授权。成员列表不再静默截断为前 100 人。
- 旧按端同意实现退役，接口返回 410，旧页面重定向到连接页。历史数据库表保留，不把用户同意自动转换为管理员授权。

## 隔离验证

使用 `.local/test-database.yaml` 指定的独立测试数据库。每次创建随机临时 schema；本地侧使用临时 SQLite、附件目录、独立 cookie 与宿主密钥。服务及测试目录在 afterAll/finally 关闭、清理；截图保存在 `.local/enterprise-access-acceptance`。没有向日常数据库写入验收实体。

| 检查 | 结果 |
| --- | --- |
| `npm run build:server` | 通过 |
| `npm run build:client` | 通过；依赖 eval / 大包体警告保留 |
| `KEECO_ENTERPRISE_BROWSER=1 npx vitest run tests/enterprise-access-isolated.pg.test.ts` | 8 项通过，含权限闭环及异常恢复两组实际浏览器流程 |
| `tests/account-device-connection.pg.test.ts`、`tests/personal-local-device-authorization.test.ts`、`tests/api-model-catalog.test.ts` | 合计 37 项通过 |
| 模型目录、SQLite、目录默认值、账号偏好与历史迁移的 6 个测试文件 | 合计 60 项通过 |
| 上述后端／存储／浏览器最终同轮执行 | **10 个文件、105 项通过，无跳过或未处理错误** |
| 设备确认、设备连接弹窗、账号连接、资源卡片、连接分区、企业配置、权限表单的 7 个前端测试文件 | **23 项通过** |
| `tsc -p tsconfig.tools.json --noEmit`、改动文件 ESLint、Prettier、diff 空白检查 | 通过 |

闭环证据包括：无授权时 Web／桌面均不能调用；管理员授权后无需二次同意即可调用；新 Web 会话沿用同一权限；撤销后两端拒绝且上游没有收到调用；跨账号访问拒绝；成员停用／退出、企业停用即时限制资源；团队继承及重叠授权；设备撤销不删除成员授权；旧同意记录不授予资源；个人模型保持可见，个人账号记录不变。

浏览器验收覆盖真实管理会话分配权限、已连接桌面读取资源、取消撤销、确认撤销后刷新为空、旧页面跳转、390px 无横向溢出。表单失败重试、取消不提交和读取失败不伪装成空列表由前端测试覆盖。

## 页面证据

- [管理端授权列表](../../.local/enterprise-access-acceptance/admin-permissions.png)
- [分配权限抽屉](../../.local/enterprise-access-acceptance/admin-assign.png)
- [撤销确认](../../.local/enterprise-access-acceptance/admin-revoke.png)
- [桌面企业资源](../../.local/enterprise-access-acceptance/desktop-resources.png)
- [移动宽度](../../.local/enterprise-access-acceptance/admin-mobile.png)

## 原有 19 项失败：已排查修复

在基线提交 `5410ea8b` 的目录服务与 resolver 上对照执行原测试，和当前代码得到完全相同的 19 个失败用例。使用独立包副本加载基线实现，未切换日常工作区或运行配置。修正测试后，当前与基线实现均为 **38/38 通过**；未修改生产偏好保存逻辑来迁就旧断言。

- 18 项 PostgreSQL 用例被 beforeEach 清理阻断。迁移 `0260` 增加的 `model_catalog_defaults` 外键未纳入旧 TRUNCATE 清单；现在显式列入，所有清理表都限定为本轮临时 schema，不使用 TRUNCATE CASCADE。
- 1 项内存用例仍期待默认模型名称为 null。已存在的实现从授权目录解析名称，并将偏好保存为个人设置；更新断言，同时检查客户端伪造名称不能覆盖目录名称、其他用户不受影响、个人选择不修改企业目录默认值，以及 auto 清除名称。
- 清理恢复后发现 PostgreSQL 夹具缺少统一账号与成员关联。现在用后端 `newEntityId()` 分配测试主体，显式建立账号、成员和关联，清理账号级偏好；没有绕过账号校验。
- 扩大检查发现历史迁移测试用最新版应用启动停在 `0253` 的历史 schema，缺少后续委托表。改为通过账号／模型端口准备历史数据，完整迁移后才启动应用，并补齐独立测试连接的事务时限。迁移前后原始记录、会话模型绑定和只读约束的断言保留。

修复后第一阶段相关完整隔离回归 **10 个文件、104 项通过**，前端 **6 个文件、15 项通过**，含真实 Chromium。范围为本次企业连接、设备授权、模型目录／默认值及其 PostgreSQL／SQLite 依赖；不是仓库全量测试声明。

对照证据：[回归比较](../../.local/enterprise-access-acceptance/model-catalog-regression-comparison.json)、[第一阶段完整回归日志](../../.local/enterprise-access-acceptance/phase1-full-regression.log)。历史实现来源：默认名称与个人偏好收敛为 `8f5ef9bb`，目录默认外键为 `43a3d7ec`／`2bc62f36`，均早于本轮工作区改动。

## 第二阶段：已确认流程的异常体验

用户明确选择网络不可达、账号不一致、设备码过期和重试：

- 发起失败保留企业地址并提示网络／VPN；轮询失败保留挑战，重新核验沿用原设备码。
- 服务端确认过期或结束后隐藏旧设备码、打开与复制入口，单击重新生成调用原宿主 start 流程；宿主仍负责取消旧挑战及生成新挑战。
- Web 确认遇到账号变化、授权失效或会话失效时清除旧核验结果；保留输入，必须重新核验并再次明确确认。编辑授权码清除旧错误，不自动提交。
- 取消失败保持可见和可重试，不误报取消或连接成功。未引入账号认领、数据迁移、客户端二次资源同意或新的设备码协议。

浏览器通过显式传输故障注入、真实数据库挑战到期及 Web 会话 cookie 账号变化验证恢复，成功请求均发往本轮隔离服务。连接完成后仍不能使用未获管理员授权的模型。

页面证据：[网络重试](../../.local/enterprise-access-acceptance/device-network-retry.png)、[设备码过期](../../.local/enterprise-access-acceptance/device-expired.png)、[账号变化](../../.local/enterprise-access-acceptance/device-account-changed.png)。

390px 窄屏也完成实际截图与无横向溢出验证：[过期提示](../../.local/enterprise-access-acceptance/device-expired-mobile.png)、[重新核验](../../.local/enterprise-access-acceptance/device-account-changed-mobile.png)。第二阶段完成后重新构建并执行全部上述相关验收：后端 105、前端 23 项全部通过；fixture teardown 正常结束。完整证据：[后端与浏览器日志](../../.local/enterprise-access-acceptance/final-regression.log)、[前端日志](../../.local/enterprise-access-acceptance/final-ui.log)。依赖 eval／包体、Fastify 弃用及 jsdom 样式能力警告仍存在，不属于测试失败。

## 运行与范围

- 核验 4310 API 和 5173 Vite 的工作目录均位于当前 KeeCo 工作区；8080 返回 `local-default`，并提供包含本轮权限列表和保存授权文案的最新 TSX 模块。
- `/ux/enterprise-access` 仍为原有独立交互原型，返回 200。实际功能在企业管理页及用户连接页；日常个人 SQLite 不创建演示企业。
- 无企业显式授权的企业模型默认拒绝；真实企业部署前须核对已有 `model_grants`，不能依赖已退役的按端同意记录。
- 本阶段围绕企业模型。既有智能体目录和 AgentGrant 没有另建授权机制；本地 default 认领、个人数据迁移、CLI 扩展不在本轮实现范围。
