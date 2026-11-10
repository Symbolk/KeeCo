# Host service adapter

Connects trusted platform services to the current runtime scope and releases them with that scope. This internal adapter does not grant all permissions or represent a separately purchasable capability.

## Configuration

No independent user form. The host composition specifies targets and dependencies. Configure public parameters in the corresponding business plugin.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
