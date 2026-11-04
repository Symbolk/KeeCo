#!/usr/bin/env bash
# Exercise a packaged release on an isolated network, using only disposable state.
set -euo pipefail
image=${1:?Usage: bash deploy/test/smoke.sh IMAGE [deployed migration version]}
baseline=${2:-0332}
[[ $baseline =~ ^[0-9]{4}$ ]] || { echo 'Expected a four-digit migration version' >&2; exit 2; }
root=$(cd "$(dirname "$0")/../.." && pwd)
release=$(node -p 'require(process.argv[1]).release' "$root/release-manifest.json")
id="keeco-web-$(node -p "require('node:crypto').randomBytes(10).toString('hex')")"
db="$id-db"
api="$id-api"
worker="$id-worker"
edge="$id-edge"
edge_image=${KEECO_EDGE_IMAGE:-caddy:2.10.2}
settings="$id-settings"
attachments="$id-attachments"
cleanup() {
  local status=$?
  trap - EXIT
  for container in "$edge" "$api" "$worker" "$id-migrate" "$id-init" "$db"; do
    if docker container inspect "$container" >/dev/null 2>&1; then
      docker rm -fv "$container" >/dev/null || status=1
    fi
  done
  for volume in "$settings" "$attachments"; do
    if docker volume inspect "$volume" >/dev/null 2>&1; then
      docker volume rm "$volume" >/dev/null || status=1
    fi
  done
  docker network rm "$id" >/dev/null || status=1
  exit "$status"
}
docker network create --internal "$id" >/dev/null
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
docker volume create "$settings" >/dev/null
docker volume create "$attachments" >/dev/null
# Exercise the release Caddyfile over HTTPS with a private CA on this network.
docker create -e HTTP_PROXY= -e HTTPS_PROXY= -e ALL_PROXY= -e http_proxy= -e https_proxy= -e all_proxy= --name "$edge" --network "$id" --network-alias testplatform.tlaic.ac.cn \
  --tmpfs /data --tmpfs /config "$edge_image" sh -ec '
    { printf "{\n local_certs\n}\n"; cat /etc/caddy/Caddyfile; } >/tmp/qualification.Caddyfile
    exec caddy run --config /tmp/qualification.Caddyfile --adapter caddyfile' >/dev/null
docker cp "$root/deploy/test/Caddyfile" "$edge:/etc/caddy/Caddyfile"
docker start "$edge" >/dev/null
edge_ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$edge")
docker run --rm -i --name "$id-init" --network none --user 0 -v "$settings:/settings" \
  -v "$attachments:/attachments" "$image" node - "$id" "$edge_ip" <<'JS'
const { writeFileSync, chownSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const id = process.argv[2];
const masterKey = randomBytes(32).toString('base64');
chownSync('/attachments', 1000, 1000);
for (const role of ['api','worker']) {
  const config = {
    server: {host:'0.0.0.0', port:4310, trustedProxyAddresses:[process.argv[3]]},
    database: {connectionString:'postgresql://postgres@db:5432/qualification',schema:'qualification'},
    artifacts: {directory:'/attachments'},
    runtime: {deploymentMode:'standard',authority:id+'-'+role,workerId:id+'-'+role},
    identity: {cookieName:id.replaceAll('-','_'),cookieSecure:true},
    secrets: {masterKey}
  };
  writeFileSync('/settings/'+role+'.yaml', JSON.stringify(config), {mode:0o400});
  chownSync('/settings/'+role+'.yaml',1000,1000);
}
JS
docker run -d --name "$db" --network "$id" --network-alias db --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=qualification postgres:17-alpine \
  -c transaction_timeout=30s -c max_locks_per_transaction=512 >/dev/null
for ((i=0; i<60; i++)); do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
run=(--network "$id" --read-only --tmpfs /tmp --tmpfs /app/.local:uid=1000,gid=1000
     -v "$settings:/settings:ro" -v "$attachments:/attachments")
migrate() {
  docker run --rm --name "$id-migrate" "${run[@]}" "$image" node apps/cli/dist/index.js \
    db migrate --config /settings/api.yaml "$@" >/dev/null
}
sql() {
  docker exec "$db" psql -v ON_ERROR_STOP=1 -U postgres -d qualification -Atc "$1"
}
head_version() { sql 'SELECT max(name) FROM qualification.keeco_schema_migrations'; }
# The prefix is applied only to this newly created empty schema.
migrate --through "$baseline"
[[ $(head_version) == "$baseline"_* ]]
sql "INSERT INTO qualification.keeco_metadata(key,value) VALUES ('upgrade-check','true'::jsonb)" >/dev/null
migrate --allow-runtime-identity-rename
[[ $(sql "SELECT value FROM qualification.keeco_metadata WHERE key='upgrade-check'") == true ]]
printf 'Isolated schema upgraded from %s to %s\n' "$baseline" "$(head_version)"
docker run -d --name "$api" "${run[@]}" --network-alias keeco-test-api "$image" node apps/api/dist/index.js --config /settings/api.yaml >/dev/null
for ((i=0; i<60; i++)); do
  if docker exec "$api" node -e "fetch('http://localhost:4310/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then break; fi
  [[ $(docker inspect -f '{{.State.Running}}' "$api") == true ]]
  sleep 1
done
docker run -d --name "$worker" "${run[@]}" "$image" node apps/cli/dist/index.js worker --config /settings/worker.yaml >/dev/null
worker_started() { docker logs "$worker" 2>&1 | grep -F 'execution worker started' >/dev/null; }
for ((i=0; i<60; i++)); do
  if worker_started; then break; fi
  [[ $(docker inspect -f '{{.State.Running}}' "$worker") == true ]]
  sleep 1
done
worker_started
docker exec -i "$api" node --input-type=module - "$release" <<'JS'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash, randomBytes} from 'node:crypto';
const origin='http://127.0.0.1:4310';
const manifest=JSON.parse(readFileSync('/app/release-manifest.json'));
assert.equal(manifest.release,process.argv[2]);
assert.ok(manifest.artifacts.length);
for (const {file,sha256} of manifest.artifacts)
  assert.equal(createHash('sha256').update(readFileSync('/app/'+file)).digest('hex'),sha256,file);
