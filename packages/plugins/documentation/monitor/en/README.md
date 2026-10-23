# Runtime monitoring

Keeps bounded diagnostic events with timestamps, components, levels and cursors. Old events are evicted at capacity and subscriptions end with the scope. Events are in memory and do not replace audit, billing or recovery ledgers.

## Configuration

Conversation capacity is an integer from 1 to 10000, default 300. New tasks use the saved combination. Platform monitor.capacity accepts 10–10000 and requires the administrator deployment workflow; these scopes are different.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
