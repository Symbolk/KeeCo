# tlaic-dev test deployment

Public origin: `https://testplatform.tlaic.ac.cn`.

The test deployment runs one KeeCo API container and a Caddy edge container.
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
canonical SemVer everywhere, currently `0.0.9-beta` (major/minor/patch each
0–999). Use `desktop/v0.0.9-beta/` and
`KeeCo-0.0.9-beta-<os>-<arch>.<ext>`; channel plans, download catalogs and signed
update metadata use the same version. Historical `0.1.0-beta.N` versions are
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
immutable commit tag), `KEECO_SHARED` (an absolute private directory), and
optionally `KEECO_EDGE_IMAGE` (the pinned Caddy image ID). The shared directory
contains `config.yaml` and `artifacts/`; neither belongs in the image or Git.

The configuration must bind the API to `0.0.0.0:4310`, use
`runtime.deploymentMode: standard` and `maxConcurrentAttempts: 1`,
set `identity.cookieSecure: true`, and point artifacts at `/app/.local/artifacts`.
Remove the local Vite upstream (`dev.ui: null`). Use Docker-reachable database,
Redis, and object-storage addresses while retaining existing encryption keys.
Set a distinct `runtime.authority` for each independent service (for example
`keeco-api-test` and `keeco-api-local`). This is a persistent logical service
name, not an IP address, machine identifier or secret. A restarted/moved
service retains its authority; two live processes cannot own the same one.
`runtime.workerId` identifies diagnostic receipts only. Development and test
share business data in the same database/schema, existing encryption keys,
and rate-limit infrastructure; they do not share execution ownership.
Keep both APIs enabled: test deployment does not replace local development.
Standard mode takes a shared schema admission lock plus an exclusive lock
for its logical execution authority. Do not bypass either lock.

New attachment bytes use the same test RustFS S3 bucket `keeco-artifacts`,
prefix `artifacts`, configured under `artifacts.s3` on both instances. With S3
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
3. For database migrations, temporarily stop all KeeCo API/worker writers,
   including the local `com.keeco.api` LaunchAgent: migrations require the
   exclusive schema admission lock. Do not disable local development.
   Back up the `keeco` schema using a custom-format `pg_dump`,
   validate its archive list, and copy the artifact directory. Archive-list
   validation is not a full restore drill.
4. Run the image's CLI `db migrate --config /app/config/test.yaml` using the
   private configuration. An identity-rename cutover additionally requires
   its explicit migration flag after writers have stopped and backup exists.
5. Start the new test API and restore the local development API. Verify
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
