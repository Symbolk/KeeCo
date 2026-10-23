# Session projections

Registers explicit projections over session events for runtime consumers. Projections are read views, not a new ledger, and cannot invent execution facts when events are missing.

## Configuration

No independent user form. Plugins register projection handlers and manage their lifecycles.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
