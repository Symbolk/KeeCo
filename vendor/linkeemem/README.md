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
