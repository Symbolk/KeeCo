# Isolated edge-cloud development

For daily development, follow [CONTRIBUTING.md](../../CONTRIBUTING.md). This directory describes a separate PostgreSQL cloud node and a personal desktop host with its own SQLite database.

## Cloud node

1. Copy `cloud-node.yaml.example` to `cloud-node.local.yaml` in this directory. Set the PostgreSQL password and S3 credentials to the values configured for the disposable Compose services. Keep the local file outside Git.
2. From this directory, run `docker compose -f compose.edge-cloud.yaml up -d postgres rustfs`. Create the configured S3 bucket on the isolated RustFS service.
3. Run `docker compose -f compose.edge-cloud.yaml --profile edge-cloud up --build -d`. The migration and API containers mount the same read-only configuration. The API starts after migrations complete. Check readiness at `http://127.0.0.1:4311/health/ready`.

The example uses secure cookies for browser access through a TLS proxy. The HTTP readiness endpoint can be checked directly. Use the Web development instructions in the contributor guide to sign in over local HTTP.

## Personal node

The desktop host starts the personal backend and establishes the owner session through its private control channel. `personal-node.yaml.example` shows the settings for this backend. Give each host an exclusive absolute `personal.dataRoot` and use the same loopback port in `server.port` and `identity.localOrigin`. Set `personal.admissionRuns` to enable the durable run ledger and recovery.
