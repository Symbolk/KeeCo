# Feishu channel

Adapts Feishu receiving and sending to authorized channel operations and records provider receipts or failures.

## Configuration

Configure the actual channel fields in enterprise administration → plugin details → online configuration. Secrets are encrypted and not echoed; later operations consume saved values. Application permissions, identity binding, callback verification, destination authorization and provider limits remain required. No conversation keys.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
