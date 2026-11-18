# KeeCo bounded OpenSandbox profile

Build both images from this workspace:

```sh
docker build -f deploy/opensandbox/server.Dockerfile -t keeco/opensandbox-server:resource-v1 .
docker build -f deploy/opensandbox/workspace.Dockerfile -t keeco/opensandbox-workspace:resource-v1 .
```

The test compose and its storage provisioning records are kept with the
internal test deployment and are not distributed in this repository. Use the
server image in that compose, and set `opensandbox.image` to
`keeco/opensandbox-workspace:resource-v1`. Pin resulting image digests for releases.
The pinned server patch deliberately fails its build when upstream source layout
changes. The workspace contains the matching execd; runtime injection into the
read-only root is disabled. Arbitrary workspace images without matching execd
fail health checks. Privileged bwrap overrides are rejected.

Each workspace has 1 CPU, 1 GiB memory without swap (requested by the adapter),
256 PIDs (server TOML), 1024 file descriptors per process, 64 MiB per file,
256 MiB workspace, 64 MiB tmp, 16 MiB run and 16 MiB shared memory. Root is read-only;
Docker logs rotate at 2 × 10 MiB. Filesystem quotas are kernel tmpfs limits, including
multi-file writers and identity-aware file API operations. Sandbox TTL deletes
these ephemeral volumes; durable user artifacts must be published through KeeCo.

The API profile separately bounds CPU/RSS/PIDs/FD/tmp/logs. Logical artifact
admission alone does not constrain arbitrary host writers; test deployment uses
the dedicated filesystems described below. Trusted Cordis plugins share the
plugin-host process's failure domain.

2026-10-13 deployment update: the ingress supervisor and trusted Cordis host now
run in separate processes. Plugins still share the host process; this is not
per-plugin isolation. Test persistent mounts now have separate bounded ext4
filesystems; the storage provisioning setup is part of the same internal test
deployment records. The OpenSandbox
control service also has CPU/memory/PID/FD/tmp/log limits in the test compose.
The deployment and isolated image evidence are recorded in
the continuation report（本地记录，不随源码分发）.
