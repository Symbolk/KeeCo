# P25a：最新规范档案、样本与可执行校验

请实际交付文件和可运行校验，不只输出设计。用户授权外部工具编码，Codex 负责集成/架构审查。先读 AGENTS.md、README.md、docs/architecture.md、docs/plans/2026-09-19-protocol-baseline-review.md 和 migration-dispatch。针对已有审查读对应源码，避免无边界遍历全部仓库。前端不改，官方 Cordis 是唯一装配底座。

## 文件锁

仅允许新建/修改：

- docs/migration/protocol-standards.md
- docs/migration/protocol-support-matrix.md
- docs/verification/P25a.md
- tests/fixtures/protocols/ 下新规范样本、schema 和来源锁定清单
- scripts/protocols/ 下本任务校验脚本
- tests/protocol-snapshots.test.ts

其他工具正在改 E01 执行链、C01 API 覆盖/依赖守卫、D01 deploy；不改其文件。禁止改 apps、业务 packages、migrations、根 package/lock/tsconfig、现有前端及其他计划。需要依赖或接根 scripts 时在 P25a 报告给具体建议，由集成人处理。不创建自有通用协议 runtime 或 DI。

## 交付

1. 官方规范档案：A2A 1.0.0（wire 1.0）、Agent Plugins 1.0.0、ACP stable v1、MCP 2026-07-28。MCP 2025-11-25 单列兼容；ACP v2 单列 Draft，不能和 MCP SDK v2 stable 混淆。优先沿协议审查中固定官方链接/tag 核验，不用第三方文章决定规范。
2. 记录固定来源 URL/tag/commit、采集日期、schema 字节 sha256、许可来源/适用范围、SDK 精确版本及 npm integrity。仅留运行测试需要的规范机器文件/样本，不复制整个文档站或大段网页正文；下载不执行。清单让别人能校验当前文件而不是只相信表格。
3. 支持矩阵维度为版本×角色×transport×feature；区分未实现、已解析、SDK 回环、独立对端互操作。静态档案绝不冒充实际生产协议支持。记录入站主体、出站安装/连接授权、本地 call/attempt/generation 与外部标识映射；不是每个协议都有 session。
4. 正反样本及可执行校验：Agent Plugins 清单 required schema/未知字段处理、固定发现位置、路径越界和准入分离；ACP v1 初始化/会话多轮/取消与权限；A2A 1.0 wire 角色/发现/任务；MCP modern/legacy 元数据、请求头一致性、MRTR、错误/取消。只声称脚本实际校验的范围，不让示例 JSON 的存在代表全部规范合格。
5. MCP 现代HTTP无旧session/GET-SSE/Last-Event-ID语义；断流取消对应协议请求，不能改变原Web观察断线不取消Run。副作用未知时不因新JSON-RPC id而重执行；MRTR 关联主体/轮次/调用且有界。client@2.0.0 默认 legacy，显式 pin 新版；auto stdio sibling 也须受隔离/资源所有权约束。以上列入适配任务和测试场景，静态校验不能证明运行行为。
6. 使用已安装 Node 内建能力及适用验证库完成脚本，检查锁定清单重复/摘要不匹配/路径越界/必需文件缺失，输出不含秘密的明确失败。定向测试通过临时 fixture 篡改证明校验确实会拒绝。无需触碰根 scripts，交直接命令。

可以在独立临时目录用精确官方 SDK 做不调用模型、不访问 PG、不读密钥的解析/本地回环探针；若安装依赖，用官方 npm 固定版本及禁用安装脚本，不改本仓 node_modules/lock。不执行插件包脚本或外部 Agent。不运行全仓 Vitest/check/format，不使用共享测试库。

Node24 位于 /Users/zhpeng/.nvm/versions/node/v24.18.0/bin。仓库无 HEAD、全部 untracked，禁止 reset/clean/commit。交付 P25a 报告含精确命令/结果、实际支持和残留。P25b—e 生产适配与独立互操作继续待办，不写成整个 P25 完成。
