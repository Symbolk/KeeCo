# 测试环境 zhpeng 账号 UUID v7 修复

2026-10-19，用户明确授权定位截图中的旧 ID，并迁移账号及其引用、保留数据和权限。

## 定位与执行结果

- 来源：`https://testplatform.tlaic.ac.cn`，SSH `tlaic-dev`，数据库 `tongminglaic` / schema `keeco`。运行中 API 的实际配置与数据库查询相互印证。
- 旧账号：`acct:usr_17ca3e65dbd27469c9818966`，展示名 `zhpeng`，`active` / `account`。
- 新账号：`01a152e4-9ebe-7442-93b9-87148c6f0361`，由受信维护脚本调用 `@keeco/ids.newEntityId()` 分配。
- 生产 `keeco.identity_accounts` 未查到该旧 ID；本次未修改生产。
- 原账号行原地迁移，账号总数仍为 100；没有创建新的人、合并账号或改动历史成员 `userId`。其余 95 个旧格式账号不在本次授权对象范围。
- 测试 API 短暂停止后完成最终备份、生成计划和事务迁移，随后以原镜像恢复。HTTPS `/health/ready` 返回 `ready: true`，release 为 `independent-execution-990e78460af3`。

迁移包括：账号凭据、账号会话、登录设备、管理会话、配对邀请、授权请求、成员关系、计费主体、能力设置、项目、记忆、交互资源、个人会话别名、用量及结构化执行身份引用。项目 5 条、用量 1,449 条，均保留；密码哈希、版本、设备密钥哈希、状态、权限、余额、历史成员关系和业务内容未改变。`interaction:` 幂等键内的账号命名空间同步迁移，保持原请求尾部。

迁移前后对 schema 全部 **388 张表**进行逐行 SHA-256 摘要对账：预期变化仅为审核过的账号引用替换，其他数据和行数须完全一致，否则事务回滚。只临时延迟涉及账号/凭据的外键，并在同一事务内恢复其原定义；账号主键保护触发器也在事务内恢复。未使用 `session_replication_role`，未禁用全部触发器。

旧 ID 最终仅保留于 4 处历史材料：`agent_attempts.receipt` 2 行、`agent_calls.input` 52 行、`agent_calls.result` 2 行及 `identity_auth_cutovers.report` 1 行。前 3 者是历史文本，后者是旧迁移证据；实际 JSON 身份字段已更新。跨 schema 只读扫描没有发现其他旧引用。

## 本机连接

Mac Studio 的 `~/.keeco-dev/data/keeco.sqlite3` 中，连接 `01a14f9c-737f-766b-8f60-b5ab425f4af8` 指向同一测试账号。

已将该连接的 `remote_account_id` 更新为新 UUID。保留本地账号 `01a14d6f-e6da-720b-8fb6-a63b504e0721`、设备 `01a15033-fbdf-71da-b5dc-c4319ba8b936`、连接 ID、企业地址、加密设备凭据和全部其他数据。SQLite **107 张表**的完整摘要对账通过，更新仅限该字段，历史审计材料保持原样。日常运行目录和配置未切换。

复查还发现一条有效远端桌面凭据 `01a152db-3637-748c-947e-56f4bd63e372`。用户随后确认截图中的应用运行于另一台 MacBook-Pro。云端归属已随账号迁移，但该机客户端缓存尚未更新；本机当前只有上述一条连接。按用户确认再次尝试已配置的 `mbp` SSH 地址，端口 22 仍拒绝连接，无法直接执行该机维护。

该连接首次登录时间为北京时间 2026-10-19 14:31:00。已生成独立修复工具 `.local/account-id-repair-20261019/修复另一台KeeCo账号引用.command`，使用安装包自带 Node，无需安装 npm 依赖；只接受该设备、该测试地址及旧账号三者同时匹配的唯一连接，先备份再按 107 表同等算法验证数据。已通过语法检查，当前机器运行明确拒绝不匹配设备且无写入；尚未在目标设备执行。

后续用户确认已在 MacBook-Pro 成功运行修复脚本。未通过 SSH 直接读取该机 SQLite，因此该机执行结果的来源为用户确认。15:06:57 的真实设备模型请求已经以新 accountId 进入测试环境用量及供应商调用链路。

### 后续截图：模型调用失败的独立原因

用户随后提供 DeepSeek-Flash 连续失败截图。对测试服务日志和 `request_traces` 只读核验：14:31:15、14:31:24（本次 ID 迁移之前）及 15:06:57（迁移后）的三个请求，均为供应商 `DeepSeek`、上游模型 `deepseek-flash`，返回 **HTTP 401 / provider_http_error / model provider HTTP 401**。最近请求为 `01a152fc-2136-7537-98dc-ae40838ce6c7`。这是上游凭据被拒绝，不是本次 UUID 修复导致的账号或企业授权拒绝；不能通过重绑设备修复供应商密钥。未更改企业模型、供应商凭据或用户选择。现有当日隔离验收记录中，`SophNet / DeepSeek-V4-Flash` 已成功完成真实多轮与文档场景；不能据此承诺其未来持续可用。

## 演练与验证

独立数据库 `keeco_account_id_rehearsal_20261019` 从测试环境私有备份恢复，未对共享业务库写入验收实体；结束已删除该数据库。隔离 SQLite 副本也已删除。

`scripts/acceptance/account-id-repair.mjs` 使用仅存在于副本的合成证明，验证：计划篡改拒绝、运行中写入者拒绝、过期计划拒绝、提交前故障原子回滚、388 表对账、重复执行幂等、同一会话证明和同一设备证明迁移前后可用、企业成员结果一致、无效证明拒绝，以及完整回滚。所有检查通过。原会话/设备秘密未提取、打印或用于登录真实服务。

SQLite 副本验证：来源地址/设备/连接精确匹配、错配拒绝、107 表对账、备份不可覆盖，全部通过。新脚本语法、ESLint、Prettier 检查通过。

## 备份、审计与恢复

- 测试服务器私有目录：`/mnt/user/zhoupeng/keeco-test/private/account-id-repair-20261019/`。
- 最终备份：`before-repair.dump`，权限 0600；`before-repair.sha256` 已复核。
- 计划及执行证据：`final-plan.json`、`final-plan-summary.json`、`final-apply.json`；计划摘要 `1d6283ffcc482e1949fe78dbd51ea2238e14b3ef295a7ad34cc3d92835abed5b`。
- 本机备份：`~/.keeco-dev/backups/account-id-repair-20261019.sqlite3`，权限 0600。
- 工作区核验摘要：`.local/account-id-repair-20261019/final-verification.json`、`local-apply.json`。

维护工具 `scripts/identity/account-id-repair.mjs` 默认以 `plan` 生成私有计划，`apply`/`rollback` 必须使用对应计划。运行时准入锁和全表事务锁拒绝并发写入；数据库、schema、结构或数据摘要不符均拒绝。回滚仅允许数据仍等于计划迁移后状态时执行；服务恢复后已有新写入时，必须先重新盘点，不能覆盖恢复整库备份。

本机恢复只应在核对地址、设备和连接仍匹配后，事务性回改该 `remote_account_id`，并与云端回滚配套；不能用旧 SQLite 全库覆盖恢复后新增的个人数据。
