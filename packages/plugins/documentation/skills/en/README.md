# Skill runtime

Reads authorized skill revisions and checks dependencies for agent execution. Revision and resource references show what was used. Skill instructions do not grant network or file access; revoked resources cannot be used through stale pages.

## Configuration

Manage content, revisions and grants in skill details and agent skill selection. No independent Cordis conversation parameters.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
