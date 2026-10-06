# Runtime hardening 上线清单：0191–0198、可信包与 API / Worker

本文是静态核查后的操作手册，**没有执行提交、迁移、构建、服务重启或部署**。执行者须先确认目标与维护窗口，填齐下面的参数。命令中的路径均为示例参数，不代表已确认的线上配置。

## 已核实的入口与尚缺的部署信息

- 当前工作区分支为 `test`，核查时 HEAD 为 `e643257`；存在大量共享 WIP（核查时 274 个已跟踪文件修改、47 个未跟踪文件），包括早于本轮的产品/UI/文档修改。不能直接 `git add -A`，不能把 `.local`、私有配置、cookie、产物目录或诊断日志加入提交。
- `deploy/test/README.md` 描述 tlaic-dev 测试环境，并说明它与本地开发 LaunchAgent 共享数据库/schema。这只是仓库记录，**目标是否为该环境尚未确认**；维护窗口必须覆盖所有连接同一 schema 的写进程。
- `deploy/test/compose.yaml` 只有 `api` 和 `edge`，没有 Worker 服务。不能假定 `docker compose restart worker` 可用；Worker 的主机、进程管理器、私有配置路径、实例数量和 workerId 都需确认。
- CLI 支持 `db migrate --through 0198 --config ...`，会取得 schema 独占运行准入锁并核验已应用迁移校验和。不要手工逐个执行 SQL 来绕过锁。
- `scripts/deploy-runtime-trial.mjs` 只允许 `single-process-trial`，不是 standard 多进程环境的上线脚本。
- `api:stage-publication` 负责保存发布归档与新 publication，不会代替管理员切换 publication head。
- 需补齐：目标主机/部署目录、数据库服务名与 schema、所有写者清单、备份与恢复位置、制品仓库/不可变镜像 tag、包清单和审批者、平台管理员组织上下文、静态或 published composition 模式、旧 publication/head、API/Worker 启停命令和流量切换方式。

## 1. 提交边界与不可变发布物

```sh
git status --short
git diff --stat
git diff -- migrations/0191_plugin_trust_and_effective_versions.sql
# 未跟踪迁移需直接审阅；git diff 不会显示未跟踪内容。
git ls-files --others --exclude-standard
# 按 root 最终确认的文件清单逐个暂存，共享文件用 git add -p。
git add -p -- packages apps tests
# 将审阅后的 0191–0198、必要新增源文件/用例及本手册显式加入；不要全量 add。
git diff --cached --stat
git diff --cached --check
git diff --cached
# 只有审阅及统一验证通过后：
git commit -m "fix: harden plugin and session runtime boundaries"
git rev-parse HEAD
```

记录提交 SHA、统一验证报告和失败项处置。构建必须从该提交的干净 checkout/CI 工作区生成，而不是携带其他未提交修改的共享工作区。`deploy/Dockerfile` 会在构建阶段执行仓库构建；按已确认镜像仓库设置 `RELEASE_IMAGE`：

```sh
docker build -f deploy/Dockerfile -t "$RELEASE_IMAGE" .
```

新迁移 CLI 和新摘要算法依赖本次构建产物，故**正式切换前必须先准备新镜像/产物**。最后“重建重启”阶段启用这个已验证的不可变产物，不要在正在运行的 API/Worker 下替换 `dist`。`NPM_CONFIG_REGISTRY` 构建参数仅按目标网络需要设置，不在手册嵌入凭证。

## 2. 维护窗口、备份与迁移 0191–0198

先停止接收新任务，让已绑定的运行完成或进入已记录的人工处置状态，再通过已确认的进程管理器向所有 API/Worker 发送正常停止信号。Worker 退出可能因绑定任务未收尾而持续等待，这是围栏机制，不要用删除 owner/lease 或强杀来假装已释放。必须同时处理共享 schema 的本地 LaunchAgent/其他主机实例。

仅在目标确认为仓库 test Compose 时，示例停止入口为：

```sh
docker compose --env-file "$DEPLOY_ENV_FILE" -f deploy/test/compose.yaml stop api
# Worker / LaunchAgent / 其他 API 使用清单中已确认的管理命令停止。
```

