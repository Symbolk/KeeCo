#!/usr/bin/env bash
set -euo pipefail
umask 077
root=/mnt/deploy/keeco-production-20261011
exec 9>"$root/operator.lock"
flock -n 9 || exit 1
printf 'retention-running\n' > "$root/phase"
trap 'printf "stopped-before-completion\n" > "$root/phase"' ERR
while true; do
  free_kb=$(df -Pk /mnt | awk 'NR==2 {print $4}')
  [ "$free_kb" -gt 20971520 ] || { printf 'disk-floor-reached\n' > "$root/phase"; exit 1; }
  remaining=$(docker exec tongminglaic-postgres psql -X -qAt -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic -c 'SELECT count(*) FROM keeco_trace_retention_20261011.queue')
  [ "$remaining" -gt 0 ] || break
  docker exec -i tongminglaic-postgres psql -X -q -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic >> "$root/retention-run.log" 2>&1 <<'SQL'
SET application_name='keeco-trace-retention-20261011';
SET lock_timeout='2s';
SET statement_timeout='5min';
SELECT pg_advisory_lock(hashtext('keeco-production-trace-retention'));
CALL keeco_trace_retention_20261011.run(100,100);
TABLE keeco_trace_retention_20261011.progress;
SQL
done
printf 'checking-financial-invariants\n' > "$root/phase"
docker exec -i tongminglaic-postgres psql -X -q -v ON_ERROR_STOP=1 -U tongminglaic -d tongminglaic > "$root/financial-verification.log" 2>&1 <<'SQL'
SET statement_timeout='60s';
DO $$ BEGIN
 IF (SELECT md5(string_agg(md5(u::text),'' ORDER BY id)) FROM model_usage_events u WHERE created_at<'2026-10-01T00:00:00+08') <> '0441ce082dccd26afc010b134bd4bce7' THEN
   RAISE EXCEPTION 'Historical usage changed; inspect before proceeding';
 END IF;
 IF (SELECT md5(string_agg(md5(q::text),'' ORDER BY id)) FROM monthly_quotas q WHERE month<'2026-09') <> '82432a2b08c56b16847ca579064b4fde' THEN
   RAISE EXCEPTION 'Historical balances changed; inspect before proceeding';
 END IF;
END $$;
SELECT jsonb_build_object('historical_usage_unchanged',true,'historical_balances_unchanged',true,
 'remaining_before_october',(SELECT count(*) FROM gateway_request_traces WHERE created_at<'2026-10-01T00:00:00+08'),
 'retained_october',(SELECT count(*) FROM gateway_request_traces WHERE created_at>='2026-10-01T00:00:00+08'));
SQL
printf 'full-database-backup-running\n' > "$root/phase"
archive="$root/database-after-trace-retention.dump"
[ ! -e "$archive" ] && [ ! -e "$archive.part" ]
docker exec tongminglaic-postgres pg_dump -U tongminglaic -d tongminglaic -Fc -Z 6 > "$archive.part" 2> "$root/backup.log"
docker exec -i tongminglaic-postgres pg_restore --list < "$archive.part" > "$root/backup.toc"
printf 'full-database-backup-validating\n' > "$root/phase"
docker exec -i tongminglaic-postgres pg_restore --file=/dev/null < "$archive.part" 2> "$root/backup-decode.log"
mv "$archive.part" "$archive"
sha256sum "$archive" > "$root/backup.sha256"
printf 'retention-and-full-backup-complete\n' > "$root/phase"
