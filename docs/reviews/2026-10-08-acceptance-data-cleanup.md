# 共享业务库验收数据清理（2026-10-08—09）

## 结果

扫描当前运行配置连接的 KeeCo schema 全部 283 张表，完成两轮事务清理和第三次复扫，共删除 7765 条记录，涉及 114 张表。没有清空整库或按“测试”关键词批量删除真实内容。

| 清理对象                         |    数量 |
| -------------------------------- | ------: |
| 验收智能体                       |      21 |
| 联调工作流                       |      27 |
| 模拟模型 / 模拟供应商            | 19 / 19 |
| 测试用户 / 独立账号              | 36 / 36 |
| 测试空间                         |      19 |
| 测试会话                         |      63 |
| 标准 MCP 测试插件包及安装        | 14 / 14 |
| Flow Package 市场条目            |       1 |
| 测试登录主机                     |       8 |
| 测试网关密钥（含轮换产生的记录） |      30 |
| 测试附件元数据                   |      36 |
| 测试归档行                       |    3096 |

同时删除依赖的版本、草稿、发布、安装、执行、成员、授权、模拟 OAuth、配额和测试渠道死信；两轮均保持外键校验开启，按依赖关系删除。旧产品归档删除使用现有事务级 keeco.purge 通道，没有停用触发器。每轮先生成精确记录清单及指纹，执行时重新核对，发生错误则整轮回滚。

品牌配置从 Batch14 Co、batch14、line1/line2 及测试支持链接恢复为代码中正式的 KeeCo 默认配置。保留默认登录主机和真实登录方式。

保留 96 个非验收用户、37 个模型、4 个真实供应商、28 个正常技能及真实研究会话、文档和计费记录。名称含“测试”“验收”的真实技能以及有实际研究内容的会话没有按字面删除。

最终逐表扫描 batch 加数字，残留仅在 4 张审计表：branding_audit_log 9 条、identity_audit_log 29 条、ops_audit_trail 8 条、tags_audit_log 16 条。这些是配置与安全操作的历史证据，保留供追溯，不是可使用的产品资源。其他 279 张表没有 batch 数字标记。

## 根因与防复发

历史 p19-live-batch 脚本直接写共享开发库；batch3 甚至明确将验收产物长期保留为使用记录。batch14 改写品牌配置，历史运行留下了污染。standard-mcp-live 的撤销安装也没有删除测试账号及插件包，不能视为完整隔离。

41 个旧共享 API 验收入口现已在最早导入处拒绝执行，不提供环境变量绕过。已有独立 schema 验收保留，见 scripts/acceptance/README.md；AGENTS.md 加入测试数据隔离约束。

浏览器复查额外发现已退役的 @keeco/memory/workbench 仍在 apiProfile 注册，已删除该注册项，并加强目录回归断言，避免只检查旧别名而漏掉原始注册 ID。

## 验证

- 使用已登录浏览器打开 localhost:8080：插件列表没有 Flow Package、batch 条目及退役 workbench；智能体页显示“暂无可使用的智能体”。没有用假示例补空列表。
- 未登录窗口显示“使用你的账号继续”；8080 品牌 API 返回正常 KeeCo 配置。
- 8080 HTML 仍含 /@vite/client；API 进程 cwd 是当前 KeeCo 工作区，scripts/dev.ts 继续负责服务，没有切换发布快照。
- acceptance-data-isolation 与 cordis-plugin-catalog.pg 两个测试文件共 8 项通过，后者使用独立测试 schema。
- plugins 包编译和本次修改文件 ESLint 通过。
- 全量 build:server 未通过：其他进行中的工作区改动在 agent-runtime/service.ts 的 null/undefined 和 execution-plane/native-agent-tools.ts 的 MemoryCommandReceipt 返回类型上存在错误。未越界修改这些并行工作；本次插件注册变更已编译并在运行页面核验。

## 恢复与证据

敏感备份与逐行清单保存在受限本地目录 .local/data-cleanup-20261008（目录权限 700、备份及清单权限 600），不提交仓库。附件和轨迹对象字节保留为恢复材料，本次只删除相应业务元数据，不破坏加密主密钥。

- keeco-before.dump：完整 KeeCo schema 备份，pg_restore --list 已成功读取。
- 备份 SHA-256：439566b7338a8dac56fff81128fe5cb619e2c51375d94f0363ad19fc52d9f442
- plan.json、applied.json：第一轮逐行指纹与提交结果。
- residual/plan.json、residual/applied.json：第二轮孤立引用与归档清理结果。
- inventory.json、counts-before.json、counts.json：全表扫描计数。
- clean.mjs、residual/clean.mjs：本次精确清理脚本，默认仅预览；脚本依赖本次清单与备份，不作为启动迁移运行。
- login-after.png、plugins-after.png、agents-after.png：页面验证截图。
- build.log、plugins-build.log、tests.log、lint.log：验证记录。

恢复时应先将备份还原到独立 schema/数据库核对，再按记录清单定向恢复；不要对持续使用的业务库直接执行全库覆盖恢复。
