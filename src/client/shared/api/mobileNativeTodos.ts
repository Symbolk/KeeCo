import type { MobileNativeBridge } from '@keeco/contracts/mobile-native-bridge';
export async function mobileNativeTodoResponse(
  bridge: MobileNativeBridge,
  method: string,
  path: string,
  query: URLSearchParams,
  body: unknown,
  signal?: AbortSignal
): Promise<Response | null> {
  if (!path.startsWith('/api/v1/personal-todos')) return null;

  const extra =
    path === '/api/v1/personal-todos/capabilities' && method === 'GET'
      ? 'todo.capabilities'
      : path === '/api/v1/personal-todos/reminders/open' && method === 'POST'
        ? 'todo.reminders.open'
        : path === '/api/v1/personal-todos/reminders/request' && method === 'POST'
          ? 'todo.reminders.request'
          : undefined;
  const links = /^\/api\/v1\/personal-todos\/links\/([^/]+)\/([^/]+)$/.exec(path);
  const match = /^\/api\/v1\/personal-todos(?:\/([^/]+)(\/delete)?)?$/.exec(path);
  if (!match && !extra && !links) return null;
  const id = match?.[1];
  const operation =
    extra ??
    (links && method === 'GET'
      ? 'todo.links'
      : method === 'GET'
        ? id
          ? 'todo.get'
          : 'todo.list'
        : method === 'POST'
          ? match?.[2]
            ? 'todo.delete'
            : id
              ? 'todo.update'
              : 'todo.create'
          : null);
  if (!operation) return null;
  const payload = extra
    ? {}
    : links
      ? { kind: links[1], target: decodeURIComponent(links[2]!) }
      : method === 'GET'
        ? id
          ? { id }
          : query.has('cursor')
            ? { cursor: query.get('cursor') }
            : {}
        : { ...(typeof body === 'object' && body !== null ? body : {}), ...(id ? { id } : {}) };
  try {
    const result = await bridge.request(operation, payload, { signal });
    const failure =
      result &&
      typeof result === 'object' &&
      'ok' in result &&
      result.ok === false &&
      'status' in result &&
      'code' in result &&
      'message' in result
        ? (result as { status: number; code: string; message: string })
        : null;
    return new Response(
      JSON.stringify(
        failure ? { error: { code: failure.code, message: failure.message } } : result
      ),
      {
        status: failure?.status ?? 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' }
      }
    );
  } catch {
    signal?.throwIfAborted();
    return new Response(
      JSON.stringify({
        error: { code: 'todo_native_unavailable', message: '本机待办暂不可用，请重试。' }
      }),
      { status: 503, headers: { 'content-type': 'application/json' } }
    );
  }
}
