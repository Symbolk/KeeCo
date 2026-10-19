// First-party fixture: the realistic SDK path. Node's global fetch (undici)
// honors HTTP(S)_PROXY only with NODE_USE_ENV_PROXY=1 and then reaches every
// origin — http:// included — through a CONNECT tunnel to the proxy. The host
// injects nothing for this; the operator passes NODE_USE_ENV_PROXY via the env
// allowlist. argv[2]: JSON { approvedPort, firstPartyPort, injectedName }
// Node runtime globals (fetch, AbortSignal) are declared for this directory
// by eslint.config.js; an in-file /* global */ here would redeclare them.
const config = JSON.parse(process.argv[2] ?? '{}');

async function probe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    const cause = error?.cause;
    return {
      status: 0,
      error: `${error?.name ?? 'Error'}:${cause?.code ?? cause?.message ?? error?.message ?? 'error'}`
    };
  }
}

const result = {
  envProxy: process.env.NODE_USE_ENV_PROXY ?? null,
  approved: await probe(`http://127.0.0.1:${config.approvedPort}/models`),
  firstParty: await probe(`http://127.0.0.1:${config.firstPartyPort}/leak`),
  injected: config.injectedName ? (process.env[config.injectedName] ?? null) : null,
  hasPath: typeof process.env.PATH === 'string'
};
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exit(0);
