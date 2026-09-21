# 服务账号与网关密钥：旧数据 dry-run 字段映射（P01c）

编写日期：2026-09-19（P01c 第二轮，任务卡第 4 项）。

**性质声明**：本文件是对旧仓库 TongminLAIC-AI-Platform 迁移文件与领域代码的**只读研究产物**（`backend/migrations/`、`backend/internal/modules/gateway/`）。编写过程未连接任何数据库、未读取任何真实数据、未复制任何行；文中不含任何真实凭据或样本值。实际导入由 root 在隔离副本上按 `docs/migration/data-mapping.md` 的 S2 网关切片流程执行。

映射目标 schema：`docs/verification/P01c-schema.sql`（候选；编号由 root 分配）。
目标读取/写入实现：`packages/identity/src/service-accounts/pg.ts`、`packages/model-gateway/src/access/{pg,governed-pg}.ts`。

## 0. 旧侧结构演进（迁移文件清单）

| 迁移                                       | 内容                                                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0034_gateway_api_keys.sql                  | `gateway_api_keys` 建表（个人密钥时代：`user_id NOT NULL`、`token_hash UNIQUE`、status 仅 active/revoked）                                                         |
| 0037_identity_governance.sql               | `service_accounts` 建表；`gateway_api_keys` 增加 `service_account_id`（SET NULL）、`scopes jsonb`（字符串数组）、四个 text[] 维度、`rotation_due_at`、`revoked_at` |
| 0038_gateway_api_key_ciphertext.sql        | `token_ciphertext text NOT NULL DEFAULT ''`（AES-256-GCM 恢复密文）                                                                                                |
| 0075_tenant_composite_integrity_expand.sql | 复合租户 FK（user、service_account、owner）+ 代理键 `(tenant_id, id)` 唯一索引 `service_accounts_tenant_id_id_uidx`                                                |
| 0195_identity_tenancy_logical_delete.sql   | 两表加 `deleted`；自然键唯一改为 partial `WHERE NOT deleted`；`token_hash` 唯一同样 partial 化                                                                     |

新侧（P01c-schema.sql）与旧侧同名列一一对应，差异均为前向新增列（revision、purpose/app_kind/hash_scheme/replacement_key_id）与三条刻意分歧（见 §4）。

## 1. service_accounts → identity_service_accounts

| 旧列                                                                            | 新列              | 转换                                                                                                                                                                     |
| ------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                                                                            | `id`              | 原样保留。旧侧 `gen_short_id()` 12 字符，与新侧 CHECK `^[A-Za-z0-9]{12}$` 完全一致；无冲突风险无需换 ID                                                                  |
| `tenant_id`                                                                     | `tenant_id`       | 原样。导入前必须已在 `identity_tenants` 建立同名租户行，否则整行隔离（见 §4.2）                                                                                          |
| `name` / `description`                                                          | 同名              | 原样。唯一性语义由 0195 partial 索引等价承接（新侧 `identity_service_accounts_tenant_name_alive_uq`）                                                                    |
| `owner_user_id`                                                                 | `owner_user_id`   | 原样（含 NULL）。旧侧 0195 后 SET NULL 语义与新侧相同：owner 缺失的行导入后 `readPrincipal` 报 `owner.status='missing'`，机器再验证拒绝（fail-closed），不需要导入期改写 |
| `status`                                                                        | `status`          | 原样（'active'/'disabled' 两值 CHECK 一致）                                                                                                                              |
| `scopes`（jsonb 字符串数组）                                                    | `scopes`（jsonb） | **原样保留**。注意：账号侧的 scopes 保持「字符串数组」形态（与新侧写入一致）；折叠成对象只发生在密钥侧（§2）。空数组=无限制的旧语义不变                                  |
| `endpoint_scope` / `model_scope` / `workspace_scope` / `ip_allowlist`（text[]） | 同名 text[]       | 原样                                                                                                                                                                     |
| （无）                                                                          | `revision`        | **重新基线为 1**。旧库无计数器；导入后第一次受管更新升到 2。消费者语义是「比较变化」而非「比较绝对值」，重基线无害                                                       |
| `deleted`                                                                       | `deleted`         | 原样                                                                                                                                                                     |
| `created_at` / `updated_at`                                                     | 同名              | 原样                                                                                                                                                                     |

