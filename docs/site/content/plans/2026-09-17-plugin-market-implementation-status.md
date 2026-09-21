# 插件市场实现与验收记录

对应设计：[插件市场与 Hub 生态设计](2026-09-16-plugin-market-hub-ecosystem-design.md)。
核验日期：2026-09-17。平台仓库与同级 `community/` 仓库协同修改。

**当前为继续实现中的验收记录，整体目标尚未完成。** 设计中的能力、已有实现和本次通过的测试分别记录，不以接口存在或 mock 测试代替真实部署验收。

2026-09-17 多源搜索补充：`sourceId=all` 并行读取当前租户已开放的 Hub，逐源返回 `ok/unavailable` 状态；单源失败时保留其他结果并给出可重试游标。聚合游标由平台 HMAC 签名，绑定租户、查询、全部登记来源的策略修订和启用状态，以及每个 Hub 的游标；翻页期间策略变化或游标篡改返回 400。每轮按来源 ID 和各 Hub 自身的收录顺序输出，同名不同来源保留独立条目，精确同来源/package/release 在单轮去重。页面默认搜索全部已开放来源，仍可指定单一来源，部分故障有醒目提示。服务、HTTP 和页面回归已补齐。Community Hub 的游标额外固定数据库 `statement_timestamp()`，后续页面按该时间筛选收录和已签名发行，真实 PostgreSQL HTTP 测试证明首屏后新发布的发行与条目不会混入旧分页；新搜索可看见它们。外部其他 Hub 若未实现同等快照契约，或既有条目的可变展示信息发生修改，仍不能宣称跨源的完整数据库快照。

跨类型依赖执行准备补充：递归预检现在为每个已解析依赖分配依赖优先的 `installOrder`，共享子节点只分配一次；顺序和精确修订一起写入不可变 Market 计划，并经批准桥进入 Runtime 发行选择、安装操作和安装控制记录。Runtime 的选择摘要纳入顺序，拒绝重复、缺项或越界步号，旧的无顺序锁仍可读但不能冒充新计划。HTTP 安装预检及前端确认页显示顺序，菱形图、持久队列重启回读、架构守卫和页面测试通过。这仍只是编排所需的有序锁；自动拓扑安装、跨类型部分失败补偿与反向引用保护尚未完成。

多来源本地条目核对补充：`GET /plugin-market/catalog/entry` 在当前租户下按来源命名空间与 package key 精确读取已上架企业条目，未找到返回 `found:false`；相同 key 的另一来源不能命中。市场详情链接现在同时传来源，详情页精确读取该条目，不会错误打开同名其他来源。社区详情独立核对本地条目，显示当前企业目录版本和“查看企业条目”；若社区发行与本地版本不同，只提示在企业条目中申请更新，禁用直接重复引入。服务层跨租户/跨来源、HTTP 参数、React 同名来源及详情导航测试通过。当前精确查找返回目录展示的单个版本，不代表已完成全部历史批准版本和升级工作流。

## 已落实并有回归证据的变更

