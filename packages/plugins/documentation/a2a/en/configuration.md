# A2A protocol: configuration

Configure entry points and access through agent publication and protocol management. Clients supply protocol requests. No conversation-level protocol switch.

For shareable cards, configure `server.a2aPublicOrigin` with the publishing Web deployment's reachable HTTPS origin, serving the app, `/api/` and `/a2a/`. Restart the deployment, enable both A2A and public card discovery on the agent, publish a store release and install it. Share its QR code or link from the release panel. Personal releases and existing non-public agents are not advertised.

KeeCo recipients scan or paste the link, verify the site, and sign in there with their own account. They need a grant for the installed release. Sending the first prompt opens their Session on that site. An A2A 1.0 client can GET the same URL and use its own separately provisioned, endpoint-authorized A2A credential with the advertised JSON-RPC interface. The link is not a credential.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
