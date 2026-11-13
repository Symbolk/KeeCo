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

Develop shared Web and desktop features against SQLite first. The default setup prepares an ignored local desktop configuration with the application on `http://127.0.0.1:9900` and Vite on port `9901`. The trusted desktop host creates the local owner, manages SQLite and uses the operating system keychain. Existing configuration is preserved. Native prerequisites depend on the platform; see [desktop development](apps/desktop/README.md).

On Windows, see [Desktop development on WSL](apps/desktop/README.md#desktop-development-on-wsl) for the Ubuntu dependencies and keyring setup needed to open the KeeCo desktop window.

To use the same local owner, files and SQLite database in your default browser, stop the desktop development process and run:

```sh
npm run dev web
```

Use `npm run dev both` to open the desktop window and browser together with one backend and one Vite server. All three commands read `config/local.yaml`. When a browser is requested, the trusted host opens and authorizes a tab at its configured origin (by default `http://127.0.0.1:9900`). If the browser session has expired, restart the same command to open a fresh authorized tab. Browser-enabled launches keep external agent execution disabled in the shared backend. Use the desktop-only command to develop that capability.

For a PostgreSQL deployment, `npm run setup -- --postgres` prepares `config/web.local.yaml`. Configure its independent database, attachments and controlled credentials, apply the database migrations, then run `npm run dev web -- --config config/web.local.yaml`. This explicitly selected backend serves the browser client through Vite at `http://127.0.0.1:5173`.

Configure real model access through the application's supported authorization and model gateway. Missing model access is an unavailable capability; no simulated model is provided by setup. Local content does not automatically become remote account content.

## Validation and contributions

See [CONTRIBUTING.md](CONTRIBUTING.md) for checks and isolated test requirements, and [the documentation guide](docs/README.md) for public documentation boundaries. Report vulnerabilities through [SECURITY.md](SECURITY.md).

## Licensing

A repository-wide license has not yet been selected by the rights holder. Public availability alone does not grant an open-source license. Third-party licenses and attribution remain applicable to their respective components; preserve the notices supplied with dependencies and vendored code. Release licensing and distribution scope remain pending.
