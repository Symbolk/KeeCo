# 本机后端启动故障修复

用户原话：看看本机后端一直报错的原因，然后处理一下。

范围：定位并修复当前工作区 personal-local 后端反复启动失败；不修改前端，不切换检出/发布快照，不覆盖日常配置、不删除数据或回写迁移版本。无设计图。隔离测试使用临时 SQLite 目录并清理；日常实例只做运行状态与只读 HTTP 核验，不写测试实体。不涉及模型调用。

验收：复现已执行 credential-references v2 的重开失败；兼容已知历史迁移且保留数据/不可变约束；未知版本和校验和不匹配仍拒绝；现有 scripts/dev.ts 启动当前工作区 API，4310 与 8080 实际响应，日志不再重复相同启动故障。

## 诊断

- `.local/keeco-launchd.log`：宿主握手成功，但后端退出 1，反复重试；4310 无监听。
- `~/.keeco-dev/logs/backend.log`：`SqliteAppStoreCredentialReferences.open` 抛出 `sqlite_domain_schema_newer_than_runtime`。
- 只读查询日常 SQLite 的迁移元数据：`app-store-credential-references=2`，没有新 `app-store-credential-identity` 域。
- 当前代码无条件调用旧域 v1，再调用新 identity 域 v1；旧域实际 v2 触发正确的禁止降级保护。
- 已执行 v1/v2 校验和分别为 `67aae193fbbf937bf6279504fd59551ba73a215cf26d87ad221062c382435065`、`9cd2e79a7294c1692c6d584eb448a0e71baf488fb63885ad738d58f6cd8b70db`，与当前基础/identity DDL 完全相同。
- 低磁盘空间是另一个警告（约 63 GB 可用），并非本次退出原因。

进度：诊断完成；待隔离回归、最小兼容修复、实际服务恢复核验。

## 修复与验证

- `SqliteAppStoreCredentialReferences.open` 显式兼容已执行的旧域 v2，以原 DDL 校验和复核后直接使用；新库与旧域 v1 继续使用当前独立 identity 域。没有改动已执行 DDL、迁移历史或通用降级保护。
- 新增 `tests/app-store-credential-legacy-reopen.test.ts`：真实临时 SQLite 关闭重开，校验凭据/迁移历史保持、身份不可变、禁止删除、撤销保持，以及错误校验和与未知 v3 拒绝。测试目录在 finally 中清理。
- RED：新用例修复前 2 失败 / 1 通过，精确复现 `sqlite_domain_schema_newer_than_runtime`，日志 `.local/backend-startup-regression-red.log`。
- GREEN：新增回归与原 identity-upgrade、credential-references 三文件 27/27 通过（含独立 PostgreSQL schema，无跳过），日志 `.local/backend-startup-regression-green.log`。只验证存储和权限逻辑，无模型调用。
- `tsc -b packages/app-store`、目标文件 ESLint、Prettier 和 diff 空白检查通过；现有 dev watcher 全工作区编译报告 0 errors 并自动重启。
- 2026-11-02 08:32 后宿主 `backend_ready`，API PID 57848 监听 4310，cwd 为当前 KeeCo 工作区。4310/8080 `/health/ready` 均 200；8080 `/api/v1/system/local-runtime` 200，返回 personal-local / SQLite 实际运行状态；首页包含 Vite 客户端与 `/app/main.tsx`。
- 保留已有非致命警告：低磁盘空间、废弃 identity.mode 和 Fastify router option。未改动日常配置或清理用户数据，也不将此启动恢复表述为模型或完整产品能力验收。
- 恢复后 30 秒连续四次 8080 健康检查均 200 / ready=true，观察窗口新增错误 0；证据 `.local/backend-startup-recovery.json`。

状态：本次启动故障已修复并核验运行实例恢复；无本次范围内未完成项。其他并行工作区改动保留。
