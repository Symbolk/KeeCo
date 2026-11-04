# 个人供应商默认限流导致创建失败

2026-10-17，生产个人模型接入页创建 DeepSeek 供应商时显示 `Request body failed validation`。

## 生产配置与归属核验

- 从用户已登录的生产个人中心读取权威 accountId，核对数据库中的账号成员映射及页面已有 ZAI 个人供应商，确认唯一归属。
- 在当前生产镜像 `keeco:master-28b572ee` 内调用现有 `ModelCatalogService.createProvider`，按 `own` 范围创建用户授权的真实配置：标识及名称 `deepseek`，地址 `https://api.deepseek.com/anthropic`，RPM/TPM 均为 `null`（不限）。未创建个人模型。
- 实体 ID 由服务调用 `newEntityId()` 生成；凭据通过现有 `ProviderCredentialResolver` 和生产 `SecretsBox` 加密保存。回读确认归属、启用状态和凭据一致，未输出密钥或密文。
- 已从用户生产浏览器页面确认 DeepSeek 出现在个人供应商列表并显示“已启用”。未验证上游模型调用，不将配置启用声明为模型连通性通过。
- 此操作为用户明确要求的真实配置，不是共享库验收；未创建测试账号、测试模型或测试请求记录。未修改已有 ZAI 配置，未重启或切换生产服务。

## 根因和修复

共享 `buildProviderMutation` 将空白/默认限流转换为 `0`，个人中心与管理台均直接提交此值。但后端 `providerCreateSchema` 对 RPM/TPM 要求正整数、`null` 或省略字段。使用当前生产镜像的实际 schema 验证，两个 `0` 字段均返回 `too_small`，请求在创建服务执行前就被拒绝。

共享表单现将“不限”的 `0` 转换为 `null`，正额度保持原语义；创建及更新请求类型同步允许 `null`。更新必须显式提交 `null` 才能清空已有额度，不能仅省略字段。修复覆盖个人中心与管理台，后端仍保留正整数校验。

## 验证与发布状态

- 3 个定向测试文件、31 项测试通过：`EndpointsPage.test.ts`、`CoreModulePage.test.tsx`、`ProvidersPage.test.ts`。回归直接对接后端创建/更新 schema，并覆盖个人供应商默认创建及编辑时清空额度。测试使用内存和 mock，未写入共享数据库。
- `npm run typecheck -w @keeco/client`、4 个改动文件的 ESLint 及 `git diff --check` 通过。
- Prettier 检查仅报告 `shared/api/types.ts` 已有格式问题；已核验 HEAD 原文件同样不通过，未为本次修复重排整个文件。
- 生产配置已生效；代码修复仅在当前开发工作区，尚未提交或发布。后续上线应按 test 验收、合并 master、生产拉取 master 并构建的既有流程执行。
