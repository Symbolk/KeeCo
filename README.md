# KeeCo

KeeCo is a personal agent application with shared conversation components for Web and native clients. The Node.js backend supplies identity, authorization, execution, storage and application capabilities. Availability depends on the configured backend and trusted host; a catalog entry or a successful build does not establish that a capability is ready.

[首次使用 KeeCo](src/documentation/content/app/guide.md)

## Development

Use **Node.js 24 and npm 11**. npm is the repository package manager; use `package-lock.json` and `npm ci` to install its resolved dependency graph.

```sh
npm ci
npm run setup
npm run dev
```

Develop shared Web and desktop features against SQLite first. The default setup prepares an ignored local configuration and preserves existing configuration. The trusted desktop host runs the shared UI, creates the local owner, manages SQLite and uses the operating system keychain. Native prerequisites depend on the platform; see [desktop development](apps/desktop/README.md).

To develop or test the account-backed Web server used for hosted deployments, run `npm run setup -- --web` in a fresh checkout, then configure an independent PostgreSQL database and a controlled credential source using [the generic template](config/example.yaml). This server requires persistent account storage. Setup preserves existing configuration and local owner data.

Configure real model access through the application's supported authorization and model gateway. Missing model access is an unavailable capability; no simulated model is provided by setup. Local content does not automatically become remote account content.

## Validation and contributions

See [CONTRIBUTING.md](CONTRIBUTING.md) for checks and isolated test requirements, and [the documentation guide](docs/README.md) for public documentation boundaries. Report vulnerabilities through [SECURITY.md](SECURITY.md).

## Licensing

A repository-wide license has not yet been selected by the rights holder. Public availability alone does not grant an open-source license. Third-party licenses and attribution remain applicable to their respective components; preserve the notices supplied with dependencies and vendored code. Release licensing and distribution scope remain pending.
