# WeCom channel

Adapts WeCom receiving and sending to authorized channel operations and records provider receipts or failures.

## Configuration

Configure actual channel fields in enterprise administration → plugin details → online configuration. Saved secrets are encrypted and not echoed. Later operations use new values. Complete application permissions and bindings separately; verify callbacks and respect provider limits. No conversation keys.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