数据库凭证使用主机已有、权限为 0600 的 libpq service/passfile；不要把连接串或密码放在命令参数、日志或本文件。以下 `PGSERVICE`、`PGPASSFILE` 由执行者私下配置，`DB_SCHEMA` 和 `BACKUP_DIR` 明确选择：

```sh
umask 077
mkdir "$BACKUP_DIR"
pg_dump --format=custom --schema="$DB_SCHEMA" --file="$BACKUP_DIR/database.dump" --no-password
pg_restore --list "$BACKUP_DIR/database.dump" > "$BACKUP_DIR/database.contents"
# 同时备份本地 artifacts/package store、配置与部署元数据；S3 使用已确认的快照/版本恢复方案。
```

`pg_restore --list` 只验证归档可列出，不能替代恢复演练。记录旧镜像、启动参数、publication head、包版本与控制版本，保留旧制品。

在**新发布物目录**执行（或使用目标容器等价命令）：

```sh
node apps/cli/dist/index.js db migrate --through 0198 --config "$CONFIG_FILE"
```

仓库 test Compose 的等价一次性入口：

```sh
docker compose --env-file "$DEPLOY_ENV_FILE" -f deploy/test/compose.yaml run --rm --no-deps api \
  node apps/cli/dist/index.js db migrate --through 0198 --config /app/config/test.yaml
```

`DEPLOY_ENV_FILE` 必须已指向新不可变镜像。现网前置迁移若未到 0190 或出现 checksum 差异，停止排查；本手册不授权额外的旧版身份迁移。`--allow-runtime-identity-rename` 不能和 `--through` 组合，也不应为本次上线默认添加。

验证实际迁移记录，预期 0191–0198 各一项、无重复且校验和由 CLI 通过：

```sh
psql -X -v ON_ERROR_STOP=1 -v target_schema="$DB_SCHEMA" <<'SQL'
SET search_path TO :"target_schema";
SELECT name, applied_at FROM keeco_schema_migrations
 WHERE name >= '0191_' AND name < '0199_' ORDER BY name;
SQL
```

迁移含义：0191 建立空白名单、effective_version 与 owner 心跳；0192 允许显式注销时清理退役个人数据；0193 补历史参与者为 Session 成员并保持历史可见性边界；0194 Hub 确认证据与 linked 状态；0195 保存失败/取消输入状态；0196 Session 接管 memory/matter/resources；0197 记录 answering_input_seq；0198 标题来源。0194 前的旧 preview 缺少新证据，必须重新预览再确认。

## 3. 用新算法准备审批摘要并预置白名单

`plugin_trusted_content` 是**部署所有**的白名单，没有租户 HTTP 写入口。键为 `(name, version, content_digest)`；digest 是 64 位小写十六进制，**没有 `sha256:` 前缀**。它与注册元数据的 `digest`、composition archive digest 是不同证据，不能互相代填。

新的 PackageStore 对文件路径长度、路径、字节长度、文件字节一起做 framed digest，重新读取缓存校验内容。同一 name/version 已存在不同摘要时会拒绝，因此本次重发应使用**新的包版本**，包括依赖闭包中受影响的包。保留旧目录和旧记录；不要删除 identity claim、覆盖旧 digest 或把全部历史 trusted 记录直接导入白名单。

为每个已审阅的新包准备：

- `registration.json`：符合 `pluginPackageRegisterSchema` 的 sourceNamespace、packageKey、新 version、元数据 digest、kind、manifest、dependencies；**不得含 trust 字段**。
- `content.json`：`{"files":[{"path":"package.json","contentBase64":"..."}, ...]}`；与审批字节一致，不包含 symlink 或保留文件 `keeco-package.json`。
- name：sourceNamespace 为 `keeco` 时，packageKey 必须是规范 key（例如 `example`），name 为 `@keeco/example`；其他 namespace 的 name 就是 packageKey。

在与目标一致的本次构建环境中，以全新临时 PackageStore 对这些准确字节求摘要（示例保存为发布操作区的 `prepare-trusted-content.mjs`，无需纳入产品代码）：