let cookie;
async function request(path,status,body) {
  const r=await fetch(origin+path,{
    method:body?'POST':'GET',
    headers:{origin,...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},
    body:body?JSON.stringify(body):undefined
  });
  assert.equal(r.status,status,path+' '+r.status);
  return r;
}
assert.equal((await (await request('/health/ready',200)).json()).release,manifest.release);
await request('/health/live',200);
const html=await (await request('/',200)).text();
assert.ok(!html.includes('/@vite/client'));
const asset=html.match(/src="(\/assets\/[^"']+\.js)"/);
assert.ok(asset);
await request(asset[1],200);
await request('/api/v1/me',401);
const registered=await request('/api/v1/auth/register',201,{email:'web@example.test',password:randomBytes(32).toString('hex')});
const {accountId}=await registered.json();
assert.match(accountId,/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
cookie=registered.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
await request('/api/v1/me',200);
await request('/api/v1/account/login-methods',200);
// Personal catalog preparation is an authenticated same-origin write. Repeat
// it against a partly prepared account and verify stable IDs and no user installs.
await request('/api/v1/notifications',200);
const browseBuiltins=async()=> (await request('/api/v1/app-store/items?category=builtin-app&limit=100',200)).json();
const before=await browseBuiltins();
await request('/api/v1/app-store/initialize',200,{});
const prepared=await browseBuiltins();
assert.ok(['日程','会议','文档','文件','成员与通讯录'].every(name=>prepared.some(row=>row.item.name===name)));
assert.ok(before.every(old=>prepared.some(row=>row.item.id===old.item.id)));
await request('/api/v1/app-store/initialize',200,{});
assert.deepEqual((await browseBuiltins()).map(row=>row.item.id),prepared.map(row=>row.item.id));
assert.deepEqual(await (await request('/api/v1/app-store/installations',200)).json(),[]);
console.log('Personal catalog prepared:',before.length,'to',prepared.length,'built-ins; repeat preserved IDs');
const createProject=async()=> (await (await request('/api/v1/projects',200,{name:'隔离部署验收',commandKey:'qualification-create'})).json()).project;
const project=await createProject();
assert.equal((await createProject()).id,project.id);
const {submissionToken}=await (await request('/api/v1/session-drafts',201,{})).json();
const input={submissionToken,projectId:project.id,text:'隔离项目背景',kind:'context'};
const submit=async()=> (await (await request('/api/v1/session-inputs',200,input)).json()).sessionId;
const sessionId=await submit();
assert.equal(await submit(),sessionId);
assert.equal((await (await request('/api/v1/sessions/'+sessionId,200)).json()).session.projectId,project.id);
assert.ok(Array.isArray((await (await request('/api/v1/notifications',200)).json()).data));
assert.ok(Array.isArray((await (await request('/api/v1/search/query',200,{query:'隔离',category:'other'})).json()).items));
console.log(manifest.release,manifest.artifacts.length,'artifacts verified; Web account, project, session, notifications and search passed');
JS
for ((i=0; i<30; i++)); do
  if docker exec "$edge" test -s /data/caddy/pki/authorities/local/root.crt; then break; fi
  [[ $(docker inspect -f '{{.State.Running}}' "$edge") == true ]]
  sleep 1
done
docker exec "$edge" cat /data/caddy/pki/authorities/local/root.crt | \
  docker exec -i "$api" sh -c 'cat >/tmp/qualification-edge.crt'
docker exec -i -e NODE_EXTRA_CA_CERTS=/tmp/qualification-edge.crt "$api" node --input-type=module - "$release" <<'JS'
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {newEntityId} from '@keeco/ids';
import {loadConfig} from '@keeco/config';
import {createPool} from '@keeco/storage';
const origin='https://testplatform.tlaic.ac.cn';
const page=await fetch(origin);
assert.equal(page.status,200);
assert.match(page.headers.get('strict-transport-security'),/max-age=/);
const entry=(await page.text()).match(/src="(\/assets\/[^"']+\.js)"/);
assert.ok(entry);
assert.equal((await fetch(origin+entry[1])).status,200);
const ready=await fetch(origin+'/health/ready');
assert.equal(ready.status,200);
assert.equal((await ready.json()).release,process.argv[2]);
assert.equal((await fetch(origin+'/api/v1/me')).status,401);
const signUp=await fetch(origin+'/api/v1/auth/register',{
  method:'POST',headers:{origin,'content-type':'application/json'},
  body:JSON.stringify({email:'edge@example.test',password:randomBytes(32).toString('hex')})
});
assert.equal(signUp.status,201);
const cookies=signUp.headers.getSetCookie();
assert.ok(cookies.some(value=>/; Secure(?:;|$)/i.test(value)&&/; HttpOnly(?:;|$)/i.test(value)));
const signedIn=await fetch(origin+'/api/v1/me',{headers:{cookie:cookies.map(v=>v.split(';')[0]).join('; ')}});
assert.equal(signedIn.status,200);
const accountId=(await signUp.json()).accountId;
const memberId=newEntityId();
const pool=createPool((await loadConfig('/settings/api.yaml')).database,()=>{});
try {
  await pool.query(`INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
    VALUES($1,'','edge@example.test','Qualification','active','["system_admin"]','!',now(),now())`,[memberId]);
  await pool.query(`INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code='system_admin' AND NOT deleted`,[memberId]);
  await pool.query("INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,'')",[memberId,accountId]);
} finally { await pool.end(); }
const endpoint=origin+'/api/v1/auth/management-session';
const cookie=cookies.map(v=>v.split(';')[0]).join('; ');
const issue=requestOrigin=>fetch(endpoint,{method:'POST',
  headers:{origin:requestOrigin,cookie,'content-type':'application/json'},body:JSON.stringify({tenantId:''})});
const rejected=await issue('https://elsewhere.invalid');
assert.equal(rejected.status,403);
assert.equal((await rejected.json()).code,'origin_denied');
const issued=await issue(origin);
assert.equal(issued.status,200);
assert.equal((await issued.json()).active.userId,memberId);
const managementCookie=issued.headers.getSetCookie()[0];
assert.match(managementCookie,/; Secure(?:;|$)/i);
const headers={cookie:cookie+'; '+managementCookie.split(';')[0],origin};
const active=await fetch(endpoint,{headers});
assert.equal((await active.json()).active.userId,memberId);
assert.equal((await fetch(endpoint,{method:'DELETE',headers})).status,200);
assert.equal((await (await fetch(endpoint,{headers})).json()).active,null);
console.log('Same-origin HTTPS management issue, read and revoke passed; cross-origin issue rejected');
console.log('Caddy HTTPS, bundled frontend asset, readiness, anonymous denial and secure Web session verified');
JS
docker stop -t 30 "$api" >/dev/null
[[ $(docker inspect -f '{{.State.ExitCode}}' "$api") == 0 ]]
[[ $(docker inspect -f '{{.State.Running}}' "$worker") == true ]]
docker stop -t 30 "$worker" >/dev/null
[[ $(docker inspect -f '{{.State.ExitCode}}' "$worker") == 0 ]]
echo 'API and independent worker drained'
