# 数据 ID、前端 UUID 与密码学约束

日期：2026-10-08。用户要求已纳入根目录 `AGENTS.md`，适用于后续所有实现与评审。本文记录当前核验范围，不宣称历史数据已全部迁移或移动端已实施。

## 系统规则

- KeeCo 自有数据实体 ID 只能是数据所有者分配的标准 UUID v7；Node 统一入口为 `packages/ids/src/index.ts` 的 `newEntityId()`。前端只消费权威 ID，禁止所有 UUID 生成策略。
- 外部协议 ID、业务别名、内容摘要、请求关联/幂等标记不是实体 ID；需要在数据模型中明确区分，不能用这些字段替代实体主键。身份标识不能承担认证秘密的职责。
- 登录密码使用自适应单向哈希与独立随机盐。优先 Argon2id，成熟实现不可用时考虑 scrypt；现有 PBKDF2-HMAC-SHA256 写入基线不得低于 600,000 次。算法与参数升级应经过运行时支持、内存预算及并发验证，旧记录保留受控验证与升级路径。
- 必须恢复原文的凭据采用成熟认证加密，当前采用 AES-256-GCM；仅作验证的高熵令牌可只保存安全摘要。密钥管理、随机数、nonce、认证标签、轮换和泄露防护都属于验收范围，不能仅以算法名称判定安全。
- 主密钥由受控密钥服务或操作系统密钥库保护；Android Keystore 保存保护密钥，API Key 等字符串由其保护后存储。前端不持有服务端主密钥。

安全依据：[OWASP 密码存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)、[OWASP 加密存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)、[Android Keystore](https://developer.android.com/privacy-and-security/keystore)。参数须随经核验的安全建议演进。

## 本次实现与核验

1. 根 `AGENTS.md` 增加系统硬约束。
2. `MemoryPage.tsx` 的三个 `crypto.randomUUID()` 调用改为现有 `createClientIdempotencyKey('memory')`。该值用于命令去重，记录 ID 仍由后端生成并返回；重试继续复用同一请求标记。
3. `ModelConnectionForm.tsx` 的 UUID 调用改为现有非 UUID 关联工具产生配置别名。服务商与模型记录的 `id` 仍使用后端 UUID v7，别名不充当实体 ID。
4. `scripts/check-boundaries.mjs` 增加 `client-uuid` 检查，检查前端生产依赖闭包中的已知 UUID 生成 API、别名解构、字面量属性访问及 UUID 库导入/重导出，防止移入间接 helper 绕过。测试文件本身不作为生产入口，但被生产代码引用后仍受检查。
5. 为上述检查添加七项回归测试。静态检查不声称能识别任意混淆或任意命名的手写算法，代码评审仍须落实“不得自建 UUID 策略”。

当前密码实现为 PBKDF2-HMAC-SHA256、600,000 次、16 字节随机盐；当前秘密存储为 AES-256-GCM、32 字节密钥、12 字节随机 nonce、16 字节认证标签并支持轮换。本次未改变密文格式、密码格式或历史主外键。

验证结果：

- 前端定向测试：4 文件、23 项通过（记忆、初始化配置、请求标记）。
- 后端/架构测试：62 项通过、1 项失败；新增七项 UUID 边界回归全部通过。唯一失败为全仓边界检查发现 `packages/websearch/src/proxy-policy.ts` 读取 `process.env`，与本次修改无关。
- 单独运行边界检查得到同一配置违规，没有 `client-uuid` 违规；未新增豁免。
- 前端类型检查通过；修改的边界脚本/测试 lint 通过；前端 lint 无错误，保留其他文件四项已有 `any` 警告。
- 修改的已跟踪文件通过 `git diff --check`。

## 尚未声称完成的范围

- 尚未对全部数据库、历史 ID、关联引用和所有后端 ID 写入路径做完整合规盘点或迁移。已有 `scripts/acceptance/uuid-v7-inventory.ts` 可用于数据库只读盘点，不能以统一生成函数的存在推断存量全部合规。
- `packages/secrets` 仍有显式启用的确定性开发密钥兼容路径。规则禁止它保护真实个人/企业数据，但此次没有验证所有部署是否启用它，也没有执行历史密文轮换。
- 尚未把密码写入方案切换为 Argon2id，也未进行新算法的并发资源测试；现有 PBKDF2 基线继续生效。
- 新规则的落盘和前端回归修复不等于上述全量整改完成。历史数据和密钥迁移须单独保留引用完整性、备份和恢复验证。
