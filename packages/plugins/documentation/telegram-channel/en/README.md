# Telegram channel

Adapts configured Telegram messages to authorized channel processing and records receipts or failures. Message types and direction support depend on the actual adapter.

## Configuration

Configure actual channel fields in enterprise administration → plugin details → online configuration. Secrets are encrypted and not echoed; later operations read new values. Complete application permissions and target bindings separately, verify callbacks where used and respect provider limits. No conversation keys.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
