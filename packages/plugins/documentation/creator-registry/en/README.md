# Creation registry

Routes registered creation commands to agent, skill and scheduled-task handlers. The conversation shows drafts, tests and pending publication. A registry alone cannot generate resources without its handlers.

## Configuration

No separate plugin form. Set the model, goal, budget and evaluation in the creation task. Publication still requires permission and confirmation.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
