# 生态格式兼容矩阵（P11）

日期：2026-09-18。本文档登记每种生态来源 × 格式版本的**可导入 / 部分支持 / 拒绝**范围及理由。判定全部由 `packages/imports` 静态解析产生（`parseEcosystemBundle`），理由以 `ImportFinding{code, severity, message}` 随导入账本可查询。**静态解析绝不执行导入代码**；`executable` 恒 `false`，执行归 P07 隔离宿主，字节归 P13 制品。

## 判定总则（fail-closed）

1. 任一 `block` finding → **拒绝**，能力全部扣留并附理由；
2. 无 block 但有 `warn` 或能力被丢弃 → **部分支持**；
3. 完全干净 → **可导入**（仍不可执行）；
4. 未知权限 / 宿主 / OS 要求**不自动放行**——未知即 block 或压成 partial。

## DSH — `tlaic.plugin.release/v1`

| 范围                         | 判定     | 理由（finding code）                                                                    |
| ---------------------------- | -------- | --------------------------------------------------------------------------------------- |
| 完整合规 release             | 可导入   | 契约 `harness.<name>.v<n>` → 能力 `dsh.<name>`；sideEffect 保守取 `external-unknown`    |
| 未知 schemaVersion           | 拒绝     | `schema_violation`（仅接受 v1，精确匹配）                                               |
| permissionSummary 未知 token | 拒绝     | `unknown_permission`（已知注册表仅 `memory_read`/`memory_add`，来自旧 spec 示例最小集） |
| artifact/compat 平台不支持   | 拒绝     | `unsupported_platform`（支持 linux/darwin × amd64/arm64）                               |
| hostMin 高于基线 1.0.0       | 拒绝     | `unsupported_host`（基线随 P07 宿主落地复核）                                           |
| contract 形状不符            | 拒绝     | `unknown_contract`                                                                      |
| 依赖声明                     | 可导入   | `dependencies_declared`（info；解析归 P10 安装准入，字段已交接）                        |
| 签名信封                     | 暂不判定 | ed25519 签名验证属 P13 制品链范畴，静态解析不抓取字节                                   |

## SKILL.md 生态包 — SkillHub / ClawHub / skills.sh / SkillsMP / URL

| 范围                                          | 判定     | 理由                                                                                  |
| --------------------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| 合规 frontmatter + 安全伴随文件               | 可导入   | operations 显式声明优先，否则从标题推断，保底 `execute`                               |
| frontmatter 带 compatibility                  | 部分支持 | `compatibility_not_verified`（宿主/OS 要求无法静态验证，不自动放行）                  |
| 伴随 code 文件                                | 部分支持 | `executable_code`（只记元数据，绝不执行）                                             |
| 版本缺省                                      | 可导入   | `version_unspecified`（info；记为 0.0.0）                                             |
| 缺 SKILL.md / 非 UTF-8 / >64KiB               | 拒绝     | `missing_skill_md` / `invalid_utf8` / `instruction_too_large`                         |
| frontmatter YAML 非法/未闭合                  | 拒绝     | `invalid_frontmatter` / `unterminated_frontmatter`                                    |
| 内容含 secret 标记                            | 拒绝     | `secret_like_content`（bearer/api_key=/apikey=/password=/secret=/private_key/RSA 头） |
| 路径穿越 / 绝对路径 / 反斜杠                  | 拒绝     | `path_traversal`                                                                      |
| 敏感文件名（.env/.pem/.key/id_rsa/含 secret） | 拒绝     | `sensitive_filename`                                                                  |
| 资产 >512KiB / >64 个                         | 拒绝     | `asset_too_large` / `too_many_assets`                                                 |
| 上游市场信号（suspicious/malware）            | 拒绝     | 旧 openmarket Review 语义保留，字段在适配层预留                                       |

## MCP server descriptor

| 范围                         | 判定     | 理由                                                               |
| ---------------------------- | -------- | ------------------------------------------------------------------ |
| 远程 https + effect 词汇已知 | 可导入   | tool → 能力 `mcp.<server>.<tool>`；effect `none`/`idempotent` 直映 |
| effect 词汇表外              | 部分支持 | `unrecognized_effect`（归 `external-unknown`）                     |
| 声明环境变量                 | 可导入   | `environment_declared`（info；**只记键名，值永不落账**）           |
| 无 tools                     | 部分支持 | `no_tools`                                                         |
| stdio/command 本地进程传输   | 拒绝     | `local_process_transport`（执行归 P07 隔离宿主）                   |
| 非 https 远程端点 / 无传输   | 拒绝     | `insecure_transport` / `missing_transport`                         |
| 工具重名 / schema 非法       | 拒绝     | `duplicate_tool` / `schema_violation`                              |

## 与 P10 安装准入的交接

`toPluginPackageRegistration(pkg, tenantId)`：`sourceNamespace=market`、`packageKey=归一化名`、`digest=sourceDigest`、`kind ∈ plugin/skill/mcp-server`、**trust 恒 `untrusted`**（生态导入永不进入 API 进程激活，受信 only 来自编译期第一方 allow-list）、manifest 携带 capabilities/findings/assets provenance、dependencies 透传 DSH 声明。rejected 包**绝不**交接（HTTP 422）。

## 如实声明

- 已知权限注册表与宿主基线是旧系统**可观察最小集**，非全量清单；旧代码未给出权限枚举总量。
- 本矩阵不等于"全生态兼容"：每种来源仅覆盖上表列出的格式版本与字段子集；未列出的一律按 fail-closed 拒绝。
