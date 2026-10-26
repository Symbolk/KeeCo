# 灵玑社区 Skill Hub 接入

日期：2026-10-24。工作区实现与隔离联调完成；未部署线上服务或发布安装包。

## 用户路径

- 应用商店 → 技能 → 发现：由后端携带执行宿主的 OS 和客户端类型检索灵玑社区，在社区数据库分页前排除本地已安装项。搜索、页码、来源保留在 URL。
- 详情 → 选择版本 → 获取 → 预检 → 确认安装 → 使用。预检包含原始 SKILL.md、附件及完整性和兼容性结果；换技能或版本后旧预检失效。
- 已安装 → 检查更新 / 版本 / 卸载。更新复用本地 Skill ID、创建不可变 revision；已启动任务保持原绑定。卸载归档 Skill 并保留历史，发现列表重新可见；本地优化产生新 revision 不会使安装记录消失。
- 技能目录或详情 → 发布到社区：选择自己的本地技能、填写社区个人 Token、版本和适配范围，先预览，再显式公开提交。Token 只用于当次服务端调用，不写数据库、浏览器持久存储或资源包。字段错误或网络失败保留表单；成功及关闭时清空 Token。入口可跳转社区 Token 管理页。
- 社区 Token 验证得到的用户 ID 决定归属：自己的源技能发布新版本；他人的源技能发布新 Skill 并记录 fork 来源。首次新建、fork、自有更新均携带幂等键；本地映射按统一账号、社区用户及来源隔离。重复提交不增加 fork 数，后续版本复用 fork 的社区 UUID。脱离导入来源另行创建的技能可手动指定源技能和版本。
- 原生智能体工具 `skill-hub.search` 使用真实 MCP 查询，操作系统由宿主提供，不能由模型伪造。`skill-hub.request_install` 仅准备预检和人工审阅链接，不暴露确认安装工具；人确认后可直接使用，链接保留发起会话。返回会话只选择技能，不自动提交消息；下一次运行仍走正常技能绑定及权限校验，不改写正在执行的任务。

## 转换与数据边界

- `hub-converter.ts` 统一社区 locale map/envelope、标签翻译、兼容声明与 SemVer 比较。slug、远端 UUID、本地 Skill UUID 和 revision UUID 各自保留职责，不互相替代。
- 中英文固定界面、失败提示及预检结果可切换；资源展示保留社区提供的所有语言，逐字段回退。语言切换不翻译执行指令。
- 社区 archive 目录名与原始 SKILL.md 的标准 name 分别验证；fork 后目录名变化不要求重写原包。下载核验原始摘要、版本、路径、大小和 ZIP 内容，安装原始正文及附件。
- 导出读取选定的本地不可变 revision，校验附件摘要及大小，保留正文和附件字节；发布时生成新的 frontmatter 版本/名称/展示翻译。导出后的摘要与原始导入摘要分别记录，不冒充同一份包。
- SQLite 保存获取回执和发布映射；在线 PostgreSQL 对应新增 `0309_skill_hub_contributions.sql`。所有新 KeeCo 实体 ID 由后端 `newEntityId()` 分配。
- 默认公共来源为 `https://linkee.ac.cn`，发布来源为 `https://admin.linkee.ac.cn`。自定义来源须单独配置 `publishOrigin`；显式空 sources 仍可禁用接入。公共读取不使用个人发布 Token；发布不跟随跳转，不自动重试外部写入。
- OS 指实际执行宿主，而非浏览器 UA。本机 SQLite 宿主为 desktop，在线服务为 web；转换器识别 darwin/win32/linux/android/ios 与 desktop/web/mobile，不表示所有平台安装包已验收。未知适配项不冒充兼容；显式不兼容的版本拒绝安装。

## 社区协作

已通过用户授权的社区会话提交并跟进需求。社区实现包括标准 i18n 和兼容字段、版本元数据快照、精确分页筛选、个人 Token 管理及运营撤销、审核、fork 去重和 MCP 查询。

契约见相邻仓库 `../community/docs/integrations/keeco-skill-hub-v1.md`，社区验收见 `../community/docs/reviews/2026-10-24-skill-hub-verification.md`。社区记录 Go 测试、前后端构建及 854 次请求检查通过，并完成公开详情、多语言发布、Token 管理和窄屏浏览器验证。

## 验收与限制

- KeeCo 6 组后端测试共 117 项通过，覆盖获取、下载安全、传输、路由、SQLite 重启、更新/重装、附件导出、账号隔离、原生工具无确认权限及会话回链。
- SkillsHubPage 与 MarketSkillDetailPage 共 36 项前端测试通过；覆盖中英文资源和错误切换、导航状态、预检失效、卸载记录隐藏、缺失资源明确不可用，以及本地优化后仍可管理来源安装。
- `tsc -b apps/api`、客户端类型检查、相关服务文件 ESLint 和架构边界检查通过。磁盘不足曾造成构建输出失败，清理可再生成的 Go 编译缓存后已强制重建成功。
- 全仓库 `tsconfig.tools.json` 检查存在其他工作区测试的类型错误，例如旧 `{zh: ...}` 资产字段和旧构造接口；本次 Skill Hub 测试未报类型错误。未宣称全仓库 `npm run check` 通过，未向共享业务库运行测试。
- `scripts/acceptance/community-skills.mjs` 使用真实社区 Go 服务和临时 PostgreSQL、KeeCo 临时 SQLite/附件/cookie/内存宿主密钥。真实 MCP initialize/list/call、浏览器安装更新卸载、Token 发布/fork 幂等、未审核不可见、390px 发布提交、错误恢复、成功清空 Token 均通过；无页面异常。两个项目本轮临时服务与数据已清理。
- 证据为 `.local/community-skills-acceptance/report.json`、`publish-mobile.png`、`installed-mobile.png`。该联调用测试专属传输将配置好的 HTTPS 域名映射到临时本机服务，未放宽生产 HTTPS/DNS/SSRF 约束。
- 本轮没有调用真实模型来衡量自主选 Skill 的任务质量，没有验收 Windows/Android/iOS 安装版，没有执行 KeeCo PostgreSQL 0309 或社区 038 到日常/线上库。上线须按现有发布流程执行对应迁移并部署两端，提交成功只表示进入社区审核，不表示已经公开。
