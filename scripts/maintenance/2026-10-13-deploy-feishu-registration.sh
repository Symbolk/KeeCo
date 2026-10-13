#!/usr/bin/env bash
set -euo pipefail
umask 077
# The supervised build/verify/deploy job may already own this same lock FD.
if [ "${KEECO_DEPLOY_LOCK_HELD:-}" = 1 ]; then
  test "$(readlink /proc/self/fd/9)" = /tmp/keeco-production-deploy.lock
else
  exec 9>/tmp/keeco-production-deploy.lock
fi
flock -n 9
base=/mnt/deploy/keeco-feishu-registration-20261013
old_image=keeco:cordis-composition-20261012
new_image=keeco:feishu-registration-20261013
expected_release=independent-execution-18bef8c1ee3d
test "$(docker inspect keeco-production-api --format '{{.Config.Image}}')" = "$old_image"
# Wait for long-running business tasks before entering maintenance.
# Then fence new traffic and drain model requests without interrupting streams.
active_before=$(docker exec tongminglaic-postgres psql -X -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic -Atc "SELECT (SELECT count(*) FROM keeco.agent_attempts WHERE status='running')+(SELECT count(*) FROM keeco.agent_runs WHERE status NOT IN ('succeeded','failed','canceled'))")
if [ "$active_before" != 0 ]; then
  echo "Production is busy; no change made."
  exit 75
fi
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e '
import fs from "node:fs";import assert from "node:assert/strict";
const m=JSON.parse(fs.readFileSync("release-manifest.json"));assert.equal(m.release,process.argv[1]);
const r=JSON.parse(fs.readFileSync("/evidence/validation/image-validation.json"));
assert.equal(r.release,m.release);assert.ok(r.passed&&r.schemasRemoved);
const cleanup=JSON.parse(fs.readFileSync("/evidence/validation/cleanup.json"));assert.ok(cleanup.infrastructureRemoved);assert.equal(cleanup.exitCode,0);
const before=JSON.parse(fs.readFileSync("/evidence/base-manifest.json"));
const old=new Map(before.sourceFiles.map(s=>[s.file,s.sha256]));assert.equal(before.sourceFiles.length+1,m.sourceFiles.length);
assert.deepEqual(m.sourceFiles.filter(s=>old.get(s.file)!==s.sha256).map(s=>s.file).sort(),fs.readFileSync("/evidence/files.txt","utf8").trim().split("\n").sort());
console.log(JSON.stringify({verifiedRelease:m.release,sourceChanges:8,isolatedImageValidation:true}));' "$expected_release"

docker image inspect keeco:feishu-registration-rollback-20261013 >/dev/null
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";import assert from "node:assert/strict";const sql=fs.readFileSync("/evidence/production-migration.sql","utf8");assert.ok(sql.includes(fs.readFileSync("migrations/0250_feishu_account_registration.sql","utf8")));'
docker exec tongminglaic-postgres pg_dump -U tongminglaic -d tongminglaic --schema-only --schema=keeco | gzip > "$base/schema-before.sql.gz"
test -s "$base/schema-before.sql.gz"
sudo -n cp /etc/systemd/system/keeco-production.service "$base/service-before.service"
docker exec tlaic-edge-1 wget -qO- http://127.0.0.1:2019/config/ > "$base/caddy-before.json"
docker run --rm --user 1000:1000 -v "$base:/evidence" "$new_image" node --input-type=module -e '
import fs from "node:fs";const config=JSON.parse(fs.readFileSync("/evidence/caddy-before.json"));let count=0;
for(const server of Object.values(config.apps.http.servers))for(const route of server.routes){const hosts=route.match?.flatMap(m=>m.host??[])??[];if(!hosts.includes("platform.tlaic.ac.cn")&&!hosts.includes("gateway.internal"))continue;count++;route.handle=[{handler:"static_response",status_code:503,headers:{"Retry-After":["30"]},body:"KeeCo update in progress. Please retry shortly.\n"}];}
if(count!==2)throw Error("Unexpected edge routes");fs.writeFileSync("/evidence/caddy-maintenance.json",JSON.stringify(config),{mode:0o600});'
docker cp "$base/caddy-before.json" tlaic-edge-1:/tmp/feishu-registration-before.json
docker cp "$base/caddy-maintenance.json" tlaic-edge-1:/tmp/feishu-registration-maintenance.json
restore_edge() { docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/feishu-registration-before.json http://127.0.0.1:2019/load; }
changed=0
migrated=0
recover() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ] && [ "$changed" -eq 1 ]; then
    if [ "$migrated" = 1 ]; then
      sudo -n cp "$base/service-rollback.service" /etc/systemd/system/keeco-production.service
    else
      sudo -n cp "$base/service-before.service" /etc/systemd/system/keeco-production.service
    fi
    sudo -n systemctl daemon-reload
    sudo -n systemctl restart keeco-production
    for i in $(seq 1 30); do curl -fsS http://127.0.0.1:14310/health/ready > "$base/rollback-readiness.json" && break; sleep 2; done
  fi
  restore_edge
  exit "$result"
}
trap recover EXIT
docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/feishu-registration-maintenance.json http://127.0.0.1:2019/load
drained=0
for i in $(seq 1 90); do
  active=$(docker exec tongminglaic-postgres psql -X -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic -Atc "SELECT (SELECT count(*) FROM keeco.request_traces WHERE completed_at IS NULL)+(SELECT count(*) FROM keeco.monthly_quota_reservations WHERE state='reserved')+(SELECT count(*) FROM keeco.agent_attempts WHERE status='running')+(SELECT count(*) FROM keeco.agent_runs WHERE status NOT IN ('succeeded','failed','canceled'))")
  if [ "$active" = 0 ]; then drained=1; break; fi
  sleep 2
