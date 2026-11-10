import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getEntryContextOptions, resolveSuperEntry } from './superEntry';
import { clearSessionHint, markSessionPresent } from './session';

const fetchMock = vi.fn();

it.each([
  [503, 'entry_model_timeout', '模型未能及时完成事项识别。你的输入已保留。'],
  [503, 'entry_model_configuration_required', '当前模型通道验证失败，请更换模型。'],
  [429, 'entry_model_rate_limited', '当前模型请求较多，请稍后重试或更换模型。']
])('preserves the public recovery message for %s / %s', async (status, code, message) => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ code, error: message }), {
      status: Number(status),
      headers: { 'Content-Type': 'application/problem+json' }
    })
  );
  await expect(
    resolveSuperEntry({ goal: '继续整理验收问题', modelPreference: 'model', requestKey: 'request' })
  ).rejects.toMatchObject({ status, message, body: { code, error: message } });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  markSessionPresent();
});
afterEach(() => {
  fetchMock.mockReset();
  clearSessionHint();
  vi.unstubAllGlobals();
});
function respond(value: unknown) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(value), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  );
}
it('sends only the goal, selected model and stable routing identity', async () => {
  const decision = {
    target: { kind: 'matter', id: 'm1' },
    context: [],
    scene: 'industry',
    reason: '继续同一事项'
  };
  respond(decision);
  const body = { goal: '继续排查温升', modelPreference: 'model', requestKey: 'request-1' };
  expect(await resolveSuperEntry(body)).toEqual(decision);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(new URL(url, 'http://localhost').pathname).toBe('/api/self/v1/entry/resolve');
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual(body);
});
it('rejects malformed routing targets instead of silently creating a conversation', async () => {
  respond({ target: { kind: 'user', id: 'x' }, context: [], scene: 'general', reason: 'bad' });
  await expect(
    resolveSuperEntry({ goal: '继续', modelPreference: '', requestKey: 'request' })
  ).rejects.toThrow('智能入口返回结果无效');
});
it('loads the authorized context catalog and rejects incomplete source metadata', async () => {
  respond({ items: [], truncated: false });
  expect(await getEntryContextOptions()).toEqual({ items: [], truncated: false });
  respond({ items: [{ kind: 'matter', id: 'm1' }], truncated: false });
  await expect(getEntryContextOptions()).rejects.toThrow('上下文目录格式无效');
});
it('rejects continuation display metadata for a different target', async () => {
  respond({
    target: { kind: 'matter', id: 'm1' },
    targetInfo: { kind: 'matter', id: 'm2', title: '别的事项', summary: '', canContinue: true },
    context: [],
    scene: 'general',
    reason: '继续'
  });
  await expect(
    resolveSuperEntry({ goal: '继续', modelPreference: '', requestKey: 'request' })
  ).rejects.toThrow('智能入口返回结果无效');
});
it('forwards cancellation to the routing request', async () => {
  respond({ context: [], scene: 'general', reason: '新的需求' });
  const controller = new AbortController();
  await resolveSuperEntry(
    { goal: '你好', modelPreference: '', requestKey: 'request' },
    controller.signal
  );
  expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
});
