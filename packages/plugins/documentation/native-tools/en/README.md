# Native tools

Publishes trusted task, resource and conversation operations with input constraints. Each invocation checks permission and approval before dispatch and retains a receipt. Visible tools do not grant unrestricted access or expose every platform service.

## Configuration

Select tools through agent or conversation capability settings. Per-call structured input supplies business parameters. There is no switch granting all permissions.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
