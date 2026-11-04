# tlaic-dev test deployment

Public origin: `https://testplatform.tlaic.ac.cn`.

The test deployment runs the KeeCo API and independent worker behind a Caddy edge, with OpenSandbox for sandboxed execution.
The API serves the built frontend, HTTP APIs, and WebSockets on port 4310.
It uses the existing `tongminglaic` Docker network and the existing PostgreSQL,
Redis, RustFS, and Caddy certificate volumes. Database state remains in the
`keeco` schema; legacy `public` schema data is not removed.

## Desktop installer downloads

The edge serves `/downloads/` directly from the read-only
`${KEECO_SHARED}/desktop-downloads` mount, independently of the API. Publish only
reviewed public installers, installation notes and SHA-256 checksums there;
never use the private config, business attachments, or credentials directory.
Versioned releases live under `desktop/v<version>/`. Desktop releases use one
canonical SemVer everywhere (major/minor/patch each 0–999). As of 2026-11-04,
both macOS DMGs and the Windows x64 EXE are available in `desktop/v0.0.20-beta/`.
Both Mac apps passed Developer ID, notarization, Gatekeeper, isolated installation
and restart checks. The Intel package ran via Rosetta on Apple silicon.
Windows installer and payload integrity passed. Native Windows installation,
DPAPI, restart and uninstall remain pending. Android uses the `0.0.20-beta` APK
at `mobile/android/` following an isolated emulator upgrade from `0.0.16-beta`.
Retain previous releases while native acceptance is pending. Channel plans,
download catalogs and signed update metadata use the artifact's exact version. Historical `0.1.0-beta.N` versions are
higher under SemVer, so moving them to this reset series requires a complete
installer and separate upgrade acceptance, without automatic downgrades.
Upload into a separate
staging directory outside this mount, verify every SHA-256 on the server, then
rename into a new version directory atomically. Never replace a published binary.
Directory listings allow testers to choose their platform; EXE/DMG responses
use `Content-Disposition: attachment` and support HTTP Range downloads.

When first adding the mount, use a new edge deployment directory with a saved
copy of the previous edge configuration and image reference. Validate Caddy
before replacing only the edge container (`compose up -d --no-deps edge`);
keep the API, databases and local development processes running. Verify HTTPS
downloads, byte-range responses, missing-file 404, and existing API health.

The 2026-10-29 distribution decision uses **DMG for full Mac desktop testing**
and TestFlight for iPhone/iPad. Do not distribute the iOS-on-Mac compatibility
app as the Mac desktop product. MAS build artifacts are experimental and must
not enter the public desktop catalog.

The desktop release sequence, updated by the user on 2026-10-20, is:

1. Build complete Windows EXE and macOS DMG installers for a recorded source
   version and run isolated acceptance. Record the actual results, including
   tester-owned or pending platform checks; never infer installation success
   from a successful build.
2. Publish the complete installers to the versioned test-server directory using
   the staging and checksum procedure above. Verify full-file SHA-256, HTTPS
   downloads, attachment headers and byte-range responses.
3. Publish installation instructions, known issues, checksums and actual
   acceptance status in the same test-server version directory. Atomically
   update the client-facing download catalog and verify its links. Do not create
   or update Gitee Releases, attachments or download links; existing Gitee
   records stay unchanged. Testers must not need to merge split archives.
4. After the new version passes acceptance and publication verification, delete
   the superseded test-server public version directory.
   Confirm the old installer URLs return 404 and the
   new downloads still work. If acceptance or publication fails, retain the old
   version. This cleanup does not delete Git tags, source history or business data.

## Desktop update channel metadata

