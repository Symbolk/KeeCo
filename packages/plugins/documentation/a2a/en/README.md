# A2A protocol

Exposes authorized published agents to protocol clients, validates identity and targets, and maps requests to tasks and results. Publishing does not grant anonymous access or bypass model, tool and resource permissions.

## Configuration

Configure entry points and access through agent publication and protocol management. Clients supply protocol requests. No conversation-level protocol switch.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
