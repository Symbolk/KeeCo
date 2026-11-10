import type { BrowserContext, Page } from 'playwright';

export function desktopOwner(
  page: Page,
  origin: string,
  name: string,
  path?: string
): Promise<{
  identity: { kind: 'local-owner'; ownerId: string };
  cookie: Awaited<ReturnType<BrowserContext['cookies']>>[number];
}>;

export function acceptanceHostCookie(dataRoot: string, origin: string): Promise<string>;
