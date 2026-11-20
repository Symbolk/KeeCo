/** Resolve a visible interactive label, never an arbitrary ancestor containing that text. */
export function clickTargetExpression(text: string): string {
  return `(() => {
    const clean = value => value.replace(/\\s+/g, ' ').trim();
    const wanted = clean(${JSON.stringify(text)});
    const candidates = [...document.querySelectorAll('a,button,[role="button"],[role="menuitem"],[role="tab"],input[type="submit"],input[type="button"],summary,[onclick]')]
      .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !el.disabled)
      .filter(el => clean(el.getAttribute('aria-label') || el.innerText || el.value || el.textContent || '') === wanted);
    const matches = candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)));
    if (matches.length !== 1) throw new Error('appweave_text_target_' + (matches.length ? 'ambiguous' : 'missing') + ': use a CSS selector from capture_page');
    const parts = [];
    for (let el = matches[0]; el; el = el.parentElement) {
      const tag = el.tagName.toLowerCase();
      const siblings = el.parentElement ? [...el.parentElement.children].filter(node => node.tagName === el.tagName) : [el];
      parts.unshift(tag + ':nth-of-type(' + (siblings.indexOf(el) + 1) + ')');
    }
    return parts.join(' > ');
  })()`;
}

export async function resolveClickTarget(
  port: number,
  text: string,
  hint?: string,
  signal?: AbortSignal
) {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('appweave_cdp_port_required');
  const active = AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]);
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: active,
    redirect: 'error'
  });
  const pages = (await response.json()) as {
    type: string;
    title: string;
    url: string;
    webSocketDebuggerUrl: string;
  }[];
  const page = pages.find(
    (p) => p.type === 'page' && (!hint || p.title.includes(hint) || p.url.includes(hint))
  );
  if (!page) throw new Error('appweave_page_missing');
  const endpoint = new URL(page.webSocketDebuggerUrl);
  if (
    endpoint.protocol !== 'ws:' ||
    endpoint.hostname !== '127.0.0.1' ||
    endpoint.port !== String(port)
  )
    throw new Error('appweave_cdp_endpoint_invalid');
  active.throwIfAborted();
  const socket = new WebSocket(endpoint);
  let abort: (() => void) | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      abort = () => reject(active.reason);
      active.addEventListener('abort', abort, { once: true });
      socket.addEventListener('error', () => reject(new Error('appweave_cdp_connection_failed')));
      socket.addEventListener('close', () => reject(new Error('appweave_cdp_closed')));
      socket.addEventListener('open', () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression: clickTargetExpression(text), returnByValue: true }
          })
        )
      );
      socket.addEventListener('message', (event) => {
        try {
          const message = JSON.parse(String(event.data));
          if (message.id !== 1) return;
          const failure =
            message.error?.message ?? message.result?.exceptionDetails?.exception?.description;
          if (failure) reject(new Error(String(failure)));
          else if (typeof message.result?.result?.value === 'string')
            resolve(message.result.result.value);
          else reject(new Error('appweave_click_target_invalid'));
        } catch (error) {
          reject(error);
        }
      });
      if (active.aborted) abort();
    });
  } finally {
    if (abort) active.removeEventListener('abort', abort);
    socket.close();
  }
}
