import { EXTERNAL_MODEL_ALIAS, type ExternalModelAccess } from './model-relay.js';

export const DSH_MODEL_TOKEN_ENV = 'KEECO_DSH_MODEL_RELAY_TOKEN';
// DSH advertises this opaque value through ACP's standard model config option.
export const DSH_MODEL_OPTION = JSON.stringify(['keeco', EXTERNAL_MODEL_ALIAS]);

/** Preserve the interpreter entrypoint; --patch belongs to dsh, not Node. */
export function deepseekModelArgs(args: string[], patch: string) {
  const profile = args.indexOf('--profile');
  if (profile < 0 || !args[profile + 1])
    throw new Error('external_agent_model_overlay_unsupported');
  let end = profile + 2;
  while (args[end] === '--patch' && args[end + 1]) end += 2;
  return [...args.slice(0, end), '--patch', patch, ...args.slice(end)];
}

/** Official --patch configuration overlay, scoped to one owned process. */
export function deepseekModelPatch(url: string, access: ExternalModelAccess) {
  return [
    {
      id: 'llm-pi-ai',
      config: {
        providers: {
          keeco: {
            displayName: 'KeeCo',
            apiKeyEnv: DSH_MODEL_TOKEN_ENV,
            api:
              access.protocol === 'anthropic.messages'
                ? 'anthropic-messages'
                : 'openai-completions',
            baseURL: access.protocol === 'anthropic.messages' ? url : `${url}/v1`,
            defaultContextWindow: access.contextLength,
            defaultMaxTokens: access.maxOutputTokens,
            models: [{ id: EXTERNAL_MODEL_ALIAS, name: 'KeeCo', reasoningEfforts: false }]
          }
        }
      }
    },
    ...['acp', 'agent-default-model'].map((id) => ({
      id,
      config: { provider: 'keeco', model: EXTERNAL_MODEL_ALIAS }
    }))
  ];
}
