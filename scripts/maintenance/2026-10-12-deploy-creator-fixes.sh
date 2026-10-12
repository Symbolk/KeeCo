#!/usr/bin/env bash
set -euo pipefail
umask 077
base=/mnt/deploy/keeco-creator-fixes-20261012
old_image=keeco:creator-fixes-20261012
new_image=keeco:creator-fixes-final-20261012
expected_release=independent-execution-620d5fd7777f
test "$(docker inspect keeco-production-api --format '{{.Config.Image}}')" = "$old_image"
docker run --rm "$new_image" node --input-type=module -e 'import fs from "node:fs"; const m=JSON.parse(fs.readFileSync("release-manifest.json")); if(m.release!==process.argv[1])throw Error("Unexpected image");console.log(m.release)' "$expected_release"
test -s "$base/validation-local/conversational-creators-auto-optimization.json"
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";const r=JSON.parse(fs.readFileSync("/evidence/validation-local/conversational-creators-auto-optimization.json"));if(!r.verified||!r.questionContinuation?.principalResealed||r.scenarios.length!==2)throw Error("Isolated validation missing");'
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";const r=JSON.parse(fs.readFileSync("/evidence/validation-local/conversational-creators-pause.json"));if(!r.verified||r.scenarios[0]?.state!=="test_interrupted"||!r.scenarios[0]?.paused)throw Error("Pause validation missing");'
sudo -n cp /etc/systemd/system/keeco-production.service "$base/service-before-final.service"
docker exec tlaic-edge-1 wget -qO- http://127.0.0.1:2019/config/ > "$base/caddy-before-final.json"
docker run --rm --user 1000:1000 -v "$base:/evidence" "$new_image" node --input-type=module -e '
import fs from "node:fs";const config=JSON.parse(fs.readFileSync("/evidence/caddy-before-final.json"));let count=0;
for(const server of Object.values(config.apps.http.servers))for(const route of server.routes){const hosts=route.match?.flatMap(m=>m.host??[])??[];if(!hosts.includes("platform.tlaic.ac.cn")&&!hosts.includes("gateway.internal"))continue;count++;route.handle=[{handler:"static_response",status_code:503,headers:{"Retry-After":["30"]},body:"KeeCo update in progress. Please retry shortly.\n"}];}
if(count!==2)throw Error("Unexpected edge routes");fs.writeFileSync("/evidence/caddy-maintenance-final.json",JSON.stringify(config),{mode:0o600});'
docker cp "$base/caddy-before-final.json" tlaic-edge-1:/tmp/creator-fixes-before.json
docker cp "$base/caddy-maintenance-final.json" tlaic-edge-1:/tmp/creator-fixes-maintenance.json
restore_edge() { docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/creator-fixes-before.json http://127.0.0.1:2019/load; }
changed=0
recover() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ] && [ "$changed" -eq 1 ]; then
    sudo -n cp "$base/service-before-final.service" /etc/systemd/system/keeco-production.service
    sudo -n systemctl daemon-reload
    sudo -n systemctl restart keeco-production
    for i in $(seq 1 30); do curl -fsS http://127.0.0.1:14310/health/ready > "$base/rollback-readiness-final.json" && break; sleep 2; done
  fi
  restore_edge
  exit "$result"
}
trap recover EXIT
docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/creator-fixes-maintenance.json http://127.0.0.1:2019/load
drained=0
for i in $(seq 1 30); do
  active=$(docker exec tongminglaic-postgres psql -X -U tongminglaic -d tongminglaic -Atc "SELECT (SELECT count(*) FROM keeco.request_traces WHERE completed_at IS NULL)+(SELECT count(*) FROM keeco.monthly_quota_reservations WHERE state='reserved')+(SELECT count(*) FROM keeco.agent_attempts WHERE status='running')")
  if [ "$active" = 0 ]; then drained=1; break; fi
  sleep 2
done
test "$drained" = 1
sed -e 's/production companion answer 20261011/production creator fixes 20261012/' -e "s@$old_image@$new_image@" "$base/service-before-final.service" > "$base/service-after-final.service"
sudo -n install -m 0644 "$base/service-after-final.service" /etc/systemd/system/keeco-production.service
changed=1
sudo -n systemctl daemon-reload
sudo -n systemctl restart keeco-production
healthy=0
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:14310/health/ready > "$base/readiness-final.json"; then healthy=1; break; fi
  sleep 2
done
test "$healthy" = 1
docker run --rm -v "$base:/evidence:ro" "$new_image" node --input-type=module -e 'import fs from "node:fs";if(JSON.parse(fs.readFileSync("/evidence/readiness-final.json")).release!==process.argv[1])throw Error("Wrong live release")' "$expected_release"
docker run --rm --network tlaic --user 1000:1000 -v /run/keeco-production:/run/keeco-credentials:ro -v "$base:/evidence" -v "$base/scripts/maintenance:/app/scripts/maintenance:ro" "$new_image" node scripts/maintenance/2026-10-12-creator-capacity.mjs correct-output
restore_edge
trap - EXIT
curl -fsS https://platform.tlaic.ac.cn/health/ready > "$base/public-readiness-final.json"
date -Is > "$base/deployed-final-at"
cat "$base/public-readiness-final.json"
