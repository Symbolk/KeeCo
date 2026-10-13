#!/usr/bin/env bash
set -euo pipefail
umask 077
base=/mnt/deploy/keeco-documentation-20261012
image=keeco:documentation-20261012
network=keeco-documentation-validation
db=keeco-documentation-test-db
runner=keeco-documentation-test-runner
mkdir -p "$base/validation"
cleanup() {
  result=$?
  trap - EXIT
  docker rm -f "$runner" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -f "$base/validation/db.env" "$base/validation/test-database.yaml"
  removed=true
  if docker container inspect "$runner" >/dev/null 2>&1 || docker container inspect "$db" >/dev/null 2>&1 || docker network inspect "$network" >/dev/null 2>&1; then
    removed=false
    result=1
  fi
  printf '{"infrastructureRemoved":%s,"exitCode":%s}\n' "$removed" "$result" > "$base/validation/cleanup.json"
  exit "$result"
}
trap cleanup EXIT
docker run --rm --user "$(id -u):$(id -g)" -v "$base/validation:/evidence" "$image" node --input-type=module -e '
import fs from "node:fs";import {randomBytes} from "node:crypto";
const password=randomBytes(32).toString("hex");
fs.writeFileSync("/evidence/db.env",`POSTGRES_USER=docs_test\nPOSTGRES_PASSWORD=${password}\nPOSTGRES_DB=keeco_documentation_test\n`,{mode:0o600});
fs.writeFileSync("/evidence/test-database.yaml",JSON.stringify({database:{connectionString:`postgres://docs_test:${password}@keeco-documentation-test-db:5432/keeco_documentation_test`,schema:"documentation_seed"},logging:{level:"silent"}}),{mode:0o600});'
docker network create --internal "$network" >/dev/null
docker run -d --name "$db" --network "$network" --env-file "$base/validation/db.env" sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73 >/dev/null
ready=0
for i in $(seq 1 30); do
  if docker exec "$db" pg_isready -U docs_test -d keeco_documentation_test >/dev/null; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1
docker run --rm --name "$runner" --network "$network" --user "$(id -u):$(id -g)" \
  -v "$base/validation:/app/.local" -v "$base/documentation.mjs:/app/scripts/acceptance/documentation.mjs:ro" \
  -v "$base/documentation-host.mjs:/app/scripts/maintenance/documentation-host.mjs:ro" \
  "$image" node scripts/acceptance/documentation.mjs "$@" > "$base/validation/acceptance.log" 2>&1
docker run --rm --user "$(id -u):$(id -g)" -v "$base/validation:/evidence" "$image" node --input-type=module -e '
import fs from "node:fs";import assert from "node:assert/strict";
const report=JSON.parse(fs.readFileSync("/evidence/documentation-result.json"));
assert.ok(report.verified&&report.databaseRemoved&&report.attachmentsRemoved);
const release=JSON.parse(fs.readFileSync("release-manifest.json")).release;
fs.writeFileSync("/evidence/image-validation.json",JSON.stringify({release,passed:true,...report}));
console.log(JSON.stringify({release,passed:true,pages:report.pages,assets:report.assets}));'
