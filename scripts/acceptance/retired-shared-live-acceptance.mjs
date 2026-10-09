// These historical probes mutate shared product data and do not own a complete
// cleanup boundary. Keep the source as evidence, but fail before any I/O.
// Do not add an environment-variable bypass: port numbers and test tenants do
// not prove database isolation. Port useful assertions into an owned disposable
// schema harness, such as market-standard-browser.ts or published-agent-browser.mjs.
throw new Error(
  'Shared-database acceptance scripts are retired: they leave test data and may overwrite product settings. ' +
    'Use scripts/acceptance/market-standard-browser.ts, scripts/acceptance/published-agent-browser.mjs, ' +
    'or an integration test that creates and drops its own schema from .local/test-database.yaml.'
);
