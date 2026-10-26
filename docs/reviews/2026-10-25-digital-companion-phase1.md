# 数字分身第一阶段：账号配置与准入基础

日期：2026-10-25。对应[完整实施计划](../plans/2026-10-25-digital-companion-implementation.md) P1。

## 已实现

- `packages/contracts/src/companion-settings.ts`：严格版本化配置与写入契约；模型选择、信息来源引用、补拉频率、通知渠道/静默时区、首页 Skill 绑定。默认关闭主动运行，无来源、无通知。
- `packages/h2h/src/settings.ts`：配置 store/运行依赖端口；运行准备检查模型、来源、通知、观察和技能可用性；读取后配置发生变化则拒绝旧版本；暂停不依赖已撤销来源仍可访问。补拉与静默时段是可测试的策略函数，不创建轮询或模型心跳。
- `apps/api/src/companion-settings.ts` 和 `migrations/0313_companion_settings.sql`：SQLite/PG 同一账号配置存储，原子 CAS、损坏记录拒绝、账号级隔离；GET/POST `/api/v1/personal-companion/settings`。账号来自已认证服务端主体，不接受请求指定 accountId，不创建新账号或分身实体。
- 既有 `local-entry.ts` 与 `app.ts` 装配同一配置服务。生产装配明确传入空运行端口，接口返回 `unavailable / companion_runtime_not_connected`；关闭状态可保存配置草案，启用请求返回 503 且不写入。保留 `personalCompanion` 未装配标记，不伪装后台已工作。

## 验证

使用 Node 24.18.0，在本轮全部代码及测试编写完成后集中验证。

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| `tsc -b packages/contracts packages/h2h` | 通过 | 新契约与领域逻辑及依赖 |
| `tsc -b apps/api` | 通过 | 两个现有 API 入口及存储/路由适配 |
| `companion-settings.test.ts` | 10 项通过 | 持久化重开、并发 CAS、账号隔离、输入拒绝、损坏记录、授权失效、暂停竞态、模型拒绝、通知及补拉策略、Skill 版本 |
| `companion-settings-composition.test.ts` | 1 项通过 | 真实本地 SQLite 宿主、cookie 身份、API 保存、宿主重启、同 accountId 恢复 |
| `companion-settings-isolated.pg.test.ts` | 1 项通过 | 独立 TEST schema 完整迁移、PG CAS、真实 API 注册/认证、配置读写 |
| 新 TypeScript 文件 ESLint / Prettier | 通过 | 新契约、领域逻辑、API 和三份测试 |

PG 组合测试初次暴露验收连接未设置有界事务超时；已采用现有 `boundedTestDatabase`，只对该测试连接设置，未修改数据库/角色的全局设置。修正测试清理入口为 `api.app.close()` 后重新通过。

SQLite、附件和 cookie 均为临时独立资源；PG 使用 `.local/test-database.yaml` 的随机临时 schema，结束关闭宿主、删除 schema 与临时目录。没有读取或发送真实办公信息、调用真实模型，也没有向日常共享库写入测试实体。没有修改本地运行配置、发布或提交。

## 未交付与后续

本批是配置和准入基础，不是完整主动智能体。策略端口通过测试端口验证，尚未连接生产模型/感知/通知/Skill 执行消费者；因此没有增加可误认为已生效的设置表单。P2/P3 将消费者与独立设置页面一起接通，P4 完成真实 Skill 首页，P5/P6 完成独立设备同步与执行交接。

没有将配置加入跨设备同步，也没有声称两个独立数据库已共享分身。手机原生持久化、浏览器展示、真实模型质量、安装包和功耗均未验收。

`personal-local` 仍是现有本地入口的实现名称，未新建产品模式。`default` 展示名及现有 accountId 均未改动；后续需收敛业务装配并依据身份归属处理设备加入/旧账号认领，不能按名称合并或直接删除账号。