| 设计条款 | 实现位置 | 本次验证 |
| --- | --- | --- |
| 12，共享契约与组件 | `plugins/sdk/typescript/`、`community/packages/plugin-ui/`、平台 `frontend/vendor/` | contracts 0.1.2 / UI 0.1.4；发布内容为 ESM、声明、schema、CSS；两端固定消费版本，取消跨仓库源码别名与复制类型；两端生产构建通过 |
| 开发者签名 | `backend/cmd/plugin-pack/`、`distribution/pack.go` | 从 PKCS#8 Ed25519 key-file 读取签名密钥，移除命令行短语派生密钥；无 keyId/无密钥组合拒绝；无签名重打包清理旧 sidecar；回归通过 |
| 5、13，完整离线发行与安装来源 | `distribution/bundle.go`、`store.go`、`package_closure.go`、Runtime `BundleSources`、`plugin-pack -package/-objects` | 自包含 ZIP 保存原始 Release、签名与全部被引用对象；流式校验摘要/大小；签名绑定 namespace/publisher；包路径和闭包校验；完整包验收后才发布本地 Release 标记；重新打开存储、登记来源并经原有持久队列写入真实 PostgreSQL 安装记录的用例通过 |
| 4、12，公开声明校验 | `distribution/schema.go`、SDK `src/parse.ts` 与生成校验器 | 完整 release/display schema、重复 JSON key、非法摘要、负制品大小、不完整声明等反例；SDK 两项测试通过 |
| 5、13，社区不可变发行 | Community `capabilityReleaseHttp.ts`、`hub.ts` | 发布者/产品/来源必须匹配；声明保留原始字节并以摘要读取；发布及版本信息在单条 SQL 中提交；撤回保留历史读取；Community 测试通过 |
| 5、13，社区签名包发布与下载 | Community `releaseBundles.ts`、`routes/releaseBundles.ts`、迁移 `010_release_bundles.sql`、`CapabilityReleasePanel.tsx` | 使用平台打包器生成的真实 ZIP；按发布者受信密钥核验签名和全部制品摘要，原 ZIP 持久保存；当前账号、实名及所有权在上传前后核验；发行/版本/下载关联原子发布；真实 PostgreSQL 四路重试、撤权及故障回滚、撤回后的逐字节下载通过 |
| 5，精确交接 | 平台 `integration/community/hub.go`、`service/community.go`、HTTP handler；Community `CapabilityReleasePanel.tsx` | 版本化搜索与游标、配置来源精确读取、禁止跨源重定向；未知来源不可引入；已撤回发行不可作新的社区引入；交接只传来源/发行/摘要，平台重新读取原文 |
| 13、14，安装预检权威 | `service/enterprise_plan.go`、`enterprise.go`、迁移 `0399_plugin_install_plan_authority.sql` | 固定来源、目录修订及准入指纹；拒绝跨产品、未允许版本、预检后下架/准入变更；新版本引入保留企业编辑及历史可用版本；真实临时 PostgreSQL 回读测试通过 |
| 15，计划依赖锁记录 | `domain/enterprise.go`、`service/enterprise.go`、`repository/postgres/enterprise.go`、迁移 `0410_plugin_dependency_lock_entries.sql`、安装预检 HTTP/OpenAPI 与详情页 | 精确跨类型修订、插件准入摘要和目录修订持久写入不可变计划；执行前逐项复核；真实 PostgreSQL 防篡改、race、前端确认弹窗测试通过。安装修订归属与依赖拓扑仍未完成 |
| 15，运行安装归属依赖锁 | Runtime `domain/dependency_lock.go`、`installation_operation.go`、`installation.go`、PostgreSQL 迁移 `0411_plugin_runtime_installation_dependency_locks.sql` | 企业批准的精确锁随发行选择进入持久队列，参与选择/安装计划/安装记录摘要；新 worker 恢复后锁不丢失，安装记录可回读，数据库拒绝更改两处锁。真实 PostgreSQL 恢复与防篡改测试通过；拓扑安装及反向引用仍待完成 |
| 15，递归插件依赖预检 | `pluginmarket/service/enterprise.go`、`enterprise_dependency_graph_test.go` | 必需插件依赖递归进入同一锁，菱形共享节点去重，根/间接循环与精确版本冲突阻断，间接依赖目录变更使原计划失效；定向回归通过。尚未推进依赖的安装操作 |
| 13、14，生产企业准入桥 | `pluginmarket/service/installation_authority.go`、`integration/pluginruntime/installation_authority.go`、Runtime `integration/releasecatalog/enterprise_authority.go` | Runtime 每个步骤从持久命令取得 tenant/actor/scope/acceptedAt，重新检查企业预检、当前范围权限、上架修订、允许版本、准入指纹、依赖锁及签名包原文；准备完成后再次复核；真实 PostgreSQL 用例验证撤权阻止登记、恢复权限后原操作可跨预检过期恢复 |
| 7、14，企业提交进入统一队列 | `pluginmarket/service/installation_queue.go`、`integration/pluginruntime/installation_queue.go`、Runtime `FindByIdempotency` | 企业 HTTP 新提交固定企业 authority 与代码存储；不再同步 ensure，也不再创建企业安装操作；历史操作仅回读兼容；真实 HTTP/PG 用例验证 202 返回时未安装、仅一条原有操作/队列、重复及过期重放保持身份；跨 actor/plan 的幂等重用拒绝 |
| 5、13、14，企业签名包上传与原子引入 | `pluginmarket/transport/http/bundle.go`、`service/bundle_intake.go`、`integration/pluginruntime/bundle_intake.go`、`BundleImportForm.tsx` | 企业管理页和普通市场管理员入口上传二进制包；8 GiB 流式限制、上传前后当前权限复核、临时文件清理；真实 PostgreSQL 八路重复 HTTP 上传仅产生一份发行/准入/请求且目录修订不重复推进；故障注入验证发行、准入、目录及幂等请求事务回滚 |
| 7、14，企业动态激活授权 | `pluginmarket/service/installation_authority.go`、`integration/pluginruntime/activation_authority.go`、Runtime `integration/policy/enterprise_evaluator.go` | 按已安装准入身份固定选择 enterprise-activation；当前 scope/成员/目录/准入/包再次校验；无需逐发行静态 YAML。无外部输入的 remote 包以真实 PostgreSQL HTTP 激活产生唯一租约；重复请求不能换 policy/data authority；跨租户、其他 actor、撤权及已撤销租约拒绝 |
| 6、14，激活等待与发布检查 | `activation_authority.go`、`plugin_market_lifecycle.go`、`integration/deployment/endpoint_health.go` | 缺少配置/凭据/数据/依赖/托管实例权威时持久操作显示 waiting_input，返回可恢复操作句柄，不伪造激活租约；所有端点健康检查后才写 ready Binding，并在检查后重新核验当前授权和租约；MCP initialize/ping、HTTP 登录页/空响应/超量响应反例通过 |
| 6、14，安装配置绑定与调用修订 | `service/activation_configuration.go`、`activation_configuration_projection.go`、`component_loader.go`、`scoped_mcp.go`、`catalog.go` | 按安装句柄读取精确 schema；编译 endpoint 和 MCP 两类 timeout，验证材料摘要和已批准网络边界；租约固定配置来源与修订；租户激活不继承管理员个人设置；组件加载前后、Scoped MCP 及发布复核拒绝配置漂移；目录与调用审查使用同一修订 |
| 5、14，部署存储与范围入口 | `plugins.artifacts` YAML、bootstrap `plugin_bundle_storage.go` / `plugin_installation_authority.go` | 签名包存储与代码根可创建并重开；按 sourceNamespace/publisher 配置公钥，不读取环境变量；生产企业批准注册为固定 authority；预检/提交查询 Identity 当前成员状态和权限；旧租户部署路径拒绝个人/工作空间范围 |
| 6，协议健康 | `integration/mcpclient/probe.go`、`integration/deployment/remote.go` | 使用项目已有官方 SDK，完成 JSON/SSE 初始化和 ping；HTTP 200 的 HTML、协议错误、空初始化均不构成 MCP 健康 |
| 6，托管容器基础生命周期 | `integration/deployment/managed.go`、`oci.go`、通用 runtimecontainer driver | 同一实例可重复 ensure；真实租户参与实例身份；持久化失败实例句柄；清理不重新拉取镜像；限制用户/CPU/内存/PID；显式动态端口；镜像引用必须对应固定摘要；Docker adapter 及 mock 回归通过 |
| 6、7、14，原有队列的托管镜像准备 | Runtime `service/runtime_preparation.go`、`integration/deployment/image_preparation.go`、迁移 `0405_plugin_runtime_image_preparations.sql` | 校验实际容器节点与签名部署描述，缺失镜像时从本地完整包导入；摘要精确区分 archive/manifest/config；当前批准在导入后复核；原操作下不可变回执与单次进度事件；真实 PostgreSQL/arm64 Docker 验证首次安装、撤权拒绝回执、恢复后沿原身份重试；此步骤不启动实例或发放激活租约 |
| 6，托管运行器消费精确部署描述 | `integration/deployment/oci_deployment.go`、`oci.go`、`managed.go` | 绑定镜像准备回执、安装与节点；按声明生成多端口/多组件端点，逐个健康与协议检查，探测后再次检查实例和绑定；生命周期入口校验持久实例句柄的归属；真实签名双组件包经原队列安装后，独立运行器及生产激活两条路径均完成 MCP echo、重复使用和清理 |
| 6、14，托管实例凭证与调用 | `domain/managed_activation.go`、`service/managed_activation.go`、`scoped_mcp.go`、`integration/mcpclient/managed.go` | 实例、节点、准备回执、批准输入及精确组件地址进入策略/投影/租约摘要；加载前后复核实例权威，缺少权威即拒绝；真实 PostgreSQL/Docker 用例已增加生产企业策略与持久实例权威，两个端点均可调用，当前成员撤权及租约撤销拒绝调用；未扩大 manifest 网络权限 |
| 6、7、14，生产托管激活与发布 | `service/managed_instances.go`、`integration/deployment/activation.go`、迁移 `0407_plugin_managed_activation_intents.sql`、`plugin_market_lifecycle.go` | 原激活操作先持久保存不可变创建意图，再启动实例、复核当前批准、保存精确物理凭证及租约；生产 bootstrap 已接线；两个组件写入真实 PostgreSQL Binding/ready 状态；重复激活复用实例，替换/撤销持久退休并删除确切物理容器；普通 Binding 仍要求 HTTPS |
| 6、7、14，激活命令执行权 | `service/activation_execution.go`、PostgreSQL `activation_execution.go`、迁移 `0406_plugin_activation_execution.sql` | 已接入生产 ActivationCommands：同安装串行、30 秒执行租约、10 秒及阶段边界续租、递增 fence、丢失执行权取消准备上下文；阶段 CAS 与激活租约写入在数据库强制执行权；真实 PostgreSQL 并发、恢复、丢失租约取消及多种行锁等待后过期拒绝用例通过 |
| 9、12，社区全部插件详情 | Community `CapabilityDetail.tsx`、`CuratedCapabilityDetail.tsx` | 精选插件也使用共享 ProductDetail；保留介绍、示例、来源及目录状态；真实桌面和 390 px 浏览器截图见下 |
| 5、9，企业目录交互 | `EnterpriseCatalogSurface.tsx` | 目录分页追加、租户切换重置、显式引入、引入成功后禁用重复操作、未知来源禁用引入三项交互测试通过 |
| 6、14，并发部署修订 | `0400_plugin_deployment_compare_and_swap.sql`、企业存储及 service | 全部部署写入使用乐观并发修订；真实 PostgreSQL 12 路竞争只有一个成功；旧观察不能覆盖新隔离；未就绪的独占 claim 也不能被其他 worker 抢走 |
| 7、14，原有安装命令的持久执行 | `pluginruntime/service/installation_execution.go`、PostgreSQL 适配器、迁移 `0401_plugin_installation_execution.sql` | 原有 InstallationCommands 增加异步 Submit；同条 SQL 登记操作与队列；bootstrap 完成权威装配后启动 worker；同步调用也受租约保护；30 秒租约、续租、递增 fence、有限退避重试及过期恢复；步骤写入和最终安装注册均在数据库检查 fence |
| 14，取消、重试和进度 | 原有安装 operations HTTP/API client、迁移 `0401` | 按检查点版本取消/重试；取消在步骤边界生效，已提交安装不能被取消伪装为回滚；检查点与调度状态事件同事务写入，单操作事件序列串行分配；JSON 分页与 SSE/Last-Event-ID 读取同一序列；查询与控制校验用户/工作区范围 |
| 架构边界 | `backend/internal/architecture/` | 完整架构测试通过；未扩充测试专用生产符号清单，未豁免新增跨实现包依赖 |