```js
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PackageStore } from '@keeco/harness';
const registration = JSON.parse(await readFile(process.argv[2], 'utf8'));
const content = JSON.parse(await readFile(process.argv[3], 'utf8'));
const name =
  registration.sourceNamespace === 'keeco'
    ? `@keeco/${registration.packageKey}`
    : registration.packageKey;
const manifestFile = content.files.find((file) => file.path === 'package.json');
if (!manifestFile) throw new Error('package.json required');
const manifest = JSON.parse(Buffer.from(manifestFile.contentBase64, 'base64').toString('utf8'));
if (manifest.name !== name || manifest.version !== registration.version)
  throw new Error('Manifest identity differs from registration');
const temporary = await mkdtemp(join(tmpdir(), 'keeco-trust-approval-'));
try {
  const result = await new PackageStore(temporary).install(
    {
      name,
      version: registration.version,
      source: 'approved-archive',
      approval: {
        kind: 'approved-archive',
        approvedBy: 'release-review',
        approvedAt: new Date().toISOString()
      },
      dependencies: manifest.dependencies ?? {}
    },
    {
      entries: (async function* () {
        for (const file of content.files) {
          const bytes = Buffer.from(file.contentBase64, 'base64');
          if (bytes.toString('base64') !== file.contentBase64)
            throw new Error('Non-canonical base64');
          yield { path: file.path, kind: 'file', size: bytes.length, bytes };
        }
      })()
    }
  );
  console.log(
    JSON.stringify({
      name,
      version: registration.version,
      contentDigest: result.descriptor.contentDigest
    })
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
```

```sh
node prepare-trusted-content.mjs "$PACKAGE_DIR/registration.json" "$PACKAGE_DIR/content.json" > "$PACKAGE_DIR/approval.json"
```

脚本需置于可解析本次 `@keeco/harness` 的发布工作区。审批者确认来源与完整依赖闭包后，使用受控 DB 连接预置**明确选定**的每个三元组（变量从审阅后的 approval.json 读取）：

```sh
psql -X -v ON_ERROR_STOP=1 -v target_schema="$DB_SCHEMA" \
  -v approved_name="$APPROVED_NAME" -v approved_version="$APPROVED_VERSION" \
  -v approved_digest="$APPROVED_DIGEST" -v approver="$APPROVER" <<'SQL'
BEGIN;
SET LOCAL search_path TO :"target_schema";
INSERT INTO plugin_trusted_content(name,version,content_digest,approved_by)
VALUES (:'approved_name', :'approved_version', :'approved_digest', :'approver')
ON CONFLICT (name,version,content_digest) DO NOTHING;
COMMIT;
SQL
```

白名单不自动把注册包变成 trusted。每个依赖也须有匹配字节的审批；仅批准根包不够。

## 4. 重发 trusted 包、更新安装与 publication

上传/提升是 HTTP 能力，迁移后须有一个运行**新发布物**的受限管理 API 可用。先完成备份、迁移和白名单，再用已确认的隔离/维护模式启动该管理入口；不要假定旧 API 在新 schema 上可安全负责重发。如果旧 installation 的恢复因旧摘要失败，应保持 fail-closed 并处置安装升级，不能绕过白名单。具体管理入口托管方式是部署目标的待补项。

使用私有 curl 配置 `ADMIN_CURL_CONFIG` 保存身份 cookie 与 `X-Keeco-Context`；权限必须 0600，禁止 `curl -v` 或输出配置。该上下文必须属于 active 的非 personal/team 组织，用户必须是 DB 中真实 active `system_admin`，并满足路由管理员权限。普通 tenant admin 或 payload 的 `trust: trusted` 都不能提升。

```sh
curl --config "$ADMIN_CURL_CONFIG" --fail-with-body -sS \
  -H 'Content-Type: application/json' --data-binary @"$PACKAGE_DIR/registration.json" \
  "$API_ORIGIN/api/v1/plugin-packages" > "$PACKAGE_DIR/registered.json"
PACKAGE_ID=$(jq -r '.data.id' "$PACKAGE_DIR/registered.json")
curl --config "$ADMIN_CURL_CONFIG" --fail-with-body -sS \
  -H 'Content-Type: application/json' --data-binary @"$PACKAGE_DIR/content.json" \
  "$API_ORIGIN/api/v1/plugin-packages/$PACKAGE_ID/content" > "$PACKAGE_DIR/uploaded.json"
# 上传响应里的 contentDigest 必须等于预审摘要；不一致停止，不自动补白名单。
jq -e --arg expected "$APPROVED_DIGEST" '.contentDigest == $expected' "$PACKAGE_DIR/uploaded.json"
curl --config "$ADMIN_CURL_CONFIG" --fail-with-body -sS -X POST \
  "$API_ORIGIN/api/v1/plugin-packages/$PACKAGE_ID/trust" > "$PACKAGE_DIR/promoted.json"
jq -e '.data.trust == "trusted"' "$PACKAGE_DIR/promoted.json"
```