索引/约束对应：`idx_service_accounts_tenant_status` → `identity_service_accounts_tenant_status_idx`；`service_accounts_tenant_id_id_uidx` → `identity_service_accounts_tenant_id_id_uq`；0075 三条复合租户 FK 在新侧由 `owner_user_id REFERENCES identity_users ON DELETE SET NULL` 等价承接（新侧 FK 单列 + 写入路径 `INSERT..SELECT` 校验同租户活跃 owner，见 `createAccountSQL` 移植注释）。

## 2. gateway_api_keys（列映射）

| 旧列                                                                                                                         | 新列                     | 转换                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                                                                                         | `id`                     | 原样（12 字符 CHECK 一致）                                                                                                                                                                                                                     |
| `tenant_id`                                                                                                                  | `tenant_id`              | 原样；租户行必须先存在                                                                                                                                                                                                                         |
| `user_id`（NOT NULL）                                                                                                        | `user_id`（可空）        | 原样。绑定服务账号的行在旧侧即携带 owner/铸造人归属，新侧语义相同（归属、绝非运行主体）                                                                                                                                                        |
| `service_account_id`                                                                                                         | `service_account_id`     | 原样。**FK 分歧**：旧侧 ON DELETE SET NULL，新侧 RESTRICT（§4.1）。导入时引用的账号行必须已导入，否则该密钥行隔离                                                                                                                              |
| `name` / `token_preview` / `status` / `expires_at` / `last_used_at` / `revoked_at` / `created_at` / `updated_at` / `deleted` | 同名                     | 原样                                                                                                                                                                                                                                           |
| `purpose` / `app_kind`                                                                                                       | 同名                     | 原样（值域一致：general/coding_agent、api_key/coding_agent）                                                                                                                                                                                   |
| `rotation_due_at`                                                                                                            | `rotation_due_at`        | 原样。导入时已过期的 overlap 窗口保持原值——首次 `revokeDueRotations` 扫描会将这些行收回 revoked（与旧侧 `revokeDueRotationsSQL` 语义一致）                                                                                                     |
| （无）                                                                                                                       | `replacement_key_id`     | **NULL**。旧侧 `markTenantRotationSQL` 只写 `rotation_due_at`，不记录后继链接；前向链接只对切换后由新侧受管 rotate 产生的行存在                                                                                                                |
| `token_hash`                                                                                                                 | `token_hash`             | 原样字节。**配套派生 `hash_scheme`**（见 §3）                                                                                                                                                                                                  |
| `scopes jsonb`（字符串数组）+ `endpoint_scope`/`model_scope`/`workspace_scope`/`ip_allowlist`（text[]）                      | `scopes jsonb`（单对象） | **折叠**：`{"names": scopes数组, "endpoints": endpoint_scope, "models": model_scope, "workspaces": workspace_scope, "ipAllowlist": ip_allowlist}`，**每个键仅在数组非空时出现**（空=无限制的旧语义；新侧 0010 约定）。旧侧四个 text[] 列不迁移 |
| `token_ciphertext`                                                                                                           | （不存在）               | **不迁移**（§4.3）                                                                                                                                                                                                                             |

## 3. 哈希方案派生（hash_scheme 列）

旧侧代码事实（`backend/internal/modules/gateway/integration/cryptosecret/secret.go`、`repository/postgres/apikey.go`）：

- 令牌形态：`sk-tl-` + base64url(32 随机字节)；哈希存储 `token_hash` 单列文本，版本由形态判别（`decodeHash`）：`v2:` 前缀 → 版本 2，否则 hex → 版本 1。
- **v1**：`sha256(token)` 的 **64 位 hex**（`LegacyDigest`；仅验证用，旧侧新写入早已不产）。
- **v2**：`'v2:' + base64.RawStdEncoding(HMAC-SHA256(token, pepper))`，pepper 为独立部署密钥（≥32 字节，明确禁止复用加密钥；`NewIndependentPepper`）。旧侧唯一的新写形态。

