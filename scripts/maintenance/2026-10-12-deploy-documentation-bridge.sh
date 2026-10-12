#!/usr/bin/env bash
set -euo pipefail
umask 077
base=/mnt/deploy/keeco-documentation-20261012
name=keeco-production-documentation
image=keeco:documentation-20261012
test "$(docker inspect keeco-production-api --format '{{.Config.Image}}')" = keeco:unified-plugin-20261012
if docker container inspect "$name" >/dev/null 2>&1; then echo 'Documentation host already exists; inspect before updating.'; exit 1; fi
image_id=$(docker image inspect "$image" --format '{{.Id}}')
docker run --rm -v "$base:/evidence:ro" "$image_id" node --input-type=module -e '
import fs from "node:fs";import assert from "node:assert/strict";
const m=JSON.parse(fs.readFileSync("release-manifest.json"));
for(const path of ["/evidence/direct-image-validation.json","/evidence/validation/image-validation.json"]){const r=JSON.parse(fs.readFileSync(path));assert.equal(r.release,m.release);assert.ok(r.passed&&r.verified&&r.databaseRemoved&&r.attachmentsRemoved);}
assert.ok(JSON.parse(fs.readFileSync("/evidence/validation/image-validation.json")).authenticationBridge);
const c=JSON.parse(fs.readFileSync("/evidence/validation/cleanup.json"));assert.ok(c.infrastructureRemoved&&c.exitCode===0);
const before=JSON.parse(fs.readFileSync("/evidence/base-manifest.json"));const old=new Map(before.sourceFiles.map(s=>[s.file,s.sha256]));
assert.ok(before.sourceFiles.every(s=>m.sourceFiles.some(n=>n.file===s.file)));
assert.deepEqual(m.sourceFiles.filter(s=>old.get(s.file)!==s.sha256).map(s=>s.file).sort(),fs.readFileSync("/evidence/files.txt","utf8").trim().split("\n").sort());
console.log(JSON.stringify({release:m.release,fullAndBridgeValidation:true}));'
docker exec tlaic-edge-1 wget -qO- http://127.0.0.1:2019/config/ > "$base/caddy-before-documentation-bridge.json"
sha256sum "$base/documentation-host.mjs" > "$base/bridge-script.sha256"
created=0
edge_changed=0
recover() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ]; then
    if [ "$edge_changed" = 1 ]; then docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/docs-bridge-before.json http://127.0.0.1:2019/load; fi
    if [ "$created" = 1 ]; then docker rm -f "$name" >/dev/null; fi
  fi
  exit "$result"
}
trap recover EXIT
docker run -d --name "$name" --restart unless-stopped --network tlaic --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=16m --cap-drop ALL --security-opt no-new-privileges \
  --memory 256m --cpus 0.5 -v "$base/documentation-host.mjs:/app/scripts/maintenance/documentation-host.mjs:ro" \
  "$image_id" node scripts/maintenance/documentation-host.mjs http://keeco-production-api:4310 >/dev/null
created=1
ready=0
for i in $(seq 1 20); do
  if docker exec tlaic-edge-1 wget -qO- http://keeco-production-documentation:4310/health/ready > "$base/documentation-readiness.json"; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1
docker run --rm --user "$(id -u):$(id -g)" -v "$base:/evidence" "$image_id" node --input-type=module -e '
import fs from "node:fs";import assert from "node:assert/strict";
const config=JSON.parse(fs.readFileSync("/evidence/caddy-before-documentation-bridge.json"));const before=structuredClone(config);const edits=[];
for(const server of Object.values(config.apps.http.servers))for(const host of server.routes){
if(!host.match?.some(m=>m.host?.includes("platform.tlaic.ac.cn")))continue;
const visit=node=>{if(!node||typeof node!=="object")return;
const paths=node.match?.flatMap(m=>m.path??[])??[];
if(paths.length&&paths.every(p=>p==="/docs"||p==="/docs/*")){
const proxy=n=>{if(!n||typeof n!=="object")return;if(n.handler==="reverse_proxy")for(const u of n.upstreams??[]){assert.equal(u.dial,"keeco-production-api:4310");edits.push(u);u.dial="keeco-production-documentation:4310";}for(const v of Object.values(n))if(Array.isArray(v))v.forEach(proxy);else if(v&&typeof v==="object")proxy(v);};proxy(node);return;}
for(const v of Object.values(node))if(Array.isArray(v))v.forEach(visit);else if(v&&typeof v==="object")visit(v);};visit(host);}
assert.equal(edits.length,2);fs.writeFileSync("/evidence/caddy-documentation-bridge.json",JSON.stringify(config),{mode:0o600});
edits.forEach(u=>u.dial="keeco-production-api:4310");assert.deepEqual(config,before);
console.log(JSON.stringify({onlyDocumentationUpstreamsChanged:2}));'
docker cp "$base/caddy-before-documentation-bridge.json" tlaic-edge-1:/tmp/docs-bridge-before.json
docker cp "$base/caddy-documentation-bridge.json" tlaic-edge-1:/tmp/docs-bridge.json
docker exec tlaic-edge-1 caddy validate --config /tmp/docs-bridge.json > "$base/caddy-bridge-validation.log" 2>&1
sha256sum -c "$base/bridge-script.sha256"
edge_changed=1
docker exec tlaic-edge-1 wget -qO- --header='Content-Type: application/json' --post-file=/tmp/docs-bridge.json http://127.0.0.1:2019/load
test "$(curl -sS -o "$base/public-documentation-anonymous.json" -w '%{http_code}' https://platform.tlaic.ac.cn/docs/app/coding-agent)" = 401
curl -fsS https://platform.tlaic.ac.cn/health/ready > "$base/public-readiness.json"
test "$(docker inspect keeco-production-api --format '{{.Config.Image}}')" = keeco:unified-plugin-20261012
date -Is > "$base/bridge-deployed-at"
trap - EXIT
cat "$base/documentation-readiness.json"
