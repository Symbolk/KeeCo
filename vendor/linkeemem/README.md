# Embedded LinkeeMem

The runtime in `packages/linkeemem` embeds the long-term memory service and
lexical scorer from [LinkeeMem](https://gitee.com/tlaic/link-to-memory).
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

The shipped Agent Plugin in `packages/plugins/src/modules/memory/agent-plugin` adapts the branding in `skills/linkeemem/SKILL.md` from upstream commit `5fe9cd1b8f2edd722513d08365fa6a156e4630b3` and declares the upstream default loopback HTTP endpoint in `mcp.json`.

The optional independent library connection uses master’s Streamable HTTP
endpoint and the installed MCP owner. Tools are discovered at enablement, not
translated into this embedded package. The separate personal installation
requires endpoint, address and credential approval, then a session binding.
Its data never passes through the five-document store automatically.

To exercise the real HTTP service at that same commit, build KeeCo
(`npm run build:test`), install the upstream dependencies in a Python 3.11+
virtual environment, and run:

```sh
npm exec -- tsx scripts/acceptance/linkeemem-master.ts /path/to/link-to-memory /path/to/venv/bin/python
```

The check starts its own loopback server with a fresh token and disposable data.
It enables the Skill and MCP components together and compares all discovered operations with the server catalog, exercises calls
through the session binding, checks document scope and partially available views,
and verifies revocation. No model key is needed.

At this pin the document catalog returns relative names. In-place indexing uses
absolute source IDs. KeeCo verifies the profile location using an upload from
the document catalog. Without a verifiable upload, only exact relative-source
matches can be returned. A miss is reported as an unidentified document source.
The SQL database may reside independently of the knowledge base. If master
reports a stale index, KeeCo surfaces the need to rebuild it in LinkeeMem.

### PostgreSQL preview upgrade

For a database that ran the PR preview's `0413_linkeemem_experience_requests.sql`,
stop KeeCo and run the following in its application schema before the normal
migration. This transfers the verified preview receipt to the final migration
number and preserves previously issued experience IDs.

```sql
UPDATE keeco_schema_migrations
SET name = '0414_linkeemem_experience_requests.sql',
    checksum = '549f6add65bbd083d6818546b4a5ae3d9956a1f1392761d9bc60a0a518008fab'
WHERE name = '0413_linkeemem_experience_requests.sql'
  AND checksum = '6bd1328dc75f8522ff2ff27f4b71bea34e1997900c9a8c26c0e7f68960288454';
```
