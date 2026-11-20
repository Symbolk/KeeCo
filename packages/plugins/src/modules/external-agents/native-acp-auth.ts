import { record } from './desktop-rpc.js';

/** Select only a verified native ceremony. Never copy credentials or start browser login. */
export async function authenticateNativeAcp(
  provider: string,
  init: Record<string, unknown>,
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>
) {
  if (provider !== 'cursor') return;
  if (
    !Array.isArray(init.authMethods) ||
    !init.authMethods.some((method) => record(method).id === 'cursor_login')
  )
    throw new Error('external_agent_native_auth_unsupported');
  await request('authenticate', { methodId: 'cursor_login' });
}
