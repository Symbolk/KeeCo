import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { newEntityId } from '@keeco/ids';
import { createOpenClawHost } from '../../packages/plugins/dist/builtin/external-agents/openclaw-host.js';
import { OpenClawNativeLibrary } from '../../packages/plugins/dist/builtin/external-agents/openclaw-library.js';

export async function seedOpenClawConversation(config, cwd, memory) {
  assert.ok(config?.nativeAcp.environment.OPENCLAW_CONFIG_PATH.includes('keeco-agent-login-live-'));
  const home = join(config.home, 'native-seed');
  await mkdir(home, {recursive: true});
  let ref;
  const host = await createOpenClawHost({ ...config, home, cwd, model: '', executableSha256: '',
    nativeConfiguration: true, writable: false, signal: AbortSignal.timeout(240000),
    scope: {tenantId: newEntityId(), workspaceId: newEntityId(), accountId: newEntityId(), connectionId: newEntityId()},
    fileIO: { read: async () => { throw new Error('seed has no file access'); }, write: async () => {throw new Error('seed has no file access');} }
  });
  try {
    await host.protocol.prepare();
    const result = await host.protocol.execute(`记住验收口令 ${memory}，下一轮请回忆。现在只回复已记住，不使用工具。`, newEntityId(), async (_id, context) => { ref = `agent:main:a2a:default:direct:keeco:${context}`; });
    assert.equal(result.state, 'completed', result.output.replaceAll(memory, '[验收口令]'));
  } finally { await host.close(); }
  const library = new OpenClawNativeLibrary(config);
  try { assert.ok((await library.read()).sessions.some(row => row.externalRef === ref), 'native CLI must discover the seeded conversation'); }
  finally {await library.close();}
  return {ref, close: async () => {}, diagnostics: async () => []};
}