本地版本化 `.tgz` 是可独立构建的固定制品；尚未发布到外部 registry。共享 UI 不包含 React runtime，两边采用 React/ReactDOM 19.2.7。

## 浏览器证据

- [Community 桌面插件详情](evidence/plugin-market-2026-09-17/community-detail-desktop.png)
- [Community 窄屏插件详情](evidence/plugin-market-2026-09-17/community-detail-narrow.png)
- [Community 窄屏 MCP 筛选](evidence/plugin-market-2026-09-17/community-catalog-narrow.png)；插件筛选只显示 HTTP/MCP，选择 MCP 后 URL 和结果同步，弹层正常关闭。
- 签名包发布组件在 Community `frontend/tests/release-bundle-preview.html` 的隔离浏览器夹具中验证：选择实际打包器的 JSON/ZIP、原始文件请求形状、发布状态、成功后清空文件选择、交接链接和 Tab 焦点；390 px 文档无横向溢出。截图在相邻 Community `docs/reviews/2026-09-17-bundles/`。此夹具使用模拟 API，不向开发数据库发布测试数据；后端上传另由真实 HTTP/PostgreSQL 测试验证。
- 在真实 `127.0.0.1:5175/marketplace/capabilities/9` 验证。窄屏 `innerWidth=390`、文档 `scrollWidth=390`，没有横向溢出；获取与状态位于正文前，目录条目不能安装。
- 窄屏菜单可打开；Escape 关闭后焦点回到菜单按钮。
- 企业 `127.0.0.1:5173/market/plugins` 可加载，但本次浏览器会话未登录。登录后引入、预检、配置、安装、运行的浏览器链路仍待验收。

## 已执行检查

- 平台前端生产构建通过；插件相关 12 个测试文件、76 个测试通过；新增 EnterpriseCatalogSurface 三项测试单独通过。
- Community 生产构建通过；Hub/前端测试及共享 UI 测试通过。
- Community 签名包轮次的 30 项后端测试、8 项前端测试及前后端生产构建通过。ZIP 解析固定使用 yauzl 3.4.0，避免旧版在 Node 24 异步读取停住；反例覆盖缺失/多余/重复对象、路径越界、无签名/伪造签名、异发布者、撤销密钥、篡改存储、取消上传，以及 BOM/无效 UTF-8 不得改写发行身份。PostgreSQL 使用全部真实 Community 迁移和独立临时实例，无跳过。
- SDK `npm test` 通过。
- 新增离线包格式、缺失/篡改/重复制品、跨发行者签名、目录冲突、四路并发引入、信任撤销、CLI 生成包被 Runtime 消费等测试在 `-race` 下通过。`TestOfflineBundleInstallsThroughExistingDurableCommands` 已由显式测试准入升级为生产企业准入桥，企业事实与最终安装均使用真实 PostgreSQL：关闭并重建来源后仍可安装；准备期间撤权不登记安装；恢复权限后沿原操作恢复。成员权限查询由测试控制，生产从 Identity 实时读取，未把签名当作企业批准。
- 企业批准反例覆盖不同租户/用户/范围、提交时间越界、下架、政策修订变化、原文字节篡改、版本移除和依赖锁变化；配置拒绝相对存储路径、缺失公钥和无发布者归属的密钥。上述新增测试与存储重开测试在 `-race` 下通过。真实集成用例发现并修复可选场景标签为空时写入 SQL NULL 导致企业引入失败的问题。
- 企业提交的真实 HTTP/PG 队列集成、跨 actor/plan 幂等冲突测试及历史部署跨进程 fencing 测试在 `-race` 下通过。跨进程用例改为显式过期持久租约与进程握手，去掉受 race detector 退出延迟影响的固定等待。旧远程生命周期测试从历史记录构造，不能将其视为新队列的托管/配置步骤验收。
- 企业安装页面根据 installationHandle 读取 Runtime 操作进度；成功显示“已安装，尚未激活”，不会显示“远程服务已绑定”。页面三项测试（含新增队列状态用例）、API 客户端测试和 TypeScript 检查通过。
- 企业包上传的四个前端测试文件、41 项测试通过，覆盖原始文件传输、管理员入口、待审核选项、失败重试沿用同一幂等键和本地体积限制。上传后可选择批准上架，但不会自动安装。签名错误、取消上传会清理临时文件；上传途中撤权不会写入企业事实。
- 最新上传用例在空 Host 制品存储开始，以八路真实 HTTP 上传、PostgreSQL 原子引入和原有 Runtime 队列完成安装。该用例及上传权限/幂等/路由回归在 `-race` 下通过；pluginmarket 全模块、bootstrap、完整架构及相关 Go vet 通过。Nginx 1.31.3 `-t` 验证上传专用 8 GiB 配置成功，未启动或重载代理。
- 上传轮次曾遇到协作文档模块 `DocumentFormat` / `ArtifactFileIconKind` 类型冲突；后续当前工作区的全前端 typecheck 已通过，未修改该模块来绕过检查。动态激活轮次的 API 与插件详情前端 12 项测试通过。
- 动态激活的真实 PostgreSQL 用例覆盖上传→安装→过期后激活、同键唯一租约、固定 authority、跨租户/actor 拒绝、终态重试重新检查权限，以及发布前拒绝已撤销租约。另一个真实配置包在安装后返回等待态且租约数为零；这些用例在 `-race` 下通过。该集成用例的远程地址不可调用，用于证明持久控制与授权，不能替代实际工具调用验收。
- 市场发布回归验证健康失败及探测后撤权均不写 Binding/ready 状态；HTTP JSON 探测只证明受控传输响应，完整 HTTP 合同和 Agent 调用仍须验收。
- 配置集成用例进一步覆盖真实 PostgreSQL 上传→安装→waiting_input→保存租户配置→同幂等键激活成功：MCP 加载器和 Scoped MCP 连接解析均取得固定端点、12 秒启动超时及 45 秒工具超时；管理员个人端点不覆盖租户激活；修改租户配置后，旧加载、Scoped MCP 解析和发布复核均拒绝，目录组件变为不可用。目录和调用审查修订一致。此用例仍使用不可调用的 `offline.invalid` 地址，不把连接解析等同于网络工具调用。
- 配置授予反例覆盖异 schema、异主机/端口、未知或禁用组件、未声明端点/超时、重复组件、凭据型 URL；修改配置会改变运行投影摘要，克隆不会共享配置指针。上述配置、目录、Scoped MCP 与真实 PostgreSQL 集成在 `-race` 下通过。
- 配置轮次的完整 `pluginruntime/...`、`pluginmarket/service`、`bootstrap/apiprocess` 和架构测试通过；`pluginruntime/...` 与 `bootstrap/apiprocess` 的 Go vet 通过。未增加领域 JSON 标签或放宽架构守卫。
- pluginmarket 与 pluginruntime 模块测试通过；PostgreSQL 使用独立临时数据库。
- deployment、mcpclient、Docker adapter、mock driver 回归通过。
- 托管 driver 的实例缓存由单独 operationHandle 改为 `(tenantID, operationHandle)`，避免不同租户的同名操作互相覆盖。真实行为回归验证观察、drain、stop、release 均只操作本租户实例，释放后不误删另一租户缓存；完整 deployment 测试在 `-race` 下通过。
- 完整后端架构测试通过。
- 新增持久队列的五项真实 PostgreSQL 集成测试在 `-race` 下通过：请求结束后新命令实例恢复、12 路并发 claim 与过期 fencing、构建期间取消后原身份重试及有序事件、12 路幂等提交仅产生一条操作/任务、旧 worker 无法注册最终安装控制。临时数据库包含真实安装控制表，最终注册并非内存替代。
- 本轮 `pluginruntime/service`、PostgreSQL、HTTP，`pluginmarket/transport/http`，完整架构，`bootstrap/apihttp` 和 `bootstrap/apiprocess` 测试通过；相关 Go vet、前端 typecheck 和 API 客户端八项测试通过。
- 前端新增文件 typecheck 与 ESLint 通过。
- 真实 OCI：`PLUGIN_MARKET_TEST_DOCKER_CONTEXT=colima-super-entry go -C backend test ./internal/modules/pluginruntime/integration/deployment -run TestOfflineOCIRealLifecycle -count=1 -v` 通过。arm64 Linux；从本地编译的 scratch 镜像导出归档并删除原镜像，再导入、启动、MCP echo 调用、重复 ensure、drain/release；无镜像下载，测试自有资源清理。
- 先前后端全仓 `go -C backend test ./...` 遇到 `bootstrap/apiprocess` 外部插件就绪超时，单独复测时也遇到其他工作区修改中的 `pdfPages` 编译错误。本轮 bootstrap 包复测已通过；尚未据此宣称最新全仓测试通过。

