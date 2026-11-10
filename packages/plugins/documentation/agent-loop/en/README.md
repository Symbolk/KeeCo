# Agent loop

Advances durable runs and call ledgers through execution, waits, approvals, cancellation and recovery. Displayed prose is not proof of task completion; restart does not approve pending calls.

## Configuration

Administrators configure concurrency, leases and recovery in runtime settings and restart the affected service. Pause, resume and cancel through task controls. No conversation concurrency bypass.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