done
test "$drained" = 1
docker exec tongminglaic-postgres psql -X -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic -Atc "SELECT provider,count(*),md5(string_agg(id||identity_user_id||open_id||external_org_id,',' ORDER BY id)) FROM keeco.identity_external_identities GROUP BY provider" > "$base/legacy-bindings-before.txt"
docker run --rm --user 1000:1000 -v "$base:/evidence" "$new_image" node --input-type=module -e '
import fs from "node:fs";const source=fs.readFileSync("/evidence/service-before.service","utf8");
if(source.split(process.argv[1]).length!==2)throw Error("Unexpected unit image reference count");
fs.writeFileSync("/evidence/service-after.service",source.replace(process.argv[1],process.argv[2]),{mode:0o600});
fs.writeFileSync("/evidence/service-rollback.service",source.replace(process.argv[1],"keeco:feishu-registration-rollback-20261013"),{mode:0o600});' "$old_image" "$new_image"
# Stop all production writers before taking the migration admission lock.
changed=1
sudo -n systemctl stop keeco-production
docker exec -i tongminglaic-postgres psql -X -qAt -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic < "$base/production-migration.sql" > "$base/migration.json"
migrated=1
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";import assert from "node:assert/strict";assert.deepEqual(JSON.parse(fs.readFileSync("/evidence/migration.json")).applied,["0250_feishu_account_registration.sql"]);'
sudo -n install -m 0644 "$base/service-after.service" /etc/systemd/system/keeco-production.service
changed=1
sudo -n systemctl daemon-reload
sudo -n systemctl restart keeco-production
healthy=0
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:14310/health/ready > "$base/readiness.json"; then healthy=1; break; fi
  sleep 2
done
test "$healthy" = 1
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";if(JSON.parse(fs.readFileSync("/evidence/readiness.json")).release!==process.argv[1])throw Error("Wrong live release")' "$expected_release"
test "$(docker inspect keeco-production-api --format '{{.Image}}')" = "$(docker inspect "$new_image" --format '{{.Id}}')"
docker exec tongminglaic-postgres psql -X -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic -Atc "SELECT provider,count(*),md5(string_agg(id||identity_user_id||open_id||external_org_id,',' ORDER BY id)) FROM keeco.identity_external_identities GROUP BY provider" > "$base/legacy-bindings-after.txt"
cmp "$base/legacy-bindings-before.txt" "$base/legacy-bindings-after.txt"
restore_edge
curl -fsS https://platform.tlaic.ac.cn/health/ready > "$base/public-readiness.json"
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";if(JSON.parse(fs.readFileSync("/evidence/public-readiness.json")).release!==process.argv[1])throw Error("Wrong public release")' "$expected_release"
date -Is > "$base/deployed-at"
trap - EXIT
cat "$base/public-readiness.json"