- 社区自动引入新增：固定部署源、10 分钟/8 GiB 下载、8 秒响应头时限，同源重定向、精确 digest/媒体类型、截断/撤回检查；下载后再次读取社区状态和当前权限。真实 HTTP 签名包下载从空 Host 存储开始，八路重复引入只产生一份 PostgreSQL 发行/准入/请求，并继续原有持久安装及激活控制用例。该集成和网络/授权反例在 `-race` 下通过，仍不等同于真实 Community 登录发布→Agent 调用验收。
- 本轮完整 pluginmarket、Runtime service、bootstrap API/process、架构测试和相关 Go vet 通过；前端 13 项测试及完整 typecheck 通过。前端下载可取消，重试沿用同一发行的幂等键，切租户自动取消请求。

- 托管完整包新增强制 OCI layout 与 managed-deployment artifacts；公开 JSON Schema 和 contracts API 已更新。Host 在发行标记写入前检查服务与 manifest 一一对应、镜像/配置/各层哈希与 DiffID、架构、离线闭包和文件格式；私有路径/特权字段、错误端口/查询串、缺层、篡改、外部 URL、解压身份不符、隐藏归档均拒绝。重开存储后重新验证 OCI 内容，错误包无已发布发行标记。
- 真实 `colima-super-entry` arm64/Docker 29.5.2 验证 Docker-save 与标准 OCI layout 两种归档；OCI layout 由独立 go-containerregistry 库生成，经 Host 校验后导入并按 manifest 摘要启动，完成 MCP echo、幂等 ensure、drain/release。测试自有镜像按确切引用与摘要清理，无镜像下载。当前企业旧托管路径仍须改为消费校验后的部署事实，不能使用归档摘要代替镜像摘要。

- OCI 轮次的完整 Runtime 模块、市场 service/transport/repository/integration、公开 schema 生成器、plugin-pack 及完整架构测试通过。分发/部署/市场 HTTP/生成器的 race 测试和直接相关 Go vet 通过；受信发行者签名的托管包反例及重开存储校验另在 race 下通过。较大范围市场根模块、bootstrap 和 Go vet 重复遇到并行 DOCX 工作中的 ParsedAgentAttachmentDOCXOutline/Heading 未定义；bootstrap 曾单独复测通过，但最新组合检查再次遇到该缺口，未修改文档模块或据此宣称全仓通过。

- 托管镜像准备轮次：企业预检在配置原有 Runtime 队列时检查完整来源，不再要求镜像预先在本机。生产 worker 使用签名包中的 manifest 摘要查询实际 daemon，核对 Linux/架构及节点身份，必要时导入已校验归档；导入后重新核验当前批准。真实 PostgreSQL 与 arm64 Docker 用例通过，覆盖签名上传→预检→原队列→镜像导入→唯一回执，及导入后撤权不登记、恢复权限后原身份继续。无容器启动或激活租约，此项只证明镜像准备。
- 迁移 `0405` 的回执与原有 operation/execution 绑定；十二路重复写入保持同一回执和单个进度事件。过期租约、旧 fence、取消、跨租户及更换节点均拒绝；真实数据库持锁等待至租约过期后释放，等待中的写入仍拒绝。这些回归与真机队列用例在 `-race` 下通过。
- 真机发现并修复 Docker SDK 请求自动关闭调用方文件导致的“导入成功但准备报错”：driver 仅借用 Reader，调用方负责关闭；成功和失败路径均有 HTTP 回归。测试自有镜像清理完毕，无镜像下载。
- 本轮完整 `pluginruntime/...`、`pluginmarket/...`、`bootstrap/apiprocess`、架构及 Docker driver 测试通过；上述相关 Go vet 通过。此前 DOCX 并行改动引起的组合编译失败在本轮检查中未再出现，未修改该模块。

- 托管路由轮次：真实完整包包含两个同合同 MCP 组件，分别使用 9091 `/plugins/search` 和 8080 `/mcp`；企业上传、预检和持久队列产生的实际存储描述与回执直接供运行器测试消费，两处协议调用通过。联调修复 `NewReleaseContentProfile` 未对相同合同/协议去重而拒绝合法多组件包的问题；保留闭合、排序和摘要校验。
- 路由反例覆盖错误镜像/节点、缺少数据授予、镜像暗含 volume、健康失败、探测期间端口/节点/容器更换，以及跨租户持久句柄不得删除实例。健康检查后重读 daemon；全部组件通过才返回 healthy。清理无需本地镜像、允许不健康实例，并对已不存在的确切实例幂等。路由及实际双端口 PostgreSQL/Docker 用例在 race 下通过；测试镜像和容器已清理。
- 本轮完整 Runtime、市场、bootstrap、架构及 Docker driver 测试和相关 Go vet 通过。上述运行器调用由测试显式编排，未将其表述为生产 ActivationCommands→Binding→Agent 已贯通。

托管凭证轮次补充：真实双组件包的租约经过 PostgreSQL 持久化后，加载器取得精确地址和凭证摘要，Scoped MCP 使用实际官方 SDK 完成两处 echo。调用连接的托管地址标记不可由外部结构体字段构造；修改 Endpoint 后不再拥有托管拨号权限。传输仅允许固定数字 IP、端口和路径，禁用代理及重定向；普通 MCP 的本机和元数据地址限制保持。缺少运行权威、撤销运行权威、撤销持久租约均拒绝加载/调用；跨 scope/操作/安装/请求及重算摘要的反例拒绝。生产企业策略仍不创建托管实例，测试明确注册了测试策略和实例观察权威，后续须接入持久编排与企业发布。

生产激活规划器增加独立材料复核：从签名 bundle 重新取得部署描述，从原安装操作读取 PostgreSQL 镜像准备回执，重建托管授予并检查组合策略摘要。策略适配器即使重算凭证，也不能替换签名声明中的路径。该能力在持久模块和 bundle 存储装配时接入，没有放宽生产可达性守卫或增加测试豁免。

本轮验证：最新完整 `pluginruntime/...` 通过；托管 PostgreSQL/Docker 双组件调用、撤权、规划材料篡改及 MCP 传输边界在 `-race` 下通过。市场全模块、完整架构和 Docker driver 通过，相关 Go vet 通过。组合检查中的 `TestModeCompositionPreparesLoadedPluginWithPinnedPlanner/adaptive` 曾报外部插件就绪超时；该测试七种模式随后单独复测全部通过，未修改超时阈值或绕过测试。未据此宣称全后端仓库测试通过。

