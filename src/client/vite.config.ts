import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'vite';
import YAML from 'yaml';
import { allowHttpDevelopmentSessionCookies, resolveApiProxyTarget } from './apiProxyTarget';
import { brandingAssetDefines, defaultFaviconUrl } from './brandingAssets';
import { pdfAssetsPlugin } from './pdfAssets';
import { appearanceTypographyCss } from './shared/appearanceTypographyCss';
import { WORKFLOW_EDITOR_VITE_DEDUPE } from './shared/authoring/agentWorkflow/canvas/viteDedupe';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(__dirname, '../..');
const sharedRoot = path.join(__dirname, 'shared');
const sharedAliases = [
  ['api/runtime', 'api/runtime/index.ts'],
  ['auth/core', 'auth/core/index.ts'],
  ['branding/provider', 'branding/provider/index.ts'],
  ['domain/i18n', 'domain/i18n/index.ts'],
  ...[
    'agent',
    'agent-lifecycle',
    'api',
    'auth',
    'branding',
    'pluginPresentation',
    'domain',
    'hooks',
    'sandbox',
    'shell',
    'telemetry',
    'theme'
  ].map((subpath) => [
    subpath,
    subpath === 'agent-lifecycle' ? 'agentLifecycle/index.ts' : `${subpath}/index.ts`
  ])
].map(([subpath, entry]) => ({
  find: new RegExp(`^@keeco/shared/${subpath}$`),
  replacement: path.join(sharedRoot, entry)
}));

export default defineConfig(() => {
  // Direct browser development may use a separate Web backend while the
  // desktop host continues to own config/local.yaml and its personal data.
  const configPath = [
    path.join(repoRoot, 'config/web.local.yaml'),
    path.join(repoRoot, 'config/local.yaml'),
    path.join(repoRoot, 'config/example.yaml')
  ].find((candidate) => existsSync(candidate));
  let settings: { server?: { host?: string; port?: number } } = {};
  try {
    if (configPath) settings = YAML.parse(readFileSync(configPath, 'utf8'));
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error();
    const host = settings.server?.host;
    const port = settings.server?.port;
    if (host !== undefined && typeof host !== 'string') throw new Error();
    if (
      port !== undefined &&
      (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
    )
      throw new Error();
  } catch {
    // YAML parser errors can include complete lines containing credentials.
    throw new Error('Cannot read the KeeCo service YAML; check syntax and server.host/port.');
  }
  const host = (settings.server?.host ?? '127.0.0.1').replace(/^0\.0\.0\.0$/, '127.0.0.1');
  const port = settings.server?.port ?? 4310;
  const apiProxy = {
    target: resolveApiProxyTarget(`http://${host}:${port}`),
    // Preserve the browser-facing Host for WebSocket upgrades. The API checks
    // Origin against Host, so rewriting Host to the proxy target would reject
    // authenticated collaboration streams from the Vite development origin.
    changeOrigin: false,
    configure: allowHttpDevelopmentSessionCookies,
    ws: true,
    xfwd: true
  };

  return {
    envDir: false as const,
    css: { postcss: { plugins: [appearanceTypographyCss()] } },
    plugins: [
      react(),
      tailwindcss(),
      pdfAssetsPlugin(),
      {
        name: 'keeco-ux-preview',
        apply: 'serve',
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            const pathname = request.url?.split('?')[0];
            if (
              !['GET', 'HEAD'].includes(request.method ?? '') ||
              ![
                '/ux/enterprise-access',
                '/ux/enterprise-access/',
                '/ux/enterprise-access/index.html'
              ].includes(pathname ?? '')
            )
              return next();
            try {
              const html = readFileSync(
                path.join(repoRoot, 'docs/design/enterprise-access-ux/index.html'),
                'utf8'
              );
              response.setHeader('Content-Type', 'text/html; charset=utf-8');
              response.setHeader('Cache-Control', 'no-store');
              response.end(request.method === 'HEAD' ? undefined : html);
            } catch (error) {
              next(error);
            }
          });
        }
      },
      {
        name: 'keeco-branding-assets',
        transformIndexHtml: {
          order: 'pre',
          handler: (html) => html.replace('%KEECO_DEFAULT_FAVICON_URL%', defaultFaviconUrl)
        }
      }
    ],
    // Prism language components are UMD modules that reference a free
    // `Prism` identifier. Make that dependency explicit after Rolldown splits
    // the agent page into a lazy production chunk.
    define: {
      ...brandingAssetDefines,
      Prism: 'globalThis.Prism'
    },
    // Static release assets (avatars, logos, collaboration fixtures) live at
    // the repository public/ root; the served build is emitted to dist/client.
    publicDir: path.join(repoRoot, 'public'),
    // Prebundle the lazy review renderer before a user opens a working file.
    optimizeDeps: { include: ['@pierre/diffs', '@pierre/diffs/react'] },
    build: {
      outDir: path.join(repoRoot, 'dist/client'),
      emptyOutDir: true
    },
    resolve: {
      // The prompt material lazy-loads its editor. A second proxy installation
      // would give its provider and our Mention extension different contexts.
      dedupe: WORKFLOW_EDITOR_VITE_DEDUPE,
      alias: [
        {
          find: /^@keeco\/components\/(.+)$/,
          replacement: `${path.join(__dirname, 'components')}/$1`
        },
        { find: '@keeco/components', replacement: path.join(__dirname, 'components/index.ts') },
        {
          find: '@keeco/shared/authoring',
          replacement: path.join(sharedRoot, 'authoring')
        },
        ...sharedAliases,
        { find: /^@keeco\/shared\/(.+)$/, replacement: `${sharedRoot}/$1` },
        // Monaco embeds a copy of DOMPurify in its Markdown renderer. Resolve that
        // import to the same patched browser package used for the rest of the app.
        {
          find: /^\.\/dompurify\/dompurify\.js$/,
          replacement: path.join(__dirname, 'components/advanced/monacoSanitizer.ts')
        },
        {
          find: 'monaco-editor/esm/vs/editor/editor.worker.js',
          // Resolve through the installed package so npm workspace hoisting
          // cannot point the worker at a second Monaco copy.
          replacement: path.join(
            path.dirname(require.resolve('monaco-editor/package.json')),
            'esm/vs/editor/editor.worker.js'
          )
        },
        { find: '@keeco/shared', replacement: path.join(sharedRoot, 'index.ts') }
      ]
    },
    server: {
      port: 5173,
      strictPort: true,
      // Dev proxy: forward self-service + gateway API calls to the Node
      // gateway. The API address comes from the same service YAML the gateway
      // reads; browser requests stay same-origin. Generic Sandbox service
      // traffic remains under /api and uses the same authenticated route
      // contract as production.
      proxy: {
        '/api': apiProxy,
        '/docs': apiProxy,
        '/platform-config.json': apiProxy
      }
    }
  };
});
