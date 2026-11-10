// Dedicated Web qualification credentials are supplied only to real-model acceptance.
import { open } from 'node:fs/promises';

export async function readWebWorkflowModel(path) {
  if (!path) throw new Error('Provide the private Web test model JSON file as the third argument.');
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0))
      throw new Error('The Web test model configuration must be a private file (mode 0600).');
    let config;
    try {
      config = JSON.parse(await file.readFile('utf8'));
    } catch {
      throw new Error('Invalid Web test model JSON.');
    }
    if (
      !config ||
      !['baseUrl', 'apiKey', 'modelId'].every(
        (key) => typeof config[key] === 'string' && config[key].trim()
      ) ||
      !Number.isSafeInteger(config.contextLength) ||
      config.contextLength < 1024
    )
      throw new Error('Web test model requires baseUrl, apiKey, modelId and contextLength.');
    const url = URL.parse(config.baseUrl);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw new Error('Use an HTTPS gateway baseUrl without embedded credentials or query.');
    return config;
  } finally {
    await file.close();
  }
}

export async function registerWebWorkflowModel(api, pool, actor, config, alias) {
  const { data: provider } = await api('/api/v1/model-providers?scope=own', {
    providerKey: alias,
    name: 'Web 工作流验收',
    baseUrl: config.baseUrl,
    apiKey: config.apiKey
  });
  const { data: model } = await api('/api/v1/models?scope=own', {
    providerId: provider.id,
    modelId: alias,
    name: config.modelId,
    upstreamModelId: config.modelId,
    protocol: 'openai.chat',
    contextLength: config.contextLength,
    maxOutputTokens: 1024
  });
  const receipts = async () =>
    (
      await pool.query(
        `SELECT t.request_id, t.status, u.id AS usage_id, u.status AS usage_status, u.total_tokens
       FROM request_traces t LEFT JOIN usage_events u
         ON u.tenant_id=t.tenant_id AND u.request_id=t.request_id
         AND u.subject_user_id=t.user_id AND u.model_catalog_id=t.model_catalog_id
         AND u.provider_id=t.provider_id
      WHERE t.tenant_id=$1 AND t.user_id=$2 AND t.model_catalog_id=$3 AND t.provider_id=$4
      ORDER BY t.created_at, t.request_id`,
        [actor.tenantId, actor.id, model.id, provider.id]
      )
    ).rows;
  return { model, receipts };
}
