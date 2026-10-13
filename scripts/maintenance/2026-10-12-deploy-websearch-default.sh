#!/usr/bin/env bash
set -euo pipefail
umask 077
exec 9>/tmp/keeco-production-deploy.lock
flock -n 9
base=/mnt/deploy/keeco-websearch-default-v2-20261012
old_image=keeco:desktop-agent-fix-20261012
new_image=keeco:websearch-default-v2-20261012
expected_release=independent-execution-df1878c2e192
test "$(docker inspect keeco-production-api --format '{{.Config.Image}}')" = "$old_image"
active_before=$(docker exec tongminglaic-postgres psql -X -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic -Atc "SELECT (SELECT count(*) FROM keeco.agent_attempts WHERE status='running')+(SELECT count(*) FROM keeco.agent_runs WHERE status NOT IN ('succeeded','failed','canceled'))")
if [ "$active_before" != 0 ]; then echo "Production tasks remain active; no change made."; exit 75; fi
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e '
import fs from "node:fs";import assert from "node:assert/strict";
const m=JSON.parse(fs.readFileSync("release-manifest.json"));assert.equal(m.release,process.argv[1]);
const r=JSON.parse(fs.readFileSync("/evidence/validation/image-validation.json"));
assert.equal(r.release,m.release);assert.ok(r.passed&&r.schemasRemoved);
const search=JSON.parse(fs.readFileSync("/evidence/validation/websearch-default-check.json"));assert.equal(search.release,m.release);assert.ok(search.passed&&search.schemasRemoved);
const cleanup=JSON.parse(fs.readFileSync("/evidence/validation/cleanup.json"));assert.ok(cleanup.infrastructureRemoved);assert.equal(cleanup.exitCode,0);
const before=JSON.parse(fs.readFileSync("/evidence/base-manifest.json"));
const old=new Map(before.sourceFiles.map(s=>[s.file,s.sha256]));assert.equal(before.sourceFiles.length,m.sourceFiles.length);
assert.deepEqual(m.sourceFiles.filter(s=>old.get(s.file)!==s.sha256).map(s=>s.file).sort(),fs.readFileSync("/evidence/files.txt","utf8").trim().split("\n").sort());
console.log(JSON.stringify({verifiedRelease:m.release,sourceChanges:6,isolatedImageValidation:true}));' "$expected_release"

sudo -n cp /etc/credstore.encrypted/keeco-production-api "$base/api-before.encrypted"
docker run --rm -v /run/keeco-production:/run/keeco-credentials:ro -v "$base/set-default.mjs:/app/set-default.mjs:ro" "$new_image" node set-default.mjs | sudo -n systemd-creds encrypt --name=api.yaml - "$base/api-after.encrypted"
sudo -n chmod 0600 "$base/api-after.encrypted"
sudo -n cp /etc/systemd/system/keeco-production.service "$base/service-before.service"
docker exec tlaic-edge-1 wget -qO- http://127.0.0.1:2019/config/ > "$base/caddy-before.json"
docker run --rm --user 1000:1000 -v "$base:/evidence" "$new_image" node --input-type=module -e '
import fs from "node:fs";const config=JSON.parse(fs.readFileSync("/evidence/caddy-before.json"));let count=0;
for(const server of Object.values(config.apps.http.servers))for(const route of server.routes){const hosts=route.match?.flatMap(m=>m.host??[])??[];if(!hosts.includes("platform.tlaic.ac.cn")&&!hosts.includes("gateway.internal"))continue;count++;if(route.handle.some(h=>h.handler==="static_response"&&Number(h.status_code)===503))throw Error("Another maintenance operation is active");route.handle=[{handler:"static_response",status_code:503,headers:{"Retry-After":["30"]},body:"KeeCo update in progress. Please retry shortly.\n"}];}
if(count!==2)throw Error("Unexpected edge routes");fs.writeFileSync("/evidence/caddy-maintenance.json",JSON.stringify(config),{mode:0o600});'
docker cp "$base/caddy-before.json" tlaic-edge-1:/tmp/websearch-default-before.json
docker cp "$base/caddy-maintenance.json" tlaic-edge-1:/tmp/websearch-default-maintenance.json
restore_edge() { docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/websearch-default-before.json http://127.0.0.1:2019/load; }
changed=0
recover() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ] && [ "$changed" -eq 1 ]; then
    sudo -n cp "$base/api-before.encrypted" /etc/credstore.encrypted/keeco-production-api
    sudo -n cp "$base/service-before.service" /etc/systemd/system/keeco-production.service
    sudo -n systemctl daemon-reload
    sudo -n systemctl restart keeco-production
    for i in $(seq 1 30); do curl -fsS http://127.0.0.1:14310/health/ready > "$base/rollback-readiness.json" && break; sleep 2; done
  fi
  restore_edge
  exit "$result"
}
trap recover EXIT
docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/websearch-default-maintenance.json http://127.0.0.1:2019/load
drained=0
for i in $(seq 1 90); do
  active=$(docker exec tongminglaic-postgres psql -X -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic -Atc "SELECT (SELECT count(*) FROM keeco.request_traces WHERE completed_at IS NULL)+(SELECT count(*) FROM keeco.monthly_quota_reservations WHERE state='reserved')+(SELECT count(*) FROM keeco.agent_attempts WHERE status='running')+(SELECT count(*) FROM keeco.agent_runs WHERE status NOT IN ('succeeded','failed','canceled'))")
  if [ "$active" = 0 ]; then drained=1; break; fi
  sleep 2
done
if [ "$drained" != 1 ]; then echo "Traffic remains active; no version or credential change made."; exit 75; fi
docker run --rm --user 1000:1000 -v "$base:/evidence" "$new_image" node --input-type=module -e '
import fs from "node:fs";const source=fs.readFileSync("/evidence/service-before.service","utf8");
if(source.split(process.argv[1]).length!==2)throw Error("Unexpected unit image reference count");
fs.writeFileSync("/evidence/service-after.service",source.replace(process.argv[1],process.argv[2]),{mode:0o600});' "$old_image" "$new_image"
test "$(docker inspect keeco-production-api --format '{{.Config.Image}}')" = "$old_image"
changed=1
sudo -n install -m 0600 "$base/api-after.encrypted" /etc/credstore.encrypted/keeco-production-api
sudo -n install -m 0644 "$base/service-after.service" /etc/systemd/system/keeco-production.service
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
docker exec keeco-production-api node --input-type=module -e 'import {loadConfig} from "@keeco/config";const c=await loadConfig("/run/keeco-credentials/api.yaml");if(c.websearch.defaultProvider!=="bing")throw Error("Wrong live search default");console.log(JSON.stringify({defaultProvider:c.websearch.defaultProvider}));' > "$base/live-default.json"
restore_edge
curl -fsS https://platform.tlaic.ac.cn/health/ready > "$base/public-readiness.json"
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";if(JSON.parse(fs.readFileSync("/evidence/public-readiness.json")).release!==process.argv[1])throw Error("Wrong public release")' "$expected_release"
date -Is > "$base/deployed-at"
trap - EXIT
cat "$base/public-readiness.json"
