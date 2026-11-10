# System prompt assembly

Assembles runtime context, identity, persona text and tool information for each model turn. Prompt text does not expand authorization or promote untrusted documents to system rules.

## Configuration

Trusted host composition supports includeHarnessIdentity and includeRuntimeContext (default true), personaPrefix and personaSuffix (default empty), and toolOrder (tool-name array). No user conversation form. Agent instructions belong in the agent editor.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