本轮新增 `0406` 激活执行权迁移，部署需随正常迁移流程应用；没有新增环境变量或 YAML 字段。真实 PostgreSQL 十二路请求竞争同一安装的两个激活操作，只产生一个执行者。旧 owner/fence、缺失上下文、跨租户、已经释放的执行权均不能提交租约；独立命令实例恢复保持原操作与唯一租约。执行权被另一进程回收后，自动续租检测取消正在等待的策略/外部准备上下文，新执行者继续有效。专门持有执行行、操作行、安装行及旧激活租约行，观察真实数据库锁等待至过期后再释放，确认不能写入阶段、复活续租或撤销旧租约并创建替代租约。这些用例在 race 下通过。该执行权已经用于生产命令，但托管实例的持久创建意图、自动启动/回收及 Binding 发布尚未接入；完整目标保持进行中。

执行权轮次最终验证：完整 Runtime、市场模块、bootstrap/apiprocess 和架构测试通过，相关 Go vet 通过；真实双端口托管包的 PostgreSQL/Docker 安装及 Scoped MCP 调用再次在 race 下通过。BIGINT fence 超过 32 位后的回收、阶段写入和租约提交另有真实数据库回归。没有修改架构守卫或降低测试要求。

生产托管激活与发布轮次更新（取代上述历史轮次中“生产接线待完成”的状态）：迁移 `0407` 已把创建意图和第一份物理实例凭证固定在原有激活操作下；所有写入受 `0406` 的执行权保护。企业动态策略在持久意图之后启动实例，健康检查后重新核验当前批准；重读只观察已有实例，不会以新容器替换原凭证。Bootstrap 已装配生产运行器、实例权威及发布检查，无新增 YAML 字段或环境变量。

真实双组件 PostgreSQL/Docker 用例现在经过生产 enterprise authority、ActivationCommands、持久实例管理器、Binding 发布及 Scoped MCP echo。两份 Binding 分别固定准确端点、实例回执、策略与投影；同键重复发布收敛，当前成员撤权阻止调用；新激活删除已被替换的旧物理实例，撤销两次保持退休/禁用状态。额外反例拒绝无执行权或已释放 owner 的凭证写入、替换首份物理凭证、修改创建输入、退休仍有活动租约的实例，以及跨租户/操作/回执/地址/协议的发布探测。

联调修复两处真实缺口：Binding 现在只接受从已验证组件中取得的托管凭证所对应的严格数字 IP/端口/路径；普通 Binding 继续要求 HTTPS。已就绪状态的重放不再向 PostgreSQL 提交未递增版本的更新；已禁用/卸载状态的同修订重放也保持幂等。Docker 删除按完整物理 ID 执行，实例名被另一容器替换时不会删除替代实例，保留数据卷。

创建恢复补充：在真实容器健康之后、保存实例凭证之前注入结果丢失，数据库保留 `preparing` 意图且没有激活租约；换用全新的运行器适配器并重试原操作，复用同一个物理容器，随后正常保存凭证、发布 Binding 并就绪。后续替换会清理该恢复实例。两种镜像准备授权分支下均在 race 测试通过。

失败回收补充：新激活租约成功提交后，在同安装执行权内退休旧操作中从未取得租约的准备实例；被退休的旧操作重放不可重新启动。撤销后容器删除失败时，Binding 对应市场状态仍先禁用，持久保留 `retiring`，同一撤销请求重试继续删除。以上故障注入用例在真实 PostgreSQL/Docker 的 race 测试通过。没有新激活请求时的后台遗留实例清理仍待完成。

发布并发补充：激活及撤销后的市场发布也取得同安装的执行租约，发布探测被阻塞时，竞争激活不能替换租约。就绪状态事务先锁安装、组件状态与精确活动租约，再检查执行 fence；启用必须匹配 Binding 的投影、策略和原操作，禁用不得覆盖替代活动租约。旧撤销在新激活成功后重放，保留新实例的 ready 状态。额外真实 PostgreSQL 用例分别持有状态、租约、安装行到执行权过期，旧发布不能覆盖就绪状态；创建意图、首份凭证与退休检查点也覆盖操作/FK、安装及意图行锁等待。上述十四个锁等待反例和两种实际镜像授权分支全部在 race 下通过。

本轮完整 Runtime、市场、bootstrap/apiprocess、Docker driver 和架构测试通过，相关 Go vet 通过；生产激活/发布/调用及反例在真实 PostgreSQL、arm64 Docker 下的 race 测试通过。没有增加架构豁免，未据此宣称全后端或完整 Agent 用户旅程通过。没有替代操作的失败准备后台回收、进程失去执行权后延迟完成的容器创建和自动对账仍待实现；已有同操作重试恢复及新激活替代清理。

Community 制品索引与单独下载已补齐：接口按已发布的精确发行限定对象，索引保留签名元数据并给出相对下载路径；下载在发出响应前完整校验字节长度与 SHA-256，拒绝跨发行对象、损坏存储和符号链接，撤回后保留历史下载。临时提取文件在完成、取消和异常时清理。Community 完整构建及 41 项 Hub 测试通过，其中包含真实 HTTP/PostgreSQL 下载与撤回用例；真实版本面板支持键盘展开与下载，1280/390 像素无横向溢出和控制台错误，截图位于社区 `docs/reviews/2026-09-17-bundles/artifacts-*.jpg`。企业引入仍使用完整签名包。

后台回收更新（取代上文历史轮次的后台回收待办）：Bootstrap 已启动有批量上限和超时的托管对账，复用原激活操作及安装执行锁。无活动租约的准备记录有十分钟重试宽限期，退休中和已退休记录每分钟可重查一次；这些是代码内固定策略。领取后在行锁和当前 fence 内重查，活动执行/租约均受保护。删除失败持久延后重试；退休 tombstone 持续检查可清理执行权丢失后才完成的外部创建，不允许该结果再取得 grant。真实 PostgreSQL/arm64 Docker 两种安装授权分支的 race 测试覆盖无人重试回收、失败重试、当前实例保留、全新适配器恢复和迟到实例删除，新增行锁等待过期反例也通过。完整架构守卫及相关 Go vet 通过；没有新配置字段、环境变量或架构豁免。

后台回收最终组合验证：完整 `pluginruntime/...`、`pluginmarket/...` 和 `bootstrap/apiprocess` 通过；独立完整架构测试通过。真实托管组合的最新 race 运行 63.182 秒，通过两种授权分支及十六个行锁等待反例。Community 补充的读取流异常清理测试通过，完整构建与 Hub 回归结果保持有效。

实例配置归属更新：迁移 `0408` 在原配置表中加入精确安装外键和实例内唯一约束。配置身份、有效配置摘要、读写、锁、幂等回执、目录投影和激活读取均绑定安装；HTTP 与个人配置抽屉保留安装标识。仅按包查询遇到多实例或目录分页不能证明唯一时返回冲突，不选择任意实例。部署登记的旧配置保留 NULL 安装身份、原摘要和读取路径，不作为安装配置的继承通配符，也不自动复制到新安装。原先借用包级默认值的安装需显式保存自己的配置，旧租约在配置复核时不可继续借用默认值。

配置并发修复：直接存储不再以当前版本覆盖调用方的预期版本；同一版本并发编辑只允许一次提交。相同幂等键可用于不同安装，历史请求重放只返回当前记录，不再次写入旧值。旧部署配置的 schema 更新后仍可停用/删除，保留原数据的 schema 身份。真实 PostgreSQL 安装两个同包实例后，经实际 HTTP handler 写入个人配置，验证另一实例仍等待输入、跨用户读取被拒绝、并发 CAS 和历史重放；该用例在 race 下通过。另有部署默认值与两个安装实例的独立继承、跨实例元数据篡改、停用隔离、历史 schema 生命周期回归；前端 API/两种配置入口 16 项测试及类型检查通过。

