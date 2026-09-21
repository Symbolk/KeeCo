# C01 编码任务：可执行契约账本与边界守卫

负责实际实现，不只给计划。先读 AGENTS、README、architecture、主计划及并行清单 P19、2026-09-19-migration-dispatch。共享目录中其他工具正在改执行链和部署。你仅可改 scripts/check-boundaries.mjs 及专用帮助脚本、tests/boundaries*.test.ts、docs/migration/api-inventory.md 和 api-coverage.json、docs/verification/P19.md。不改业务包/API/前端/manifests/锁文件/tsconfig/其他计划。无 HEAD，禁止 reset/clean/commit。

1. 找到现有 api-inventory 与只读旧源码/原前端基线，建立机器可读逐端点覆盖账本。每项保留来源路径/行或稳定定位、method/path/协议、调用前端、Node 实现定位、行为证据、状态和缺口。明确区分已实现但未验收、部分、明确不支持、待迁移。路由存在、403/404/503 或名称类似均不等于兼容。无法获取原源码的来源明确标记，不造数。动态路径/WS/文件字节等人工待核项不能丢失。修复现有 Markdown 表格内 | 破坏。
2. 增加可重复运行的账本验证器，发现重复键、非法状态、悬空证据/来源、没有说明的遗漏。静态发现与已验收业务分开，禁止以正则端点总数自动关闭迁移。无需修改根 scripts，在报告写直接 node 命令。
3. 强化依赖边界检查，覆盖 apps/packages/src/client/维护工具中适用规则，以及静态 import/export from、side-effect import、动态 import、require 的可解析字面量。优先 TypeScript 已安装 compiler API，别自行维护脆弱源码正则。contracts 浏览器安全、核心不依赖 apps、前端不引 Node/协议 SDK，禁止新增旧 Go/旧后台 RPC 依赖。已有例外需精确基线/注释，不全局豁免。
4. 独立临时 fixture 正反例覆盖动态导入/别名/导出/工具路径，不改真实前端，不为了检查通过忽略已发现违反。根规则若存在历史问题，报告具体证据和负责域，不改不属自己的文件。

使用 Node24 /Users/zhpeng/.nvm/versions/node/v24.18.0/bin。只运行自己内存/临时目录测试、边界脚本和格式检查；不跑全量 Vitest/npm check 或共享 PG，不读真实配置/密钥。完成 docs/verification/P19.md：真实命令结果、覆盖条目口径、已知缺口、未运行门禁。不能声称 P19 整项或迁移完成。