`scripts/release/desktop-channel.mjs` prepares the public `downloads.json` and
signed `<platform>-<arch>.json` under `desktop/channels/beta/` (or `stable/`).
The Caddy download route permits credential-free public catalog reads and marks
channel metadata `no-store`; business APIs keep their existing policy. Versioned
EXE/DMG, update ZIP and blockmaps stay immutable under `desktop/v<version>/`.
Upload every referenced artifact, verify full hashes and Range responses, and
complete isolated native update acceptance **before** atomically promoting the
JSON pointers. Never publish the generator's local `publication-plan.json` or
private keys. Candidate channels live under `desktop/channels/acceptance/` and
must never replace active metadata. When cleaning old releases as specified
above, preserve the active channel pointers and understand that an old client's
missing blockmap causes a verified full download. See the
[desktop build/update instructions](../../apps/desktop/README.md#app-downloads-and-updates-2026-10-20).

## Operator configuration

Keep a private Compose environment file outside Git with `KEECO_IMAGE` (an
immutable commit tag), `KEECO_SHARED` (an absolute private directory),
`KEECO_EDGE_IPV4` (the reserved Caddy IPv4 address on `tongminglaic`), and
optionally `KEECO_EDGE_IMAGE` (the pinned Caddy image ID). The shared directory
contains `config.yaml` and `artifacts/`; neither belongs in the image or Git.

Set the API’s `server.trustedProxyAddresses` to include that exact edge address. Verify that a cookie-free POST from the public HTTPS origin to `/api/v1/auth/management-session` returns 401 and a foreign origin returns 403 after each cutover.

The configuration must bind the API to `0.0.0.0:4310`, use
`runtime.deploymentMode: standard` and `maxConcurrentAttempts: 1`,
set `identity.cookieSecure: true`, and point artifacts at `/app/.local/artifacts`.
Remove the local Vite upstream (`dev.ui: null`). Use Docker-reachable database,
Redis, and object-storage addresses while retaining existing encryption keys.
Set a distinct `runtime.authority` for each independent service (for example
`keeco-api-test` and `keeco-worker-test`). This is a persistent logical service
name, not an IP address, machine identifier or secret. A restarted/moved
service retains its authority; two live processes cannot own the same one.
`runtime.workerId` identifies diagnostic receipts only. The test API and worker use the test server's private PostgreSQL and resource configuration.
Daily desktop development uses its own SQLite data and OS keychain. Building, migrating
and starting the Web test environment require no desktop account connection. Exercise
an actual Web model call through the Web gateway with a separately authorized test
principal when verifying model execution; record that outcome separately from startup.
Standard mode takes a shared schema admission lock plus an exclusive lock
for its logical execution authority. Do not bypass either lock.

New attachment bytes use the same test RustFS S3 bucket `keeco-artifacts`,
prefix `artifacts`, configured under `artifacts.s3` for the test API and worker. With S3
configured, `artifacts.directory` retains local harness package files; local
working directories need not match. Migrating old local attachments is not
required. Live session previews remain in the accepting API. Other APIs can
read durable shared events without consuming that API's execution work.

The image runs as UID 1000, which must own the artifact and project-workspaces
directories and be able to read the private configuration. Set `KEECO_DOCKER_GID`
to the group of `/var/run/docker.sock`. The trusted API gets that socket and a
Docker CLI; project command containers never receive the socket. Treat API
access to the daemon as host-level infrastructure authority.

For project execution, build `deploy/project-runtime.Dockerfile` as an immutable
release-tagged image on the same daemon. Set `projects.sandboxImage` to that tag
and `projects.workspacesDirectory` to the absolute host path
`${KEECO_SHARED}/project-workspaces` in the private YAML. Compose mounts that
directory at the identical path. Commands run without network access, with only
the individual project bound to `/workspace`; unavailable Docker or image
refuses execution. Keep the runtime image alongside its matching API release.

## Release and cutover

### OpenSandbox agent runtime

The `opensandbox` service uses the official `opensandbox/server:release-1.1.1`
image and Docker backend. Copy `opensandbox.toml.example` to the private shared
directory as `opensandbox.toml`, insert a cryptographically random API key,
and create `opensandbox-state/`. Keep this file readable only by the operator.
Use the matching `release-1.1.1` execd and egress images; the older `v1.1.0`
execd image does not support the SDK's identity-aware file API.

Add this block to private API YAML (never commit the real key):

```yaml
opensandbox:
  domain: host.docker.internal:8090
  protocol: http
  apiKey: <same private key as opensandbox.toml>
  image: python:3.12-slim
  timeoutSeconds: 900
  commandTimeoutMs: 30000
  readyTimeoutSeconds: 60
  maxOutputBytes: 65536
  maxSandboxes: 8
```

Pin image digests in operator configuration for reproducible deployment.
The old `sandbox` block and `opensandbox` block are mutually exclusive.
The Cordis `ctx.sandbox` plugin owns the normal Runtime execution target,
startup verification, per-run environments and cleanup; debugging uses that
same runtime. Model credentials remain in KeeCo's governed model gateway.

The control API binds only loopback and the Docker bridge gateway. If the
gateway is not `172.17.0.1`, set `KEECO_DOCKER_GATEWAY` and update both
`docker.host_ip` and `docker.publish_host` in the private TOML. The control
service needs Docker socket authority; the agent environments never receive
that socket, host directories or API credentials. The egress sidecar uses
`dns+nft` to deny outbound traffic, including direct IP connections.

The API performs a real create/execute/policy check before admitting sandbox
runs. Server failure leaves sandbox admission unavailable. Environments are
destroyed on cancellation, completion and shutdown, with a finite server TTL
for crashes. A restarted API refuses to replace a previously used workspace
with an empty one; start a new debug run in that case.

### Isolated Web image check

From the source checkout used to build the image, run
`bash deploy/test/smoke.sh "$KEECO_IMAGE" 0332`. Set the last argument to the
four-digit migration version currently deployed. The script requires Node 24,
Docker, PostgreSQL 17 (`postgres:17-alpine`), and the Caddy edge image (`KEECO_EDGE_IMAGE`, default `caddy:2.10.2`). It creates its own
internal network, database, shared attachments, keys and cookies, publishes no
ports and removes these resources on exit.

The check upgrades a seeded schema to the packaged head, verifies the release
identity and packaged file hashes, starts the API and independent worker, and
exercises registration, login state, project creation, session input replay,
notifications and search. It serves the checked-in Caddyfile with a temporary private CA and verifies HTTPS, a bundled asset, and issuing, reading and revoking an isolated administrator credential through the edge. A cross-origin issue request must be denied. It checks that the worker survives API shutdown and
can drain separately. Actual provider execution uses the Web gateway and is
verified separately with an authorized test principal.

### Deployment steps

1. Build `deploy/Dockerfile` from a recorded, immutable source snapshot. Check the
   frontend and server build and record any failing test cases.
   If the host has slow access to npm, supply a reachable registry with
   `--build-arg NPM_CONFIG_REGISTRY=https://registry.npmmirror.com`; `npm ci`
   still enforces the committed lockfile and package integrity hashes.
   If Docker injects a host-only proxy such as `127.0.0.1`, explicitly clear
   `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and their lowercase variants with
   empty `--build-arg` values; a container cannot use the host loopback proxy.
   Before building, run `npm run release:manifest` in the exact source snapshot.
   The image verifies that source digest, builds all artifacts, and embeds its
   actual release manifest. Dependency pruning must not rewrite the committed
   lockfile; the image verifies the source digest again after build/pruning.
   Use a new immutable release directory and image
   tag; never replace the contents of an older named release.
2. Record the old application containers and restart policies. Back up the
   old Caddy configuration and current deployment metadata.
3. For database migrations, stop every writer of the target test schema and acquire
   its exclusive admission lock. The daily SQLite desktop host runs independently.
   Back up the `keeco` schema using a custom-format `pg_dump`,
   validate its archive list, and copy the artifact directory. Archive-list
   validation is not a full restore drill.
4. Run the image's CLI `db migrate --config /app/config/test.yaml` using the
   private configuration. An identity-rename cutover additionally requires
   its explicit migration flag after writers have stopped and backup exists.
5. Start the test API and its configured worker. Verify
   `/health/live`, `/health/ready`, the SPA,
   and unauthenticated API behavior. A published composition requires its
   exact publication ID; do not discard existing publication state.
   Startup and readiness require the complete release migration history and
   checksums. Verify the returned `release` identity and a real session/tool
   flow while both services are online. Confirm all claims stay with the
   accepting service. Readiness alone is not business-flow acceptance.
6. Stop the old edge, start the new edge, and verify HTTPS through the public
   domain, including a built JS asset and the health endpoints.
7. Stop the recorded old platform application containers and set their restart
   policy to `no`. Keep PostgreSQL, Redis, RustFS, monitoring, and unrelated
   projects running. Preserve the stopped containers and backups for recovery.

## Recovery

Before switching back, stop the new API and edge to release the runtime lock
and public ports. Restore the recorded edge/application containers and their
restart policies. Do not start an old KeeCo binary against an incompatible
migrated schema: evaluate migration compatibility and use the schema/artifact
backup if rollback requires data restoration.

## 插件在线配置与运行密钥

在线配置使用 `${KEECO_SHARED}/plugin-configuration` 持久目录（宿主 UID/GID 1000，目录 0700），映射到 `/var/lib/keeco/plugin-configuration`。在运行 YAML 中显式设置：

```yaml
pluginConfigurationFile: /var/lib/keeco/plugin-configuration/settings.plugins.enc
credentialsFile: /run/keeco-credentials/secrets.json
```

配置文件为 AES-256-GCM 密文，写入权限 0600；镜像更新不会删除设置。部署级配置保存后标为待重启，API 下次启动加载；其他使用同一配置的进程也需要重新启动。渠道凭据仍保存在数据库原有加密凭据表中。

密钥由 `keeco-test-credentials.service` 从 `/etc/credstore.encrypted/keeco-test-secrets` 解密到 `/run/keeco-test-credentials/secrets.json`。安装并启用该 unit，使用 `systemd-creds encrypt --with-key=host --name=secrets.json` 将现有主密钥、所有历史解密密钥和既有兼容 pepper 导入系统凭据库；仅在内存管道中传递明文。首次迁移不得重新生成或丢弃已有密钥。凭据 JSON 字段为 `masterKey`、`previousMasterKeys`，以及需要时的 `legacyKeyPepper`、`legacyPasswordPepper`。运行 YAML 移除对应内嵌秘密后再设置 `credentialsFile`，两种来源不能并存。

先确认凭据服务 active、容器 UID 1000 可读取 0600 凭据、持久目录可写，再切换镜像。unit 在主机启动时先于 Docker 准备凭据；不要把 `/run` 的明文文件复制进源码、镜像、发布包或普通配置导出。系统加密凭据与宿主保护密钥由运维管理，迁机时须按系统凭据恢复流程处理，不能只复制密文业务配置。

## Static asset admission

The GET/HEAD `/assets/*` proxy uses its own HTTP transport pool with at most
eight upstream connections and four-second keep-alive. This queues module
preload bursts below the supervised API host's 32 concurrent socket-transfer
limit, while API and WebSocket traffic retain their separate transport. Do not
raise or remove host admission limits to make browser startup pass. Validate
and gracefully reload Caddy, then check repeated fresh browser loads and
concurrent pages for failed assets; `/health/ready` alone is insufficient.

## 数字分身常驻 Worker 与后台通知

完整版本通过隔离验收后，可将 `worker.compose.yaml` 加入同一次 Compose 部署。
`worker.yaml` 由部署方在私有目录准备，沿用当前 API 的数据库、附件、模型加密密钥、
插件配置和受控 `credentialsFile`；`runtime.authority` 必须是独立且稳定的值，
例如 `keeco-companion-worker`，不能与 API 重复。Worker 不依赖 API 容器启动，
不开放 HTTP 端口，SIGTERM 先排空当前工作，进程退出后由 Compose 重启。
启动前两个配置都必须通过同一版本的 schema admission，不得跳过迁移检查。
也为 Worker 指定独立的 `runtime.workerId`；不要直接复制 API 的进程标识。

API 和 Worker 同时配置以下选项才提供浏览器后台通知：

```yaml
notificationPush:
  subject: https://testplatform.tlaic.ac.cn
  publicKey: <VAPID 公钥，base64url>
  privateKeyFile: /run/keeco-credentials/notification-push-private-key
```

使用 `web-push` 的 `generateVAPIDKeys()` 生成一对新密钥，将私钥交由现有操作系统
凭据管理流程保管，运行时文件只允许所有者读取；不要输出到日志、源码或配置导出。
API 与 Worker 使用同一对密钥。更换 VAPID 公钥后，浏览器需要通过“启用浏览器通知”
重新登记；不要假设旧订阅自动采用新公钥。订阅内容使用既有 SecretsBox 加密，
不能用开发固定密钥接入真实用户。

用户在数字分身设置保存“系统通知”后，可为当前浏览器启用通知；该步骤会触发浏览器
权限请求，拒绝时不会宣称成功。订阅绑定当前登录，退出、登录失效、密码版本变更、
设备撤销或账号停用后，后台投递停止。推送仅包含通用提醒与会话定位，正文仍须登录读取。
`accepted` 只表示推送服务接收，并不证明设备显示；系统限制及浏览器后台运行策略需实际设备验收。

验收必须覆盖 API 停止后 Worker 继续唤醒、Worker 强制退出后租约恢复、无重复输入、
撤销后无新投递、推送服务 410 清除订阅与 429 有界重试。不可将进程存活或 HTTP 健康
检查代替上述业务验收。当前机制只消费同一云端账本的目标，不自动上传本地目标或合并账号。

### 云端持续目标（2026-10-25）

API 与独立 Worker 都配置 `companionWorkerAuthority: keeco-companion-test`，Worker 的
`runtime.authority` 使用同一值，API 使用自身独立 authority。只有匹配的 Worker 唤醒分身目标；
它在会话恢复通道中写入心跳，迁入目标前须有 90 秒以内的心跳。服务以 `unless-stopped` 重启，
不依赖 API 容器。每次发布仍须验证源端和 API 离线、执行中强制终止及重启，不能仅看容器存活。

受控凭据服务不能新增明文文件时，可在服务器进程内使用既有 `SecretsBox` 将 VAPID 私钥
AES-256-GCM 加密，AAD 使用 `notificationPushKeyAad(publicKey)`。密文保存为 0600 的
`notification-push.sealed`；主密钥继续由既有 `credentialsFile` 提供，不进入 YAML 或日志。
两份配置设置 `notificationPush.privateKeyEncoding: sealed`、
`privateKeyFile: /app/config/notification-push.sealed`，部署叠加
`worker-sealed-push.compose.yaml`。轮换保留旧主密钥并用同一公钥验证解密；更换 VAPID 对后浏览器需重新订阅。

日常本地已使用独立 SQLite；云端 schema 升级只停止实际连接此云端库的 API/Worker，
不停止、不切换工作区的桌面服务。云端接收开关只授权同账号的已认证设备迁移显式目标；
连接不同账号须先走认领，不能按名称合并。文本目标可迁，附件、额外执行资源或未结算调用
须在迁移前明确拒绝，不静默遗漏。源端显示“待云端确认”时尚不能宣称关机续行准备完成。

### 当前公共测试云运行位置

2026-11-04 09:10（北京时间），公共测试 Web/API/Worker 已部署提交 `4000af3ab`，发布标识 `independent-execution-c8d0095f9772`，镜像 `keeco:test-4000af3ab`。
当前 Compose 位于 `/mnt/user/zhoupeng/keeco-test/releases/test-20261104-4000af3ab/deploy/test`，
环境文件为 `/mnt/user/zhoupeng/keeco-test/shared/deployments/test-20261104-4000af3ab/compose.env`。
沿用私有 API/Worker 配置及 Caddy，无数据库迁移。前版 `test-20261104-5b86f5234bef` 的镜像与配置保留供回滚。
隔离冒烟和公网发布核验通过；全量测试未全部通过，具体失败及真实模型未验收范围见[本次部署记录](../../docs/reviews/2026-11-04-current-test-deployment.md)。

### 2026-11-04 先前部署

2026-11-04 08:45（北京时间），公共测试 Web 已切换至 `independent-execution-5b86f5234bef`。API 与 Worker 使用 `keeco:web-qual-5b86f5234bef`。
当前 Compose 位于 `/mnt/user/zhoupeng/keeco-test/releases/test-20261104-5b86f5234bef/deploy/test`，
环境文件为 `/mnt/user/zhoupeng/keeco-test/shared/deployments/test-20261104-5b86f5234bef/compose.env`。
API 配置仍挂载自 `test-20261104-27d04c7a1728-proxy` 的私有部署目录，Caddy 沿用固定地址。本次无数据库迁移。
上一版 `test-20261104-8b6ff92a3b12`（04:19 的管理台版本）及其环境文件保留供回滚。本次仅发布企业会话查询与工具授权明细相关的 5 个文件。
[管理后台验收](../../docs/reviews/2026-11-04-web-admin.md)记录会话监控、模型请求关联及真实推理的验收范围。
[应用商店验收](../../docs/reviews/2026-11-04-web-store-demo.md)记录目录可见内容与 Web 启动能力的边界。

2026-11-04 02:59（北京时间）更新了上一版的入口代理配置。当时的 Compose 路径为
`/mnt/user/zhoupeng/keeco-test/releases/test-20261104-27d04c7a1728-proxy/deploy/test`，
使用 `/mnt/user/zhoupeng/keeco-test/shared/deployments/test-20261104-27d04c7a1728-proxy/compose.env`。
Caddy 固定为 `172.18.0.6`，API 配置挂载自该环境文件同目录的 `api.yaml`。

2026-11-04 02:53（北京时间）管理后台 Web 更新已部署至 `independent-execution-27d04c7a1728`。
API 和 Worker 使用 `keeco:web-qual-27d04c7a1728`。清单、Compose 和隔离冒烟记录位于
`/mnt/user/zhoupeng/keeco-test/releases/test-20261104-27d04c7a1728`，环境文件和切换前配置位于
`/mnt/user/zhoupeng/keeco-test/shared/deployments/test-20261104-27d04c7a1728`。
沿用既有 Caddy 和 0382 数据库。上一版本及其 Compose 配置保留。

### 历史测试部署

2026-11-04 01:49（北京时间）已切换至 `independent-execution-f8ceb48254f1`。
API 和 Worker 使用测试服务器已验证的 `keeco:web-qual-f8ceb48254f1` 镜像。
发布清单及 Compose 文件位于 `/mnt/user/zhoupeng/keeco-test/releases/test-20261104-f8ceb48254f1`；
环境文件和停写备份位于 `/mnt/user/zhoupeng/keeco-test/shared/deployments/test-20261104-f8ceb48254f1`。
Compose 项目为 `keeco-companion-test`，沿用既有 Caddy 与私有运行配置。
测试库由 0332 升至 0382；恢复旧版前须处理数据库版本和切换后产生的数据。

上一版本为 `keeco:test-20261029-49845cca`，详见[历史部署记录](../../docs/releases/test-2026-10-29.md)。
以下 2026-10-27 的路径仅用于历史恢复。

2026-10-27 的 `0.0.16-beta` 部署使用 Compose 项目 `keeco-companion-test`，运行源码提交为 `8d1f53ed`，不可变源码位于服务器
`/mnt/user/zhoupeng/keeco-test/releases/test-0-0-16-beta-8d1f53ed`，镜像为 `keeco:test-0-0-16-beta-8d1f53ed`。
本轮环境文件和切换备份位于私有目录
`/mnt/user/zhoupeng/keeco-test/shared/deployments/test-0-0-16-beta-8d1f53ed`。
`runtime.compose.yaml` 继续挂载 `shared/deployments/companion-cloud-20261025` 中既有 API/Worker 配置与密文推送密钥；不要删除该目录或重新生成主密钥。
在该发布目录的 `deploy/test` 内运行：

```sh
docker compose --env-file /mnt/user/zhoupeng/keeco-test/shared/deployments/test-0-0-16-beta-8d1f53ed/compose.env \
  -p keeco-companion-test -f compose.yaml -f worker.compose.yaml -f runtime.compose.yaml ps
```

修改已有配置后用相同参数加 `up -d` 应用；不得漏掉 `runtime.compose.yaml`，否则会挂载旧配置。
`edge` 重建命令返回时 HTTPS 监听可能尚未就绪；切换检查须等待 `/health/ready` 返回目标发布标识，并对启动期连接拒绝作有界重试，再判断是否回退。
Worker `runtime.leaseTtlMs` 为 10000，当前 CLI 按其一半（五秒）扫描；它是运行轮询节奏，
不替代用户设置的目标检测频率，也不代表模型一直调用。不要通过复制 API 的 authority 配置 Worker。
配置密文依赖现有系统凭据服务；不要直接打印 `compose config`、YAML 或凭据内容。

上一版 `test-0-0-15-beta-28ca9e8f` 的镜像、发布目录和环境文件保留；回退须按同一 Compose 项目同时切换 API 与 Worker，防止两个版本同时写执行账本。
完整部署、业务验收与剩余边界见
[`2026-10-25-companion-cloud-handover.md`](../../docs/reviews/2026-10-25-companion-cloud-handover.md)。
本轮云端部署验收见 [`test-0.0.16-beta.md`](../../docs/releases/test-0.0.16-beta.md)，安装包验收见 [`installers-0.0.16-beta.md`](../../docs/releases/installers-0.0.16-beta.md)。

2026-10-27 的 macOS 会议修复安装包单独更新至 `0.0.17-beta`；本页所列云端 API 部署与 Windows 下载仍为 `0.0.16-beta`。Mac 版本的安装、后台录音和另机验收边界见 [安装包说明](../../docs/releases/installers-0.0.17-beta.md)。旧版目录继续承载有效 Windows 下载，在替代包完成验收前不得清理。
