# P21a 编码任务：品牌与标签领域及原接口适配

按系统迁移总计划继续实际编码，不停在设计。Codex 负责架构审查、根依赖/共享接线/迁移编号及集成验收。先读 AGENTS、README、architecture、migration-dispatch。保持原前端不变、官方 Cordis、Node/TS、YAML 基础设施与数据库业务权威。

## 独占范围与交付边界

可写 `packages/branding/src/**`、`packages/tags/src/**`、`apps/api/src/branding.ts`、`apps/api/src/tags.ts`、`tests/branding*.test.ts`、`tests/tags*.test.ts`、`tests/api-branding*.test.ts`、`tests/api-tags*.test.ts`、`docs/verification/P21a.md`、`docs/verification/P21a-schema.sql`。根 manifests/lock/tsconfig 由 Codex 提供并集成。app.ts/bootstrap、identity、artifacts、model-gateway、agent-platform 及既有迁移当前属其他任务，不改；必要窄接线以精确增量记入报告，后续必须完成，不能据独立端口测试关闭整张 P21a。

提供真实领域服务、内存和 PostgreSQL 仓储、两套官方 Cordis 插件及六个品牌/四个标签 HTTP 注册器。迁移 SQL 候选写指定 P21a-schema.sql，由 Codex 在共享编号确认后提升为 forward-only 迁移；不修改历史 migration。PG 测试可写但交 Codex 串行运行；你只跑内存/回环/独占临时文件测试，不运行共享 PG、旧库 apply、npm check 或全量 Vitest。不读真实配置/密钥/数据，不提交、不 reset/clean、不全仓 format。Node 为 `/Users/zhpeng/.nvm/versions/node/v24.18.0/bin`。

## 权威来源

旧仓 `/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform` 只读：

- backend/internal/modules/branding/{domain,service,repository/postgres,transport/http}，bootstrap/apihttp/router.go；migrations/0060_platform_branding.sql **和** 0091_platform_login_hosts.sql。
- backend/internal/modules/tags/{domain,service,repository/postgres,transport/http}，migrations/0040_global_tags.sql；modelhub/service/services.go、integration/platform/bridges.go 和 transport/http/dto.go 的 tagRefs。
- 本仓 src/client/shared/branding.tsx，shared/api/endpoints.ts:914 附近及 types.ts:227 附近，真实客户端 DTO/parser 不改。

## 品牌必须实现

1. 六接口：GET /api/public/v1/branding；GET /api/public/v1/branding/assets?slot=&v=；GET /api/center/v1/branding?hostId=；POST /api/center/v1/branding/update?hostId=；POST /api/center/v1/branding/assets/upsert?hostId=&slot=；POST /api/center/v1/branding/assets/delete?hostId=&slot=（成功204）。上传是**原始图片字节**，非 multipart。完整 DTO 保留公司/产品/登录文案及数组、admin/app title、locale/theme、法律/支持字段、revision/assets/updatedAt，勿做字段子集。
2. 归属是登录 host，不是租户全局一行：品牌 host_id，资产 (host_id,slot)。Hostname→host→默认host，管理保留 hostId。当前 identity 尚无 login-host 仓储，定义窄 BrandingHostResolver 供同一身份权威注入；不得私建第二套登录主机权威或把缺依赖当不存在成功。测试真实两host隔离和未知host默认选择。公共查询失败按旧协议返回默认 profile + X-TLAIC-Branding-Fallback: default；管理失败明确不可用，不能假保存。
3. Profile no-cache、ETag=profile revision+排序slot revision；资产 SHA256 ETag、304、public max-age=300/stale-while-revalidate=86400、Content-Length/nosniff；公开资产只能取当前解析host的已发布槽位，不能凭任意 artifactId 取用户附件。
4. 五槽位 logo/logo_dark/logo_mark/favicon/login_background。Logo≤2MiB/4096边长；背景≤5MiB/8192边长/32Mi像素；favicon≤512KiB/512边长。PNG/JPEG/WebP，ICO仅favicon；拒SVG、错误MIME/魔数、畸形/截断、超限尺寸和无效slot。移植旧 domain/asset_policy 的真实格式语义，所有读偏移先边界校验，勿只信几个头字节。不引入原生包/Go/远程服务；必要额外依赖先在报告给具体理由由 Codex 协调。
5. 管理接口沿用 tenant.manage 权限语义，消费注入的权威 permission port，身份缺失401、有效但无权403、权限依赖故障拒绝，不能把普通 tenant_admin 自动提升为平台管理。事务更新profile/资产记录与持久audit一起提交；Monitor不是audit。审计可为领域事务内持久记录，保持将来审计读者可对接。替换失败保留旧资产，不能出现元数据成功但新字节缺失；确定是否沿用旧DB bytea或复用现有blob端口，给理由，不旁路公开附件授权。没有真实权限/host接线前注册器不能默认allow。

## 标签必须实现

1. 全部POST：/api/v1/tags/list（query过滤分页，body可无）、/api/v1/tags（201）、/api/v1/tags/update?id=（200）、/api/v1/tags/delete?id=（200 {id,status:'deleted'}）。list {data,pagination:{current,pageSize,total}}，默认1/10、上限100，search/type/status/sort/order；完整字段含 label/labelKey/iconKey/avatarUrl/badge/colorTheme/colorHex/type/description/status/sortOrder/usageCount 和时间。
2. 平台共享 global_tags，lower(trim(label))唯一，不另造租户目录。create同label是合并upsert，空/默认字段不覆盖旧细节；update partial区分未传和显式空，冲突由数据库唯一性裁决；delete目录行但不重写模型历史字符串。状态active/disabled，ListByLabels只返active、归一去重，type保持旧10类。
3. list要求有效tenant主体+workspace.access；mutation要求platform.catalog.manage并在服务层复验。权限端口不可默认allow；内存fixture的明确授权不是生产接线。与品牌同样记录实际变更持久审计，业务失败不得落成功审计。
4. 标签使用统计必须有真实读者或明确 unavailable，不能一律0假完成。旧 usageCount=未删除模型的 modelTypes/modelFeatures 命中数 + agent_catalog.tags；模型 tagRefs 为标签文本的active解析投影，与route complianceTags无关。定义窄引用查询/TagReader接口和实际当前数据库可用部分，不偷偷猜新表字段。model-gateway和agent-platform当前写入锁未释放，给精确接线增量与未验收维度，后续由Codex安排。同一次列表不要逐标签重复全表扫描。

## 测试与交付

原DTO/原上传方式，匿名公共读/管理401/普通成员403/权限异常零写，双host隔离、revision/ETag/304、资产缓存与头、图片畸形边界/替换失败原字节仍可读，标签case-insensitive并发upsert/partial更新/排序分页/disabled投影/usageCount来源，官方Cordis真实挂载/关闭不另建runtime。PG并发唯一性/事务审计/重启读取测试交集成人执行。所有自有文件定向 tsc/lint/prettier/test 通过后给报告；未接app/host/权限/model tagRefs等逐项如实标明，完整P21a不会仅凭mock关闭。
