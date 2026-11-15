/** Credentials belong in the sealed field. Never persist them inside a catalog URL. */
export function isProviderEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ['https:', 'http:', 'wss:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
