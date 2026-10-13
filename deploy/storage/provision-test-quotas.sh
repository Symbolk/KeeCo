#!/usr/bin/env bash
# Run as the host storage administrator while keeco-test-api-1 is stopped.
# Fixed target prevents a deployment typo from moving an unrelated service's data.
set -euo pipefail
umask 077
base=/mnt/user/zhoupeng/keeco-test/shared
images="$base/quota-images"
test "$(id -u)" = 0
test -d "$base"
test "$(docker inspect --format '{{.State.Running}}' keeco-test-api-1)" = false
for name in artifacts project-workspaces plugin-configuration; do
  for container in $(docker ps -q); do
    if docker inspect --format '{{range .Mounts}}{{println .Source}}{{end}}' "$container" | grep -Fxq "$base/$name"; then
      echo "Refusing active mount: $name" >&2; exit 1
    fi
  done
done
mkdir -p "$images"
cp -an /etc/fstab "$images/fstab.before"
for spec in artifacts:4294967296:262144 project-workspaces:4294967296:262144 plugin-configuration:268435456:16384; do
  IFS=: read -r name bytes inodes <<< "$spec"
  target="$base/$name"
  image="$images/$name.ext4"
  stage="$images/$name.mount"
  backup="$base/$name.pre-quota-20261013"
  if ! mountpoint -q "$target"; then
    if test -e "$backup"; then
      test -f "$image"
      test -z "$(ls -A "$target")"
      if mountpoint -q "$stage"; then umount "$stage"; fi
      mount -o loop,nodev,nosuid "$image" "$target"
      rsync -aHAXnc --numeric-ids --delete --out-format='%i %n' "$backup/" "$target/" > "$images/$name.verify"
      test ! -s "$images/$name.verify"
    else
    test ! -e "$image"
    test ! -e "$backup"
    used=$(du -sb "$target" | cut -f1)
    test "$used" -lt "$((bytes / 2))"
    available=$(df -B1 --output=avail "$base" | tail -1 | tr -d ' ')
    test "$available" -gt "$((bytes + 1073741824))"
    fallocate -l "$bytes" "$image"
    mkfs.ext4 -q -F -m 0 -N "$inodes" "$image"
    mkdir -p "$stage"
    mount -o loop,nodev,nosuid "$image" "$stage"
    rsync -aHAX --numeric-ids --delete "$target/" "$stage/"
    rsync -aHAXnc --numeric-ids --delete --out-format='%i %n' "$target/" "$stage/" > "$images/$name.verify"
    test ! -s "$images/$name.verify"
    sync
    mv "$target" "$backup"
    mkdir "$target"
    umount "$stage"
    mount -o loop,nodev,nosuid "$image" "$target"
    fi
  fi
  # Boot may continue on mount failure, but API startup's statfs guard refuses
  # the larger parent filesystem and never writes to an unbounded fallback.
  entry="$image $target ext4 loop,nodev,nosuid,nofail 0 0"
  grep -Fxq "$entry" /etc/fstab || printf '%s\n' "$entry" >> /etc/fstab
  test "$(findmnt -n -o FSTYPE --target "$target")" = ext4
  findmnt -n -o TARGET,FSTYPE,SIZE,AVAIL,OPTIONS --target "$target"
done
