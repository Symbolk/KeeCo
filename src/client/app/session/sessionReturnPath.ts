/** Only known conversation origins may supply the back destination. */
export function sessionReturnPath(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\\\r\n]/.test(value)) return undefined;
  if (/^\/(?:\?|$)/.test(value)) return value;
  if (/^\/automations(?:\/|\?|$)/.test(value)) {
    const url = new URL(value, 'https://keeco.invalid');
    if (url.pathname === '/automations' || url.pathname.startsWith('/automations/')) return value;
  }
  return undefined;
}
