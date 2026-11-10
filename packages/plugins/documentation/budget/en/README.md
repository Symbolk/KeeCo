# Budgets and usage

Checks limits before execution and settles actual model and non-model usage after execution. Usage and billing ledgers remain authoritative. Changing conversations or plugin combinations cannot bypass exhausted budgets.

## Configuration

Manage quotas, rate limits and prices in the corresponding resource administration forms. Task limits may be stricter than resource policies. There is no conversation budget bypass.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
