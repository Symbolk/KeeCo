# Harness agent loop

Uses conversation context, model calls and authorized tools to append results until completion or waiting. Cancellation, approval, resource access and upper-level budgets still apply.

## Configuration

Trusted agentLoopConfig supports maxParallelToolCalls (positive integer) and agents declarations. Default concurrency depends on the runtime version. Trusted hosts assign and validate identifiers and references; the frontend does not generate entity IDs. No ordinary core configuration form.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
