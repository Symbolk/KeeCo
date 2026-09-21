# P25d：标准包持久安装链交付

2026-09-19。编码窗口：imports / plugin-platform、新 standard-plugin-import 薄 API、三份安装测试；未修改 E01 skills/artifacts、app.ts、历史迁移、依赖元数据、前端。没有执行 PG、全仓 check、生产配置读取、提交或发布。

## 实际实现

- `imports/standard/supply.ts` 从已验收 parser/真实目录 reader 结果复制不可变字节，提供 `toStandardPackageSupply`。原格式 handoff 不变；标准旧 handoff 的 `registration:null` 表示不能交给旧 SemVer 注册器，新增 `standardSupply` 直接供新的实际注册链使用；不是安装占位符。
- `StandardPluginService.importPackage` 实际调用 ArtifactService.put，逐文件验证同租户 ID、available、digest、字节数，持久化上传检查点；最终事务同时写原 plugin_packages、标准 revision、组件、资产映射、导入 job 与审计。目录清单亦保留。运行不重开原目录。
- 源 `originalVersion` 可空或非 SemVer，完整源 manifest 单独保留。原表 version 使用显式 `content:sha256:…` 内部内容身份；旧注册器仍保留原 SemVer 校验，保留的 `agent-plugins` namespace 禁止走旧注册/安装/启停路径绕过标准组件生命周期。
- 相同内容跨投递复用 revision，完成投递重放仍复验资产；同幂等键变更内容拒绝。同 key 新内容必须显式提交已审阅 `expectedHeadDigest`。安装重放稳定，同 scope 已安装其他修订必须显式 upgrade。
- 默认安装 disabled，所有导入包 untrusted。当前主体授权、资产和控制版本复验后才能进入外部 owner 激活；配置缺失立即失败，不以状态变化模拟执行成功。
- 原 plugin_installations 与 companion control 共用事务/CAS。持久 acquisition key 在外部调用前写入；晚到 acquire 由 owner 必须执行的 fence 契约隔离。失败保留实际待清理意图；restart/recover 使用同一 key 清理，不用进程内 handle 判断资源是否存在。
- 禁用/升级/撤销先阻止新调用，再等待 owner 确认释放。关闭失败标记 release_failed/failed，保留旧 package 绑定与未释放记录，不写 disabled/tombstoned。重试 recover 真正确认后收敛；升级明确目标完成后仍 disabled，不自动启用新修订。旧修订与审计保留。
- `authorizeComponent` 是执行消费者逐次调用的当前主体/安装版本/控制版本/组件/资产栅栏。它不是长期授权票据。资源 owner 必须在实际使用点实施 fence，不能保存第一次返回后永远跳过重验。
- 上传失败或最后提交失败仅留下不可执行、可重试 job 与已上传资产；固定每个 job/path 的 Artifact 幂等键恢复。不会为补偿删除共享或其他租户制品；失败 job 的未引用字节保留待后续显式清理，不宣称已完成 GC。

## 持久化与生产组合

`InMemoryPluginPlatformStore` 的克隆/同步提交供领域测试；`PgPluginPlatformStore.transactStandard` 使用原 pool/search_path，一次短事务锁定该租户 companion 行，CAS 更新旧安装表并提交 companion。外部字节上传与 owner 调用不持有数据库事务。不同租户分开锁；当前实现每次载入该租户标准记录/审计 JSON 快照，尚未针对很长历史做增量查询优化。

候选迁移：`docs/verification/P25d-install-schema.sql`，由 root 分配编号并应用，不能把候选文件落盘视作数据库已迁移。依赖 0012；新增原表 id/tenant 唯一索引、revisions/controls 到原表的复合租户外键，以及导入幂等、内容身份、修订序号唯一索引。资产以同一 revision JSON 内的明确 Artifact ID/digest/size 映射持久保存，事务写入前与每次使用前走 Artifact 服务验证；没有越权改变 Artifact 业务表。

生产接点为 `registerStandardPluginRoutes(app, { service, resolveActor })`：由 bootstrap 注入 `StandardPluginService(new PgPluginPlatformStore(pool), {artifacts, authority, owners})`。服务 durability 不是 postgres 时返回 503；无已认证主体返回 401。严格 body schema 不接收 actor/tenant/trust/permissions/root，文件只接受有资源界限的规范 base64 副本。请求内存副本是此入口的独占 staging；真实目录入口应先用 `readAgentPluginDirectory` 再转 supply，不能传目录字符串绕开 reader。

