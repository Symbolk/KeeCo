# P2 云端使用与管理凭据实施记录

日期：2026-10-18。设计依据：`../plans/2026-10-18-cloud-credential-separation.md`。本批在当前工作区实施，未提交、未发布；仅记录本批验证，不复用其他任务的端云验收数字。

## 已交付

- 新增 0282 管理会话表，以 UUID v7 标识会话，仅保存令牌摘要。旧账号使用登录仍有效；新增管理证明绑定同一 accountId 的确切来源登录、管理成员及密码版本，不授予新企业权限。
- Web 独立管理验证、查询与撤销接口；15 分钟有效期、同源验证、密码再验证和失败限流。使用/管理 cookie 不可互换，另一条同账号登录也不能复用该管理证明。
- 云端身份授权默认使用上限；管理请求还需现有目录授权和资源范围检查。账号/会话/密码/设备/成员/角色变化均在服务端重新校验。响应结束清除管理上下文；长响应到期关闭，每 5 秒检查撤权。
- Web 管理页在验证后挂载，管理成员投影限制在管理子树；个人身份不切换。退出和失效不结束普通使用，也不自动重放失败写操作。应用形态沿用 P1 无管理入口和角色展示的边界。
- 沿用 Web 邀请授权设备的链路，实际验证设备关联同一统一账号、设备封禁后拒绝、设备证明不能访问管理。未迁移本地 default 数据或导入云端数据。
- 旧认证夹具改为真实统一账号注册/登录，在独立 TEST schema 执行；恢复登录失败余量及锁定时间响应。Skill Hub 未配置与缺少参数的分支校验具体业务错误码，未通过放开认证或虚构服务成功消除失败。

## 验证

| 检查                                                               | 结果                                    |
| ------------------------------------------------------------------ | --------------------------------------- |
| 服务端 TypeScript 构建                                             | 通过                                    |
| 客户端 TypeScript                                                  | 通过                                    |
| 本批后端测试定向 TypeScript（含 app-core/resource-actor 模块增强） | 通过                                    |
| 10 个后端套件                                                      | 113 项通过                              |
| 其中旧认证套件                                                     | 13 / 13 通过；P1 记录的 10 项失败已解决 |
| 其中云端凭据与授权隔离                                             | 12 项通过                               |
| 其中长 HTTP/SSE 管理凭据存续检查                                   | 2 项通过，真实回环 HTTP 连接            |
| 10 个客户端套件                                                    | 166 项通过                              |
| 本批定向 ESLint、新增文件格式与改动空白检查                        | 通过                                    |

后端套件：`api-auth`、`management-credentials-isolated.pg`、`management-credential-stream`、`identity-operation-policy`、`identity-authorization`、`identity-authorization-resource`、`auth-product-surface`、`personal-local-operation-surface`、`personal-local-authority-ceiling`、`human-decisions`。

前端套件：`ManagementCredentialBoundary`、`credentialAudience`、`client`、`productSurface`、`routes`、`ManagementAppShell`、`menu`、`ApplicationsWindow`、`WorkspaceSearch`、`DesktopWorkspace`。

新增云端回归使用独立 TEST 数据库中的随机临时 schema、独立附件目录、随机测试密钥与独立 cookie 名称。验证企业模型获授权后可通过使用凭据发现，退出企业后不能发现；个人模型提供方配置仍可创建。并发使用/管理请求不串权限，管理撤销不影响本人使用。账号、成员、tenant_quotas、usage_events、monthly_quotas、monthly_quota_reservations、billing_account_subjects 逐行比较；增补历史月份的成员/账号额度、已用/预留额度和已结算费用归属后，12 项回归再次通过。最终检查本批两类临时 schema 剩余数量为 0。

额外修复两项验证阻碍：资源权限目录的历史数量断言仍为 43/54，与工作区已有 `capability.policy.manage` 不符，更新为 44/55；SQLite human decision 更新结果使用驱动实际提供的 `changes`，替代不存在的 `rowCount`。没有修改这些领域的授权策略或数据。

本地只读核验：4310 API 工作目录为当前 KeeCo 根目录，5173 Vite 工作目录为当前 `src/client`；`scripts/dev.ts` 仍在运行。8080 页面返回 `/@vite/client` 和当前 `main.tsx`，实际 auth-mode 为 `local-default`。未切换检出目录或发布快照，未改本地运行配置。

## 范围与后续

这批完成凭据基础与已登记管理入口，不宣称全量应用测试、浏览器实机验收或所有 Agent 操作目录均已完成。jsdom 伪元素能力提示和 Fastify 弃用提示仍存在，不影响本批通过结果。

管理再验证当前使用统一账号密码；外部登录无密码账号需使用既有个人中心设置密码能力。外部提供方再验证、企业 SSO 升级证明、多副本共享限流以及混合 Agent 编写/企业发布/后台工具的逐操作协议留在后续阶段。现有使用/设备 WebSocket 不接受管理受众，未来管理 WebSocket 需要独立存续授权设计。

本批未修改历史账号主键、额度、用量及费用归属；未做个人充值套餐、P3 本地身份迁移或生产部署。新增表在生产尚未应用。
