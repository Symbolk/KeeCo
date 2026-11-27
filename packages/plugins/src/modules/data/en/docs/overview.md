# Using DataMind

## When it helps

You have documents, tables or relationship data and need answers grounded in the source text, exact calculations, or the connections between records. DataMind only works with material you provide or name explicitly; it never scans every file on its own.

## Connect sources

- Attach a file to the conversation to connect it, or give the project path of a file already in the project; there is no need to upload it again.
- A piece of text or a set of structured records can be saved as a source directly.
- Syncing a project folder brings in added, changed and deleted files; the originals are left untouched.

## Four ways to query

- **Analyze**: ask in plain language and get conclusions with citations to the source, exact calculations, and the ranges that were not read.
- **Search**: keyword search works right away; semantic search needs an index first and an embedding model chosen in Settings, which may incur model costs.
- **Tables**: run read-only SQL on a connected table. Use functions such as `decimal_sum` for amounts instead of floating-point math, and never assume a unit.
- **Relations**: after the agent extracts entity relations from a document, it can follow them to related records. Relations are a model's judgment; a traceable citation does not prove the judgment right.

## Data versions

Sources are published in versions: prepare, verify, freeze, publish. A published version can be rolled back, protected, exported and restored, and the retention policy can be changed. Removing a source only withdraws its connection; the original file and published versions are kept.

## Grants

Reading, connecting, indexing, changing and publishing are each authorized on their own. Once a grant is revoked the operation stops working; connected sources are not deleted.
