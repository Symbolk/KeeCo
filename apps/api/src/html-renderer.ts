import type { FastifyInstance } from 'fastify';

// A stateless rendering boundary, not a file store or another preview app.
// srcdoc inherits the app CSP (including script-src-attr 'none'); a separate
// response lets file scripts run without relaxing the application's policy.
export const HTML_RENDERER_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; script-src-attr 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'; sandbox allow-scripts; frame-ancestors 'self'";

export function registerHtmlRenderer(app: FastifyInstance): void {
  app.get(
    '/api/self/v1/files/render-html',
    { config: { helmet: false } },
    async (_request, reply) => {
      return reply
        .header('Content-Security-Policy', HTML_RENDERER_POLICY)
        .header('Cache-Control', 'no-store')
        .header('Referrer-Policy', 'no-referrer')
        .header('X-Content-Type-Options', 'nosniff')
        .type('text/html; charset=utf-8')
        .send(`<!doctype html><html><head><meta charset="utf-8"></head><body><script>
addEventListener('message', function receive(event) {
  if (event.source !== parent || event.data?.type !== 'keeco-html-source' || typeof event.data.html !== 'string') return;
  removeEventListener('message', receive);
  document.open();
  document.write(event.data.html);
  document.close();
});
parent.postMessage({type:'keeco-html-ready'}, '*');
</script></body></html>`);
    }
  );
}