新增路线：

- `POST /api/v1/standard-plugins/imports`
- `POST /api/v1/standard-plugins/installations`
- `GET /api/v1/standard-plugins/installations/:id`
- `POST /api/v1/standard-plugins/installations/:id/{enable,disable,upgrade,revoke,recover}`

此文件未注册进 app.ts（不在窗口）；尚无现有前端页面消费这些新接口，因此未宣称原前端安装闭环已完成。

## 精确跨域接点与限制

公开 `StandardResourceOwner`：

```ts
acquire(context: StandardResourceContext): Promise<{ resourceId: string; acquisitionKey: string }>;
release(context: StandardResourceContext): Promise<void>;
```

context 包含 actor、installationId、packageId、revisionDigest、controlVersion、持久 acquisitionKey、组件 descriptor、实际 Artifact 绑定。owner 必须在 API 进程外执行不受信 MCP，或经技能发布授权服务处理技能；按 acquisitionKey 幂等，并让 release 确认真实释放且禁止同 key 的迟到 acquire。它不能用 Monitor 标记代替关闭。

当前 SkillService 的 `createSkill/publishRevision/revokeRevision` 没有安装 controlVersion/acquisitionKey 的原子绑定与 late-publish fence，直接串这三个调用会重新引入撤销竞态，因此没有伪造该适配。需技能原 owner 提供符合上述契约的发布/撤销适配；MCP 外部 owner 同样需要独立提供。当前实际可用链为 **标准发现 → 不可变字节上传 → 持久注册/组件绑定 → 幂等禁用安装/显式升级/撤销**。外部激活是明确授权端口，测试以具有真实关闭行为的 owner 验证平台对端契约，未宣称已有生产 MCP、ACP 或 A2A 完整互操作。

## 验证

全部使用 Node v24.18.0：`PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH`。

- `npx tsc -b packages/plugin-platform packages/imports`：0。
- `npx tsc --noEmit --target ES2023 --module ESNext --moduleResolution Bundler --strict --exactOptionalPropertyTypes --skipLibCheck --esModuleInterop apps/api/src/standard-plugin-import.ts tests/agent-plugins-install.test.ts tests/agent-plugins-install-api.test.ts tests/agent-plugins-install-pg.test.ts`：0。
- `npx eslint packages/plugin-platform/src packages/imports/src apps/api/src/standard-plugin-import.ts tests/agent-plugins-install.test.ts tests/agent-plugins-install-api.test.ts tests/agent-plugins-install-pg.test.ts`：0。
- `npx vitest run tests/agent-plugins-install.test.ts tests/agent-plugins-install-api.test.ts tests/agent-plugins-format.test.ts tests/agent-skills-standard.test.ts tests/agent-plugins-package-reader.test.ts tests/imports.test.ts tests/imports-formats.test.ts`：86/86，退出 0；原 71 项保持。新领域 12 项、薄 API 3 项。
- `npx vitest run tests/plugin-platform.test.ts -t 'in-memory|archive entry validation|activation assembly discipline'`：13 通过、8 PG 跳过，退出 0。

新增领域测试真实 ArtifactService，覆盖缺省/非 SemVer、双组件不执行、字节读取比对、跨租户与 ready/digest/size 漂移、完成导入复验、提交失败后重开、半途上传幂等恢复、共享跨租户制品保留、CAS 与升级关闭失败恢复、当前授权撤销、真实 FileHandle 关闭失败和迟到激活栅栏。薄 API 测试的 postgres 标志来自端口 stub，仅证明路由契约，不作为持久化证据。

PG 测试已编写并 strict 类型检查，**本窗口未运行**。root 可独立执行 `P25D_CODEX_PG=1 npx vitest run tests/agent-plugins-install-pg.test.ts`：只建立随机 `p25d_*` 专属 schema，运行真实 0012/0014 与候选迁移、真实 PgArtifactMetaStore，覆盖重建 store/service 后资产绑定、并发 CAS、在真实 companion CHECK 失败后旧安装 UPDATE 回滚，以及跨租户读取拒绝；清理前复查 ownership marker，不 TRUNCATE 共享表。blob 采用显式内存测试适配，因此重开验证针对持久元数据，不冒充跨进程 blob 持久性演练。
