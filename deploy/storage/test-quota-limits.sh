#!/usr/bin/env bash
set -euo pipefail
umask 077
base=$(mktemp -d /tmp/keeco-quota-test-XXXXXX)
cleanup() { mountpoint -q "$base/mount" && umount "$base/mount"; rmdir "$base/mount"; rm -f "$base/disk.ext4"; rmdir "$base"; }
trap cleanup EXIT
fallocate -l 67108864 "$base/disk.ext4"
mkfs.ext4 -q -F -m 0 -N 128 "$base/disk.ext4"
mkdir "$base/mount"
mount -o loop,nodev,nosuid "$base/disk.ext4" "$base/mount"
chmod 755 "$base"
chown 1000:1000 "$base/mount"
setpriv --reuid=1000 --regid=1000 --clear-groups python3 - "$base/mount" <<'PY'
import errno
import json
import os
import sys
from pathlib import Path
root = Path(sys.argv[1])
written = 0
try:
    with (root / 'bytes').open('wb') as stream:
        for _ in range(128):
            stream.write(b'x' * 1048576)
            stream.flush()
            written += 1048576
    raise AssertionError('byte limit missing')
except OSError as error:
    assert error.errno == errno.ENOSPC
(root / 'bytes').unlink()
count = 0
try:
    for index in range(256):
        (root / str(index)).touch()
        count += 1
    raise AssertionError('inode limit missing')
except OSError as error:
    assert error.errno == errno.ENOSPC
assert written < 67108864
assert count < 128
print(json.dumps({'verified': True, 'byteEnospc': True, 'inodeEnospc': True, 'writtenBytes': written, 'files': count}))
PY
