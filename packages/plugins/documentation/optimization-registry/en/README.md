# Optimization registry

Connects registered agent and skill optimization handlers, candidate evaluations and adoption decisions in the conversation. Loading the registry does not evaluate or rewrite a published revision.

## Configuration

Candidate count, call and time budgets, and evaluation suites belong to optimization task settings. Platform assembly maintains the handlers.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
