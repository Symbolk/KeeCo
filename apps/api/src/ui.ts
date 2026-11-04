export function acceptsHtml(accept: string | undefined): boolean {
  if (!accept) return false;
  for (const entry of accept.split(',')) {
    const [media, ...parameters] = entry.split(';');
    if (media?.trim().toLowerCase() !== 'text/html') continue;
    const quality = parameters.find((value) => value.trim().startsWith('q='));
    const weight = quality ? Number(quality.trim().slice(2)) : 1;
    return Number.isFinite(weight) && weight > 0 && weight <= 1;
  }
  return false;
}

export function isServicePath(url: string): boolean {
  const pathname = url.split('?')[0]!;
  return (
    /^\/(api|a2a|health|v1|v2|docs|docs-site)(\/|$)/.test(pathname) ||
    pathname === '/platform-config.json'
  );
}
