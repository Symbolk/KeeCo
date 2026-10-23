# Agent registry

Registers scoped executable definitions and releases registrations with the scope. The registry is separate from store visibility, publication status and run authorization.

## Configuration

Manage instructions, models, skills and plugins in agent editing and publication. No separate registry conversation parameters.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
