import { BrowserNetworkPolicy } from '@keeco/contracts';
export {
  classifyHost,
  type DevServiceMapping,
  type EgressPolicyOptions,
  type EgressVerdict
} from '@keeco/contracts';

/** Playwright adapter for the URL policy also enforced by the Electron host. */
export class EgressPolicy extends BrowserNetworkPolicy {
  /** Install on a Playwright browser context: every request passes the gate. */
  async install(context: import('playwright').BrowserContext): Promise<void> {
    if (!this.allowPublicNetwork)
      await context.routeWebSocket('**/*', (route) => {
        if (this.check(route.url()).allowed) route.connectToServer();
        else route.close();
      });
    return context
      .route('**/*', async (route) => {
        const verdict = this.check(route.request().url());
        if (verdict.allowed) await route.continue();
        else await route.abort('blockedbyclient');
      })
      .then(() => undefined);
  }
}
