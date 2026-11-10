# DingTalk channel

Sends authorized DingTalk messages through the configured adapter and records receipts or provider failures. Sending does not imply support for every incoming message type.

## Configuration

Configure actual channel fields in enterprise administration → plugin details → online configuration. Secrets are encrypted and not echoed. Application permissions and target bindings require separate setup; respect callback verification where used and provider limits. No conversation keys.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
