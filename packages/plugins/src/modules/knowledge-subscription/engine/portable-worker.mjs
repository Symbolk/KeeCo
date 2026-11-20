// The desktop ships this interpreter and its pure-Python dependencies. All crawler
// I/O still goes through the existing worker's per-call host protocol.
import { readdir, readFile } from 'node:fs/promises';

async function runWorker() {
  const { loadPyodide } = await import(process.argv[2]);
  const python = await loadPyodide();
  const assets = new URL('../python/', import.meta.url);
  for (const name of await readdir(new URL('wheels/', assets))) {
    python.unpackArchive(new Uint8Array(await readFile(new URL('wheels/' + name, assets))), 'zip', {
      extractDir: '/app'
    });
  }
  for (const pkg of ['knowledge_subscription', 'tech_news']) {
    python.FS.mkdirTree('/app/' + pkg);
    for (const name of await readdir(new URL(pkg + '/', assets))) {
      if (!name.endsWith('.py') && name !== 'sources.json') continue;
      python.FS.writeFile(
        '/app/' + pkg + '/' + name,
        await readFile(new URL(pkg + '/' + name, assets))
      );
    }
  }
  python.globals.set(
    'worker_module',
    process.argv[3] === 'knowledge_subscription.source_worker'
      ? 'knowledge_subscription.source_worker'
      : 'knowledge_subscription.worker'
  );
  python.runPython(`
import http.client, sys, runpy
# The crawler subclasses HTTPSConnection at import time. Its actual transport is
# injected by the worker; direct Python HTTPS must never open a socket.
class HostOnlyHTTPSConnection:
    def __init__(self, *args, **kwargs):
        raise OSError("Use the host network port")
http.client.HTTPSConnection = HostOnlyHTTPSConnection
sys.path.insert(0, '/app')
runpy.run_module(worker_module, run_name='__main__')
`);
}

runWorker().catch(() => {
  // Worker failures are reported to the host over its bounded stdout protocol.
  process.exitCode = 1;
});