运行输入仍有缺口：`EnterpriseEvaluator` 对文件系统/秘密/资源权限、必需依赖、连接及模型槽仍明确返回等待输入；企业激活 profile 尚未绑定数据权威。配置值静态加密及密钥轮换已经接入，但连接、模型、数据和依赖的真实权威仍未接通，不能用静态声明绕过这些缺口。

实例配置轮次最终组合验证：完整 Runtime、市场模块和 bootstrap/apiprocess 通过，目录的 Runtime HTTP 与 orchestration platform/HTTP 投影回归及相关 Go vet 通过。前端 16 项定向测试、类型检查和生产构建通过（构建保留依赖 eval 与 chunk 大小提示）。架构检查在本轮前段通过；最终组合检查时工作区新增的 `orchestration/service/agent_attachment_merge_at.go` 触发服务层直接导入 Excel 库及忽略调用返回值两项违规，该附件代码不属于本轮改动，未修改它或增加架构豁免。因此不宣称最新整仓架构检查或全后端通过。

配置加密更新：迁移 `0409` 引入独立密文列；生产装配传入现有平台密钥箱。新配置保存清空 `values_json` 并写入按记录摘要认证的密文，读取拒绝空密文、错误密钥与跨记录密文替换。Bootstrap 在开放服务前分批加密所有历史配置行，并检查整表密文可由当前密钥链解开；失败事务回滚或阻止启动。批次可重复执行，不改变控制版本及写入回执。平台密钥轮换清单已加入此列及对应 AAD。真实 PostgreSQL 测试覆盖 101 行跨批迁移、注入加密失败后的零部分提交、双进程并发启动、重跑、历史回执不变、跨记录密文替换、错误密钥阻止启动及密钥轮换；真实 HTTP 安装配置写入后检查原明文字段为空，配置安装链在 race 下通过。完整 Runtime、市场、bootstrap/apiprocess、密钥轮换测试和相关 Go vet、后端 build 通过；后续完整架构检查也通过。既有备份可能保留升级前明文，仍需按原备份策略限制访问和保留期。

目录分页与坏发行更新：企业目录合并旧 Offer 时现在读取全部来源页，超过单页 200 条不会截断；企业目录下一页游标绑定租户和当前完整展示投影，未知、跨租户和目录变化后的游标明确报错。允许版本中单条 Release 内容损坏或与记录身份不符时跳过它，继续展示下一条有效版本和其他产品，不把损坏内容投影为可安装发行。回归覆盖 240 条来源记录、上架覆盖、跨租户/陈旧游标及坏发行降级。完整市场模块、bootstrap/apiprocess、完整架构测试、目录专项 race、市场 Go vet 和全后端 build 通过。此项满足设计验收第 8 项的目录分页与单条坏发行隔离，但不表示其他目录状态和全链路验收完成。

插件依赖锁更新：安装预检现在要求必需插件依赖拥有当前租户上架且对目标范围可见的目录条目、允许的精确版本、摘要/来源/产品/版本互相匹配的 Release 原文及当前准入；lock digest 固定该 Release 内容摘要、目录修订和准入决定，而非允许版本列表首项。提交和激活复核沿用同一依赖解析，依赖上架修订、准入政策变更或撤销会使原计划失效。预检本体也在建立计划前校验发行记录与原文摘要、身份一致。回归覆盖错误版本/摘要、workspace 可见范围、准入政策改版和撤销、篡改原文；完整市场模块、bootstrap/apiprocess、完整架构测试、相关 race、市场 Go vet 和全后端 build 通过。此处只覆盖插件型依赖的精确发行锁；尚未交付跨类型持久锁文件、依赖安装编排和反向引用保护。

跨类型依赖核验更新：Skill、Agent、Workflow 的现有权威只提供已发布的不可变修订摘要，未提供语义版本到修订的映射。解析器现在仅接受空版本（固定当前已发布修订）或精确摘要；无法证明的 `1.0.0` 等版本约束在预检中明确阻断，不再悄悄锁 latest。解析结果还须与请求的类型、企业来源、稳定 key、版本和合法摘要一致；来源适配器的 ID/key 与返回修订也逐项检查。Skill 本体有效性与最新修订状态已分开：固定的旧修订只按自身就绪/撤销状态判定，不会因最新修订不可用而无故失效。完整市场模块、bootstrap/apiprocess 和架构测试、相关 race、市场 Go vet 与全后端 build 均通过。此项封闭虚假的依赖准入，但语义版本映射、不可变跨类型锁文件和拓扑编排仍需实现。

依赖锁持久化更新：安装计划现在保存按类型、来源和 key 规范排序的精确依赖修订；插件条目同时记录 Release 摘要、准入决定摘要和目录修订，Skill/Agent/Workflow 记录各自权威解析的修订摘要。预检、计划回读和三个 HTTP 回执公开同一锁内容与锁摘要；前端有依赖时先展示精确版本/摘要供确认。提交与执行端重新解析并逐项比较，不接受同一计划引用下的锁内容变化。迁移 `0410` 增加 JSONB 锁列和计划更新/删除保护；既有行读成空锁，含依赖的旧计划需重新预检。内存存储也复制切片并拒绝同引用的修改。真实 PostgreSQL 往返、同摘要重放及直接 UPDATE/DELETE 拒绝用例通过；市场模块、架构/bootstrap、后端 build/vet、相关 race、前端四项交互测试、类型检查、定向 lint/格式检查及生产构建通过。此处是安装计划绑定的不可变锁记录；尚未建立安装修订的锁所有权、拓扑安装、反向引用及跨类型补偿。

运行安装锁归属更新：迁移 `0411` 在原有 Runtime 安装操作和安装控制记录上增加精确依赖锁列。企业准入桥把 Market 计划锁交给现有 Runtime 发行选择权威；锁参与发行选择、Runtime 安装计划及安装记录的摘要，队列持久保存并在每个阶段复核。安装控制记录与已选发行的锁不允许在数据库原位改写。真实 PostgreSQL 用例由新 worker 恢复原队列，检查最终安装的锁、发行选择回读及两处直接 SQL 篡改被拒绝；原无依赖安装仍保持原摘要兼容。完整 Runtime/Market、架构/bootstrap、相关 Go vet 与后端 build 已通过。此项不代表依赖已安装、可卸载保护已落实或升级修订已完成。

递归依赖图更新：预检从必需插件依赖继续读取已准入的子 Release；共享节点只锁一次，回到当前路径或根产品会显示循环阻碍，不同精确版本要求显示冲突阻碍。图深度和节点数有固定上限，非法或缺失子节点不会变成可安装计划。锁中包含全部已解析的间接节点，提交时同样重算；菱形、循环、冲突和间接依赖目录修订变更均有测试。此处只完成依赖闭包与冲突检查，尚无跨模块拓扑安装/发布编排及部分失败补偿。

## 仍须完成，不能视为已验收

