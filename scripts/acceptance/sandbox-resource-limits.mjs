// Explicit private configuration; no daily DB, attachments, cookies or real models.
import { loadConfig } from '@keeco/config';
import { Sandbox } from '@alibaba-group/opensandbox';
import { SANDBOX_RESOURCE_PROBE } from '../../packages/agent-runtime/dist/execution/sandbox-resource-profile.js';
const filename = process.argv[2];
if (!filename) throw new Error('Explicit private OpenSandbox configuration required');
const { opensandbox: config } = await loadConfig(filename);
if (!config) throw new Error('OpenSandbox configuration required');
const sandbox = await Sandbox.create({
  connectionConfig: {
    domain: config.domain,
    apiKey: config.apiKey,
    protocol: config.protocol,
    useServerProxy: true
  },
  image: config.image,
  resource: { cpu: '1', memory: '1Gi' },
  timeoutSeconds: 180,
  networkPolicy: { defaultAction: 'deny', egress: [] },
  metadata: { application: 'keeco-resource-acceptance' }
});
async function command(script, uid = 1000) {
  let output = '',
    failure = false,
    complete = false;
  for await (const event of sandbox.commands.runStream(
    script,
    { uid, gid: uid, timeoutSeconds: 30 },
    globalThis.AbortSignal.timeout(35_000)
  )) {
    if (event.type === 'stdout' || event.type === 'stderr')
      output += (event.text ?? '').slice(0, 8192);
    if (event.type === 'error') failure = true;
    if (event.type === 'execution_complete') {
      complete = true;
      break;
    }
  }
  if (failure || !complete) throw new Error('Resource acceptance command failed: ' + output);
  return output;
}
try {
  await command(SANDBOX_RESOURCE_PROBE);
  const result = await command(String.raw`python - <<'PY'
import errno
import json
import os
import resource
import signal
import subprocess
import time
from pathlib import Path
results = {}
files = []
try:
    for _ in range(2048):
        files.append(os.open('/dev/null', os.O_RDONLY))
except OSError as error:
    assert error.errno == errno.EMFILE
    results['fd_limit'] = len(files)
finally:
    for fd in files:
        os.close(fd)
assert 0 < results['fd_limit'] < 1024
paths = []
try:
    for index in range(40):
        path = Path('/workspace') / str(index)
        paths.append(path)
        path.write_bytes(b'x' * 8388608)
except OSError as error:
    assert error.errno == errno.ENOSPC
    results['disk_enospc'] = True
finally:
    for path in paths:
        path.unlink(missing_ok=True)
assert results.get('disk_enospc')
children = []
try:
    for _ in range(300):
        pid = os.fork()
        if pid == 0:
            time.sleep(20)
            os._exit(0)
        children.append(pid)
except OSError as error:
    assert error.errno == errno.EAGAIN
    results['pid_limit'] = len(children)
finally:
    for pid in children:
        os.kill(pid, signal.SIGKILL)
    for pid in children:
        os.waitpid(pid, 0)
assert 0 < results['pid_limit'] < 256
before = Path('/sys/fs/cgroup/cpu.stat').read_text()
workers = [subprocess.Popen(['python', '-c', 'import time; end=time.monotonic()+2\nwhile time.monotonic()<end: pass']) for _ in range(4)]
for worker in workers:
    assert worker.wait() == 0
after = Path('/sys/fs/cgroup/cpu.stat').read_text()
first = dict(line.split() for line in before.splitlines())
last = dict(line.split() for line in after.splitlines())
assert int(last['nr_throttled']) > int(first['nr_throttled'])
results['cpu_throttled'] = True
# Kernel OOM kills the oversized child; the control daemon remains responsive.
child = subprocess.run(['python', '-c', 'data=bytearray(1500*1024*1024)'], capture_output=True)
assert child.returncode in (-9, 137)
results['memory_oom_killed'] = True
try:
    Path('/root-forbidden').write_text('no')
    raise AssertionError('root filesystem accepted a write')
except OSError as error:
    assert error.errno in (errno.EROFS, errno.EACCES)
results['root_readonly'] = True
print(json.dumps(results))
PY`);
  console.log(JSON.stringify({ verified: true, limits: JSON.parse(result.trim()) }));
} finally {
  await sandbox.kill();
  await sandbox.close();
  console.log(JSON.stringify({ cleaned: true }));
}
