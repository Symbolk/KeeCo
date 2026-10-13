# 账号默认模型与 Collaboration / Matter 迁移收尾

## 完成范围

设置、首页、Session（含交心）以及执行端共用 `model-gateway.resolveDefaultModelIdentifier`。默认值由 `account_model_preferences.account_id` 持有，账号只能通过已验证且有效的成员映射读写自己的偏好。

- `GET/POST /api/self/v1/models/default` 返回已保存选择、当前有效模型、展示名和可用状态。旧 `/runtime/model-preference` 入口保留为同一存储的兼容入口；旧 `collaboration-defaults` 入口退出生产。
- 输入框的 `auto` 明确表示跟随账号默认；手动选择是会话覆盖。首页交接同时保留模型、插件、知识和执行偏好。已启动 Run 的绑定不改写。
- 设置、首页、会话和交心共享账号隔离的查询缓存，保存成功才更新，多标签页广播失效。失败、停用或撤销显示不可用，不静默换模型。
- 个人供应商目录统一。恢复已保存的个人模型时直接读取本地目录，避免先显示 UUID 或丢失模型参数；远端模型发现仍按供应商按需执行。

原问题来自三个独立的默认值来源：浏览器 `collaboration-defaults`、已经随 0203 退役的服务端旧表、执行侧 `model_preferences`。首页到 Session 又只交接了部分偏好，Session 无法继承显式模型。交心问候不传模型时走了另一条后端默认解析。

## 历史保留与边界

- `0254_account_model_preferences.sql` 只新增账号偏好表。按账号权威 owner 的已关联成员恢复：原 personal 偏好优先，其次不可变归档中的旧 collaboration 设置，最后原 tenant 偏好。旧行、原 ID 与迁移来源全部保留；其他企业成员身份的偏好不自动合并。
- 未标明账号归属的浏览器旧模型设置不自动写入账号，旧 localStorage key 保留；其他任务偏好仍可从旧 key 读取。用户可在设置中明确选择账号默认模型。
- `packages/collaboration`、`packages/matter` 的生产包、工作区依赖和遗留构建产物已移除。历史实现放到 `tests/helpers/retired-*`，只用于历史内存契约及迁移种子，边界检查禁止生产反向导入。
- 新 `@keeco/legacy-history` 仅含鉴权后的历史读取。Matter 原表、成员、事件、事实、目标引用和 Session 绑定原位保留；原链接仍可读取。旧编辑视图、客户端写入 hooks/API、旧后端写入口移除或明确返回 410。
- `0255_matter_history_readonly.sql` 对 15 张历史表设置写保护，只允许既有显式账号清除事务中的删除。原始历史不重新编号、不转为新任务。
- 清除了 longtail 中残余的目标解绑 DELETE；目标绑定读取也改为逐事项校验权限，不能按租户读取其他人的记录。
- 旧运行记忆引用通过不可变 `retired_product_records` 和 `session_aliases` 解析。原 reader 对已删除 collaboration 表的查询已退出生产。
- 仍保留的 collaboration 名称包含旧链接/线协议字段、历史迁移与测试，以及文档协同等仍有效的能力。这些不代表恢复旧产品执行权威。

## 验证

- 后端定向测试 102 项通过，覆盖模型 API、历史内存契约、Collaboration 实体退役、历史搜索权限，以及独立 TEST 数据库迁移与 Session/交心执行绑定。
- 前端定向测试 126 项通过；随后补充个人模型恢复无需远端发现的回归，相关 87 项再次通过（包含新增 1 项）。范围包含保存失败保留值、账号隔离、首页交接、只读历史页面和个人供应商。
- 新退役边界相关 4 项通过。后端构建、客户端完整构建与修改范围 lint 通过。
- 独立数据库验收使用随机临时 schema、独立附件目录与 cookie，验证迁移后原 Matter 整行和 Session 绑定逐字段保持相同、旧命令 410、SQL 更新被拒绝；结束删除临时 schema 与附件。
- 浏览器使用 `scripts/acceptance/model-defaults-browser.mjs` 的隔离个人账号：设置由甲切换为乙，首页和交心显示乙，刷新设置仍为乙；首页手动选甲并发送后，Session 保留甲，运行账本的绑定也是甲。脚本只连接本地不可用模拟地址，没有调用真实付费供应商；验收确认模型选择及准入绑定，不声称真实模型生成成功。隔离环境遇到的执行容量失败不被计为成功生成。
- 截图位于 `.local/model-defaults-evidence/settings.png`。

仓库全量检查仍有本次范围外的既有问题：边界检查在 `packages/config/src/plugin-configuration.ts`、`packages/execution-plane/src/project-workspace.ts`、`packages/websearch/src/proxy-policy.ts` 报告环境变量访问；tools 类型检查还存在既有 Cordis/source-dist 及其他类型问题。未放宽检查或覆盖这些工作。

## 日常环境生效状态

当前代码与隔离验证完成，日常共享数据库迁移尚未应用。

本地 `config/local.yaml` 指向 `tlaic-dev.netbird.selfhosted` 的共享 `keeco` schema。已通过正常 CLI 尝试 `db migrate --through 0255`，被 `runtime_owner_present` 拒绝；占锁者是远端 `keeco-test-api-1`。没有终止其数据库连接，也没有绕过运行锁。

已恢复本地 LaunchAgent，仍运行当前工作区 `scripts/dev.ts`，没有切换到发布快照。API readiness 因待迁移返回 503；不能宣称日常入口已经生效。已请求用户确认允许暂停远端测试 API、应用迁移并只保留本地运行。生产环境不涉及。

迁移前已保存 18 张历史/引用表、共 1772 行的计数与摘要到 `.local/model-defaults-retirement-before.json`，只含摘要，不含业务正文。获得确认后应：停止远端测试 API 和本地写进程 → 正常 CLI 迁移 → 对比历史摘要 → 恢复当前工作区启动器 → 验证进程 cwd、8080 Vite 页面源码及真实 API readiness。远端旧版本不能未经验证重新连入新 schema。

末次核验：本地启动器及 API 进程 cwd 均为本工作区；8080 页面、4310 readiness 和实际 `/api/v1/auth/config` 均返回 503（迁移仍待应用），因此尚无可验收的 8080 Vite 页面源码。隔离浏览器服务已关闭，其临时 schema 查询结果为 0，附件目录由退出清理器删除。
