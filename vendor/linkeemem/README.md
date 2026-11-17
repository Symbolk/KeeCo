# Embedded LinKeeMem

The runtime in `packages/linkeemem` embeds the long-term memory service and
lexical scorer from [LinKeeMem](https://gitee.com/tlaic/link-to-memory).
The pinned commit and selected Python methods are in `rebuild.py`. That script
reads Git objects at the pin, attaches the host store in `bridge.py` and
translates the module to ESM. Desktop, Web, workers and mobile run the same
artifact without a Python runtime or an MCP server.

To reproduce the artifact, use a checkout containing the pinned commit and
a Python 3.11+ virtual environment with `pscript==0.8.1` installed.

```sh
python vendor/linkeemem/rebuild.py /path/to/link-to-memory --check
```

Omit `--check` to regenerate after updating the pin. Keep the upstream notice
and both licenses with the generated module.

## Full upstream tool service

The optional independent library connection uses master’s Streamable HTTP
endpoint and the installed MCP owner. Tools are discovered at enablement, not
translated into this embedded package. The separate personal installation
requires endpoint, address and credential approval, then a session binding.
Its data never passes through the five-document store automatically.

To exercise the real HTTP service at the pinned master commit, build KeeCo
(`npm run build:test`), install the upstream dependencies in a Python 3.11+
virtual environment, and run:

```sh
npm exec -- tsx scripts/acceptance/linkeemem-master.ts /path/to/link-to-memory /path/to/venv/bin/python
```

The check starts its own loopback server with a fresh token and disposable data.
It compares all discovered operations with the server catalog, exercises calls
through the session binding, checks document scope and partially available views,
and verifies revocation. No model key is needed.

At this pin the document catalog returns relative names. In-place indexing uses
absolute source IDs. KeeCo can locate these using a profile upload or the
default profile SQLite store. With a custom SQL store and no usable upload,
only exact relative-source matches can be returned; a miss is reported as
unavailable. Single-document searches never fall back to whole-library hits.
