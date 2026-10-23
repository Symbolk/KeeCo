# Agent driver

Connects bound agent steps to managed model and tool calls, streams output, and handles cancellation and results. Provider failures and timeouts remain execution failures; simulated text cannot replace actual calls.

## Configuration

Select models and reasoning controls in model or agent settings. Provider configuration owns endpoints and credentials. There is no conversation driver replacement form.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