派生规则（导入时逐行计算，即 P01c-schema.sql 尾部注释的 CASE）：

```sql
hash_scheme = CASE WHEN token_hash LIKE 'v2:%' THEN 'legacy-hmac-sha256-b64'
                   ELSE 'legacy-sha256-hex' END
```

新侧验证语义（`packages/model-gateway/src/access/{hashing,service}.ts`）：

- 两个 legacy 方案均为**仅验证**：验证通过即 CAS 升级 `token_hash` 到 `sha256-b64url`（本仓库 `lkdg_` 令牌的当前方案）并把 `hash_scheme` 置 CURRENT——与旧侧 `casHashSQL` 升级路径（同时清空 token_ciphertext）行为对齐。
- **pepper 前置条件**：`legacy-hmac-sha256-b64` 行只有在部署配置了旧库同一 pepper（≥32 字节）时才可验证；未配置时这些行**不可达**（验证按 invalid 拒绝）。切换前必须完成 pepper 移交（经手渠道同 `data-mapping.md` §1 的主密钥移交，不入库不入日志）。
- `sha256-b64url` 为无前缀 base64url——与旧 `v2:` 前缀形态无碰撞歧义（判别式互斥）。

## 4. 隔离与分歧理由（导入工具必须遵守）

1. **`service_account_id` FK RESTRICT（旧 SET NULL）**：删除账号绝不能把服务密钥静默降级为个人密钥——那会让机器凭据逃出账号治理边界。导入时若被引用账号行缺失/未导入，**密钥行隔离**（不得改写为 NULL 顶替）。
2. **未知租户 / 未知 owner**：`tenant_id` 在 `identity_tenants` 无对应行的账号与密钥行**整体隔离待裁**，不猜测映射；`owner_user_id` NULL（旧侧 SET NULL 已发生）**按原样导入**——它不是未知值，是「无活跃 owner」的合法事实，导入后由 §4 读端口报 `missing` 并在机器再验证中拒绝，人管治理面仍可见。两类处理不同：前者是未知引用（隔离），后者是已知缺失（导入+拒绝）。
3. **`token_ciphertext` 不迁移**：本系统不存在旧密钥的明文恢复路径。隔离理由：(a) 恢复密文依赖旧部署 AES 主密钥（`security.encryption_key`），引入即引入第二套密钥体系；(b) 新系统对旧密钥只有哈希验证职责，验证通过即升级到当前方案，密文随之永久失效；(c) 旧密钥需要「找回明文」的场景由旧系统下线前的轮换流程解决，不由新系统承接。导入工具丢弃该列且**不得**将其写入任何日志。
4. **revision 重基线 1**：旧库无计数器；见 §1。
5. **`replacement_key_id` 一律 NULL**：旧侧不存在链接语义；长运行交接（§5 轮次语义）只信任切换后由受管 rotate 写入的链接。

## 5. 验收对账要点（供 root 的 S2 切片使用）

- 数量：两表按租户 count 对账（含 deleted=true 分桶）。
- 账号维度抽样：scopes 数组、四个 text[] 原样；owner NULL 行数与旧侧 `owner_user_id IS NULL` 一致。
- 密钥维度抽样：折叠后 `scopes` 对象的每个非空键与旧侧对应数组逐元素一致；`hash_scheme` 判别式与 `token_hash` 前缀逐行一致（`v2:` 计数 = 旧侧同前缀计数）。
- 行为正例：抽若干 v1/v2 旧令牌在隔离环境验证通过并 CAS 升级（v2 需 pepper）；绑定账号行 disabled 后同令牌立刻拒绝。
- 行为负例：无 pepper 时 v2 行验证为 invalid；`rotation_due_at` 已过期的行在首次清扫后转 revoked。

## 6. 待确认项

- 旧库 `token_hash` 是否存在 v1/v2 之外的形态（手工修数残留）：dry-run 时按「未知形态 → 行隔离」处理并在报告登记计数。
- 旧侧个人密钥（`service_account_id IS NULL`）是否全量迁移还是按活跃度裁剪：属 S2 网关切片整体决策，非本文件范围。
- pepper 移交的时点与渠道（切换前必须完成，见 §3）。