单插件优先验收（用户于 2026-09-17 明确要求先完成，随后再继续原计划其余项）：选用 `community.dsh-memory@1.0.0` 签名包夹具。Hub 原先会为仅发布声明、尚无完整包的版本生成平台引入链接，且版本化搜索会向 Market 暴露该版本为可引入发行。现已将详情、交接链接及搜索发行统一限定为完整签名包；如果更新的版本只有声明，搜索仍返回最近一个有完整包的版本。社区真实 PostgreSQL HTTP 测试、前后端测试及生产构建通过；浏览器夹具确认完整包保留精确交接链接，声明-only 版本没有引入链接。平台已有的跨仓发行摘要/引入测试及从社区 HTTP 下载完整包进入持久安装队列的真实 PostgreSQL 测试也重新通过。当前共享社区服务的 39 个目录条目均无完整发行；当前本地平台 API 运行的是旧二进制，社区搜索路由实测 404，且启动配置未设置 `plugins.community_url`。因此尚未完成同一真实发行在两个运行中服务之间的引入、安装和 Agent 调用验收。后续使用隔离的本地数据及服务完成此优先验收，避免改写共享社区目录和用户当前运行服务。

跨仓同发行验收补充：`pluginruntime/service/community_fixture_market_integration_test.go` 读取 Community 真实 PostgreSQL 发布测试所用的原始声明、签名 ZIP、公钥及固定摘要，模拟 Community HTTP 出口，经平台 `POST /api/v1/plugin-market/imports` 引入隔离 PostgreSQL，核对 Market 展示身份、精确版本/摘要和 Host 保存的逐字节声明。发行撤回后新的引入请求被拒，已引入目录保持原版本。原有 `community-download` 持久安装用例现也使用该 Community 原始签名包，经过社区 HTTP 下载、Market 引入、预检、原队列安装及企业动态激活，安装与租约均核对同一发行摘要。平台市场前端导入交互测试也固定为该插件身份和摘要，核对点击前不导入、点击后传送正确的精确发行。Runtime/Market 相关模块完整测试、Go vet、跨仓导入与社区持久安装 race、前端定向测试和类型检查通过；夹具指向示例远程 MCP 地址，不能据此宣称已完成同一插件的实际工具调用或两个完整运行站点的浏览器验收。

真实单插件调用补充：Community 新增仅供隔离验收的 `backend/scripts/serve-interop-bundle.ts`，在临时 PostgreSQL 上经项目自己的签名包发布、Hub 搜索、发行和下载 HTTP 路由提供一个动态托管插件，进程结束清理服务与数据库。平台 `community-download-actual-call` 真机用例使用该来源，核对 Hub 与 Market 展示文档的来源、产品 key、发布者、合同、精确版本和摘要，再经 Market 导入、原安装队列、Docker 镜像准备、生产企业激活、持久租约与 Binding/ready，最终通过真实 Scoped MCP echo；重复请求、权限/租约撤销和托管资源清理也通过。该用例在 `colima-super-entry` 的 linux/arm64 Docker 和临时 PostgreSQL 上普通及 race 模式通过，Community 后端全测试、平台相关模块全测试及 Go vet 也通过。它证明后端单发行跨两个项目运行，但仍需对运行中的 React 页面完成同一发行的桌面/窄屏、状态及交互验收；原计划的多来源、依赖和升级回退继续保留待办。

单插件页面验收补充：Community 的真实 `ProductDetail` / `CapabilityReleasePanel` 与平台的真实 `EnterpriseCatalogSurface` 分别在隔离浏览器页面中加载，同用 `community.dsh-memory@1.0.0` 的签名发行身份和摘要。桌面及 390 px 窄屏检查了名称、发布者、协议、版本、精确交接参数、导入前后目录状态、键盘关闭/重开；仅有声明而无签名包时，Community 不提供平台交接且安装不可用。浏览器发现成功引入后重开 Market 详情会再次启用“引入企业市场”，现按企业目录中精确来源/package/摘要识别已引入并禁止重复动作，四项组件测试通过。平台 TypeScript 检查、生产构建、Community 前端生产构建和 Community Hub 42 项测试通过；定向格式检查通过。页面夹具使用内存 API，故这些浏览器检查证明真实 React 组件的展示/交互，后端真实服务的发布到 MCP 调用由上一段独立真机用例证明；没有把二者说成同一浏览器会话的端到端测试。按用户优先顺序，单插件 Hub/Market 对齐这一阶段已有双仓后端实调用和两端页面验收，继续处理下列原计划其余项。

多来源第一段：部署 YAML 的 `plugins.sources` 按来源 ID 固定 Hub URL，原 `community_url` 继续作为 `community` 的兼容配置且冲突配置拒绝启动；Market 搜索、精确交接和签名包下载均由该登记表按来源 ID 路由，Hub 行中的 Release 命名空间必须与登记来源一致，未知来源在下载前拒绝。搜索回执列出已登记来源，前端可显式切换来源且切换时不复用另一来源缓存页。第二来源同名产品隔离、跨源发行拒绝、第二来源引入、未知来源拒绝、HTTP 来源选择、配置无效/冲突及前端选择均有定向回归；Market 模块、bootstrap 与配置测试、Go vet、全后端构建、架构测试、前端组件测试/类型检查/生产构建通过。后续聚合与部分失败处理见本文开头；可信镜像归并尚未完成。

租户来源策略补充：迁移 `0412_plugin_source_policies.sql` 持久记录企业对部署方已登记来源的启用状态与递增修订，原 `community` 在无记录时保持兼容默认开放，新来源默认关闭。`GET /plugin-market/sources` 仅向 `tenant.manage` 列出本租户策略，同一权限可经 `POST /plugin-market/sources/policy` 按旧修订更新；并发旧修订不能覆盖新决定。搜索在请求上游前读当前租户策略，只将已开放来源返回普通用户；搜索返回与交接核对在上游请求后也复核，停用期间不会暴露迟到结果。签名包引入在下载前后检查策略。真实 PostgreSQL CAS/跨租户测试（含 race）、服务层关闭来源零上游请求、搜索/下载期间关闭阻断、HTTP 权限/缺字段/陈旧修订、前端管理员切换测试通过。Market/Bootstrap 模块测试、Go vet、全后端构建、架构测试、前端类型检查/定向测试/生产构建通过。此项使企业来源开放决定有了持久权威；后续聚合分页见本文开头，源策略与准入/签名信任、可信镜像及已安装版本的治理联动尚待完成。

1. **完成运行输入及恢复。** 原有安装队列、企业准入、当前权限、离线镜像准备、生产无状态托管激活、精确 Binding/ready 状态和 Scoped MCP 实际调用已贯通；remote 包的 endpoint/MCP timeout 配置也有持久激活证据。无租约失败准备后台回收、迟到创建对账、实例级配置隔离及静态加密已有真实验证。尚需完成凭据/连接/模型/功能/数据/依赖输入的真实权威、组合操作队列和企业目录全状态。上述真实 MCP 调用仍不能替代 Agent 用户入口的完整验收。
2. **完整 scope 授权与审计。** 预检会将默认范围固定为当前租户；生产预检/提交重新查询成员和权限，租户范围需 tenant.manage，Runtime 个人范围限定本人且需 agent.manage。尚无可用的工作空间成员权威，当前拒绝无法验证的 workspace 安装；旧企业租户部署路径拒绝较窄范围，避免个人安装被提升为全租户可执行。运行绑定、其余生命周期修改、历史回读和审计的范围隔离仍须贯通。跨 namespace 自动 drain 已修复，scope 匹配仍须落实。
3. **多来源和治理策略。** 多个部署登记来源、租户持久开放/关闭、逐来源及聚合搜索、部分失败状态、带签名的聚合游标和精确引入已接入；可信镜像保持原身份、跨源统一快照、来源策略与准入/签名信任/撤销及已安装版本的完整联动尚未实现。
4. **制品交付的双仓联调。** CLI 自包含包、Host 完整校验、企业上传/原子引入、Community 发布者签名包上传/历史下载、单独制品下载和企业精确自动下载已有真实 HTTP/PG 证据。OCI manifest/config/layer/DiffID 闭包、独立部署描述、原队列镜像准备、生产实例激活及多组件准确端口/健康路径/运行投影均已通过真机验证。带数据授予的托管部署和完整 Community 登录发布到 Agent 的联调仍待补齐；格式见 `docs/plugins/release-bundles.md`。
5. **全生命周期和跨类型依赖。** 安装计划与当前 Runtime 安装控制记录已持久记录不可变跨类型精确修订，Plugin→Plugin 安装拓扑、活动插件租约的反向撤销保护及运行期失效检查已覆盖；升级后的多修订锁及跨类型引用边、升级/回退的数据兼容、独占 fencing、卸载与 Skill/Agent/Workflow 部分失败补偿仍不能以当前接口和 mock 用例判定完成。
6. **全入口迁移与实际调用。** 管理/选择器/历史执行等全部旧插件入口迁移需逐条核对；远程运行投影当前主要覆盖 tool，全部合同实际可用性未验收。
7. **双仓真实端到端验收。** 需要真实可用的容器运行环境、已登录平台会话及测试发行。默认 Docker Desktop socket 不可用，但已找到并使用现有 `colima-super-entry` context 完成独立 OCI 生命周期测试。完整企业发布→引入→授权安装→Agent 调用链路仍未全验收；不将单个真机用例等同于任务完成。