之后通过现有管理员安装/升级流程绑定新 packageId，读取当前 `controlVersion` 后执行操作，保留 idempotency-key 和结果。`runtime/enable|configure|disable` 使用操作 CAS `controlVersion`；执行绑定使用 `effectiveVersion`。只有 applied 的实际变化才应改变有效版本。不要通过 SQL 改 package_id、effective_version、owner 或强行把 pending/restart-required 当作 applied。升级/回滚采用当前管理员 UI 或已核验路由，不在此虚构尚未提供的 upgrade CLI。

对于 published composition，必须从本次准确构建重新归档完整一方依赖闭包：

```sh
node apps/api/dist/stage-publication-cli.js --config "$CONFIG_FILE" > "$RELEASE_RECORD_DIR/publication.json"
```

该命令只产出/保存新 publicationId。API 和 Worker 必须以**同一个**新 ID 预备其角色，随后管理员调用 `POST /api/v1/plugin-market/compositions/publications/publish`，请求包含 `workspaceId`、`publicationId`、刚读取的 `expectedGeneration`。先 GET `.../publications/head?workspaceId=...` 获取 CAS；角色未 ready、closure 不完整或 CAS 冲突时停止，不直接更新表。旧 ID/已绑定运行不能删除。

## 5. 正式重启、验收与恢复

静态部署使用新发布物的常规命令；published 部署添加同一个 `--publication`：

```sh
node apps/api/dist/index.js --config "$API_CONFIG_FILE" --publication "$PUBLICATION_ID"
node apps/cli/dist/index.js worker --config "$WORKER_CONFIG_FILE" --publication "$PUBLICATION_ID"
```

以上展示进程入口，实际交给已确认的 systemd/LaunchAgent/容器管理器托管。不要在 authenticated 部署添加 `--trusted-local`。API/Worker 各有唯一 workerId，artifact store、数据库 schema、publication 必须匹配。test Compose 当前不传 publication 参数也没有 Worker，启用发布模式须另行审阅部署 override，不能直接复制命令宣称已上线。

验收至少包括：

1. `/health/live`、`/health/ready`、HTTPS/SPA 及未登录权限；健康检查不等于业务可用。
2. 0191–0198 记录存在；白名单仅包含本次批准三元组；DB 包 content_digest 与新 PackageStore 摘要一致；旧表达式/租户自报 trusted 仍被拒。
3. API / Worker 分别实际执行一条选定可信插件任务，验证模型→工具→完成、usage/trace 和 owner 归属；Session 多 Agent、文档上下文与队列后继均可完成。
4. lifecycle configure 被拒不会破坏原有效绑定；升级结果为 applied；重复 idempotency-key 不重复副作用。
5. published 模式 head、active owner 的角色及 generation 正确；停止 Worker 时先 drain 再 release，已绑定运行不被其他 generation 偷领。
6. Hub 重新 preview 后 confirm；Session memory/resources/成员可见性及标题正常。检查维护日志中 lease lost / release failed / content tamper 等失败，不忽略后启动服务。

恢复原则：保留旧镜像、代码提交、DB 归档、artifact/S3 恢复点、publication ID 和管理操作记录。新旧代码不是天然 schema 兼容；0194/0195 新状态及0196资源所有权变化尤其不能假定旧二进制可理解。回切前停止新写者，核对数据一致性及恢复点，再选择前向修复或经演练的 DB+artifact 一致恢复。不得删迁移记录骗旧二进制、改既有迁移 checksum、删新白名单以“修复”恢复失败，或覆盖同版本内容。已完成外部副作用不能靠数据库回滚撤销，应独立记录和对账。
