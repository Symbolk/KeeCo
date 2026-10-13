/** Fails closed when the lifecycle server ignored or weakened its deployment
 * policy. Read kernel state inside the actual sandbox before admitting work. */
export const SANDBOX_RESOURCE_PROBE = `python - <<'PY'
import os
import resource
from pathlib import Path
quota, period = Path('/sys/fs/cgroup/cpu.max').read_text().split()
assert quota != 'max' and 0 < int(quota) <= int(period), 'sandbox_cpu_limit'
assert 0 < int(Path('/sys/fs/cgroup/memory.max').read_text()) <= 1073741824, 'sandbox_memory_limit'
assert int(Path('/sys/fs/cgroup/memory.swap.max').read_text()) == 0, 'sandbox_swap_limit'
assert 0 < int(Path('/sys/fs/cgroup/pids.max').read_text()) <= 256, 'sandbox_pid_limit'
assert 0 < resource.getrlimit(resource.RLIMIT_NOFILE)[1] <= 1024, 'sandbox_fd_limit'
assert 0 < resource.getrlimit(resource.RLIMIT_FSIZE)[1] <= 67108864, 'sandbox_file_limit'
assert os.statvfs('/').f_flag & os.ST_RDONLY, 'sandbox_root_writable'
for path, maximum in [('/workspace',268435456),('/tmp',67108864),('/run',16777216),('/dev/shm',16777216)]:
    stat = os.statvfs(path)
    assert stat.f_blocks * stat.f_frsize <= maximum, 'sandbox_disk_limit:' + path
print('keeco-resource-profile-v1')
PY`;
