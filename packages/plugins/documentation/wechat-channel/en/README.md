# WeChat channel

Adapts messages for configured WeChat official accounts. Supported receiving, sending and message types depend on the adapter; inspect actual receipts.

## Configuration

Configure actual channel fields in enterprise administration → plugin details → online configuration. Secrets are encrypted and not echoed. Application permissions, callback verification, target binding and provider rate limits remain required. No conversation keys.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
