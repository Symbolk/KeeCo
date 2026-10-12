#!/usr/bin/env bash
set -euo pipefail
umask 077
root=/mnt/deploy/keeco-production-20261011
exec 9>"$root/operator.lock"
flock -n 9 || exit 1
test "$(cat "$root/phase")" = pg-storage-reclaim-verified
test "$(df -Pk /mnt | awk 'NR==2 {print $4}')" -gt 104857600
archive="$root/database-after-pg-reclaim.dump"
test ! -e "$archive" && test ! -e "$archive.part"
trap 'printf "post-reclaim-backup-incomplete\n" > "$root/phase"' ERR
printf 'post-reclaim-full-backup-running\n' > "$root/phase"
# Entire original database, including all retained traces and all billing data.
# Zstandard avoids the CPU bottleneck of the previous gzip level-6 dump.
docker exec tongminglaic-postgres pg_dump -U tongminglaic -d tongminglaic \
  -Fc --compress=zstd:1 --lock-wait-timeout=15s \
  > "$archive.part" 2> "$root/post-reclaim-backup.log"
docker exec -i tongminglaic-postgres pg_restore --list < "$archive.part" > "$root/post-reclaim-backup.toc"
printf 'post-reclaim-full-backup-validating\n' > "$root/phase"
docker exec -i tongminglaic-postgres pg_restore --file=/dev/null < "$archive.part" \
  2> "$root/post-reclaim-backup-decode.log"
mv "$archive.part" "$archive"
sha256sum "$archive" > "$root/post-reclaim-backup.sha256"
printf 'post-reclaim-full-backup-complete\n' > "$root/phase"
ls -lh "$archive"