以上待办属于原设计范围，不是新增分期或缩减目标。

依赖激活安全补充：Runtime 激活规划器现在读取安装时锁定的插件依赖，向自身持久仓库核对同租户、精确发行摘要，以及适用 scope 下的活动租约；持久租约允许无到期时间，临时租约必须尚未到期。来源和包身份由 Market 原有准入/依赖锁复核维护，不跨领域关联 Market 数据表；锁中的版本是原始版本约束，具体版本已由 Market 解析到发行摘要。缺失或查询失败时拒绝根插件激活，HTTP 返回明确冲突及可追踪的激活操作句柄；托管激活同样由该规划入口检查。服务层、PostgreSQL 查询契约及 HTTP 反例已覆盖。激活后的持续检查及活动插件租约的反向保护见下方更新；跨类型失败补偿、卸载与升级回退仍属原计划待办。

插件依赖队列补充：Market 提交根计划时先核对适用 scope 的已安装依赖；已有精确发行可复用，即使其离线包暂时不可下载。其余插件依赖先做独立预检、准入与来源制品复核，随后依 InstallOrder 向原 Runtime 安装队列提交，最后提交根插件。子操作键由根计划引用和原请求键确定；提交中断后重试复用已存在的精确子操作。Runtime 在根插件材料化及登记前核对同租户、适用 scope 的依赖安装，缺失时保持 planned 并延迟重试，不消耗通常的八次故障重试预算；前置操作永久失败时根操作以明确依赖失败码终止。服务层的菱形依赖/部分提交恢复和真实 PostgreSQL 跨 worker 等待、成功恢复、失败传播测试通过。这仅覆盖 Plugin→Plugin 安装准备；跨类型依赖编排、跨请求共享/反向引用、授权汇总展示和仅回收本次创建且无引用依赖的补偿仍未完成。

活动依赖安全更新：Runtime 的持久活动租约 `expires_at` 为 NULL 时也可满足插件依赖；真实 PostgreSQL 验证租户租约可供较窄 scope 使用，撤销后不再满足。活动包读取在每次新调用前重新核对其不可变插件依赖锁，缺失或权威查询失败时拒绝新调用；激活提交在数据库事务中再次核对，防止规划与提交间依赖失效。启用提交和撤销按租户获取同一 PostgreSQL 事务锁；撤销前读取仍有活动租约的安装记录之精确插件发行依赖，存在消费者时返回冲突，同安装的租约替换在同一事务内保持可用。真实 PostgreSQL 验证规划后失效拒绝提交、活动消费者阻止撤销、消费者停用后允许撤销；Runtime/Market/架构测试及相关 Go vet 通过。这是活动插件租约的保护，尚未覆盖卸载入口、Agent/Workflow/Skill 引用、升级多修订依赖、实际实例排空及跨类型补偿。

旧远程绑定卸载入口安全更新：`POST /plugin-market/uninstalls` 原来直接排空并停止 Market 的远程绑定，但不会删除 Runtime 安装记录。生产装配现经 Runtime 持久仓库检查同租户该精确发行是否有活动租约或被其他活动插件的依赖锁引用；存在引用时在任何部署 driver 副作用之前返回 `409 plugin_release_in_use`。真实 PostgreSQL 覆盖直接活动安装、仅有活动消费者的反向引用、两者停用后的放行；服务与 HTTP 反例、Runtime/Market/架构回归及 Go vet 通过。该接口仍是旧绑定清理，不等同于计划要求的 Runtime 安装卸载；Agent/Workflow/Skill 引用、执行排空、秘密/数据/制品清理和完整卸载事务尚未交付。

活动依赖的展示状态更新：Runtime 管理视图与插件目录在活动租约仍存在、但精确插件依赖已经失效或无法核验时，明确投为 `unavailable`，保留真实 `recordedState=active` 与依赖 key/原因。目录不加载可执行组件或发布活动投影，Market 实时来源将其映射为不可用且保留租约活动事实；前端标注依赖不可用、停止新调用的原因，并保留撤销入口而非误给“启用”动作。Go 服务/HTTP/Market 投影与前端展示测试已覆盖。完整 Runtime 安装卸载仍需独立持久清理状态：安装控制记录当前被数据库与领域模型固定为 `installed_disabled`，多张绑定、调用和托管实例表以外键引用它，不能把删除主记录当成卸载。

Runtime 安装退役补充：迁移 `0413_plugin_runtime_installation_retirements.sql` 增加不可变退役墓碑，保留历史安装控制、租约和审计引用。`POST /plugin-market/installations/retirements` 按租户、安装控制摘要、操作者及幂等键提交；数据库事务在同一租户激活锁下拒绝尚有活动租约、活动插件反向依赖、运行中的激活 worker、未退休托管实例、未释放资源绑定或未停用的组合状态。退役后 Runtime 管理/目录不再列出该安装，激活 worker 和租约提交也拒绝它；前端在已停用安装上提供确认入口。真实 PostgreSQL 验证幂等重放、冲突、清理阻碍、退役后隐藏及墓碑不可变，HTTP 租户身份测试通过。这是清理完成后的逻辑退役终点；自动执行所有清理步骤、数据保留策略、升级回退和跨类型引用仍未交付，不能称为完整自动卸载。

退役反向依赖与安装提交竞态补充：反向引用检查现覆盖同租户、适用 scope 中所有尚未退役的已安装插件消费者，包括没有活动租约的消费者；应先退役消费者再退役前置插件。安装控制登记在最终 SQL 写入时获取与退役相同的租户事务锁，并对不可变精确依赖锁再次确认未退役的前置发行，避免前序预检后依赖退役仍提交半成品消费者。真实 PostgreSQL 验证停用消费者保护、先退役消费者后的放行，以及前置发行退役后过时登记被拒绝；并发顺序由同一数据库事务锁保证。Agent/Workflow/Skill 的反向引用及运行期排空仍待实现。

本轮验证：`go test ./internal/modules/pluginruntime/... ./internal/modules/pluginmarket/... ./internal/bootstrap/apihttp ./internal/bootstrap/apiprocess ./internal/architecture/...` 在修正架构守卫后定向重跑通过；`go vet` 对相关包通过；前端 `typecheck`、`lint`、生产构建和本轮改动文件的 Prettier 检查通过。全仓 `go test ./...` 被并行工作区的文档附件解析器缺失 `extractPDFText` 编译失败阻断；前端全量 Vitest 为 393 个文件、3000 个测试通过，另有 `MessageFileCard.test.tsx:97` 的文档提取提示断言失败。两项都不在本轮插件改动路径，后续全仓验收需重新运行。
