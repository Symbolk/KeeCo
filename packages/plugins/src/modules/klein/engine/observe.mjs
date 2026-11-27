import { upstreamModule } from '../compiler/workflow.mjs';
import { lock } from './toolchain.mjs';

export async function observeWorkflow(root, page, args, check) {
  const { collectGraphPage, responseShape } = await upstreamModule(root, lock.adaptation);
  const origin = new URL(page.url()).origin;
  await check();
  const observation = await collectGraphPage(page, args.nodeId, {
    entrances: args.entrances,
    triggers: args.triggers,
    widgets: args.widgets,
    formStates: args.formStates
  });
  await check();
  if (new URL(page.url()).origin !== origin) throw Error('ORIGIN_CHANGED');
  if (!args.reads?.length) return observation;
  const { requestFor, validateRequest } = await upstreamModule(root, 'runtime/contract.mjs');
  const { decodeResponse } = await upstreamModule(root, 'runtime/response.mjs');
  const network = [];
  for (const { tool, request, arguments: values = {} } of args.reads) {
    validateRequest(request);
    if (request.method !== 'GET' || request.body !== undefined)
      throw Error('Page observation requires a GET read');
    const bound = requestFor({ request }, values);
    await check();
    const text = await page.evaluate(
      async ({ origin, path }) => {
        const target = new URL(path, globalThis.location.href);
        if (globalThis.location.origin !== origin || target.origin !== origin)
          throw Error('ORIGIN_CHANGED');
        const response = await globalThis.fetch(target, {
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal: globalThis.AbortSignal.timeout(10000)
        });
        if (!response.ok || !response.body)
          throw Error('Observation read failed: ' + response.status);
        const reader = response.body.getReader(),
          decoder = new globalThis.TextDecoder();
        let bytes = 0,
          text = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return text + decoder.decode();
          bytes += value.length;
          if (bytes > 1_000_000) {
            await reader.cancel();
            throw Error('Observation response too large');
          }
          text += decoder.decode(value, { stream: true });
        }
      },
      { origin, path: bound.path }
    );
    await check();
    if (new URL(page.url()).origin !== origin) throw Error('ORIGIN_CHANGED');
    const value = await page.evaluate(decodeResponse, { text, response: bound.response });
    network.push({
      kind: 'network',
      id: 'network-' + tool,
      tool,
      method: 'GET',
      path_template: request.path,
      response_shape: responseShape(value)
    });
  }
  return { page: observation, network };
}
