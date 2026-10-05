import { z } from 'zod';
import type { ModelParameters } from '@keeco/contracts/graph-definition';
import { ModelParameterError } from './parameters.js';

class GenerationParameterError extends ModelParameterError {
  constructor(message: string) {
    super('model_parameters_invalid');
    this.message = message;
  }
}

/** Integer graph configuration, distinct from catalog reasoning/speed profiles. */
const generationParametersSchema = z.strictObject({
  temperatureMilli: z.number().int().min(0).max(2000).optional(),
  topPMilli: z.number().int().min(0).max(1000).optional(),
  maxOutputTokens: z.number().int().min(1).max(1_000_000).optional(),
  frequencyPenaltyMilli: z.number().int().min(-2000).max(2000).optional(),
  presencePenaltyMilli: z.number().int().min(-2000).max(2000).optional(),
  topK: z.number().int().min(0).max(1000).optional(),
  responseFormat: z.enum(['text', 'json_object']).optional()
});

export function validateGenerationParameters(value: unknown): ModelParameters {
  const parsed = generationParametersSchema.safeParse(value);
  if (!parsed.success) throw new GenerationParameterError('模型生成参数无效，请检查数值范围。');
  return Object.fromEntries(Object.entries(parsed.data).filter(([, entry]) => entry !== undefined));
}

/** Map only protocol-defined fields; never forward arbitrary node properties. */
export function compileGenerationParameters(
  protocol: string,
  value: unknown,
  body: Record<string, unknown>
): Record<string, unknown> {
  const params = validateGenerationParameters(value);
  const chat = protocol === 'openai.chat' || protocol === 'ark.chat';
  const responses = protocol === 'openai.responses';
  const anthropic = protocol === 'anthropic.messages';
  const gemini = protocol === 'gemini.generate_content';
  if (!chat && !responses && !anthropic && !gemini)
    throw new GenerationParameterError('当前模型协议不支持生成参数。');
  const unsupported = (name: string): never => {
    throw new GenerationParameterError(`当前模型协议不支持${name}，请清空该项或选择支持的模型。`);
  };
  if (params.topK && !anthropic && !gemini) unsupported('候选词数量');
  if (params.frequencyPenaltyMilli !== undefined && !chat && !gemini) unsupported('频率惩罚');
  if (params.presencePenaltyMilli !== undefined && !chat && !gemini) unsupported('话题惩罚');
  if (anthropic && params.responseFormat === 'json_object') unsupported('JSON 对象输出');
  if (anthropic && params.temperatureMilli !== undefined && params.temperatureMilli > 1000)
    throw new GenerationParameterError('当前模型协议的温度必须在 0 到 1000 之间。');
  const output = { ...body };
  const fields: Record<string, unknown> = gemini
    ? { ...(body.generationConfig as Record<string, unknown> | undefined) }
    : output;
  if (params.temperatureMilli !== undefined) fields.temperature = params.temperatureMilli / 1000;
  if (params.topPMilli !== undefined) fields[gemini ? 'topP' : 'top_p'] = params.topPMilli / 1000;
  if (params.maxOutputTokens !== undefined)
    fields[gemini ? 'maxOutputTokens' : responses ? 'max_output_tokens' : 'max_tokens'] =
      params.maxOutputTokens;
  if (params.frequencyPenaltyMilli !== undefined)
    fields[gemini ? 'frequencyPenalty' : 'frequency_penalty'] = params.frequencyPenaltyMilli / 1000;
  if (params.presencePenaltyMilli !== undefined)
    fields[gemini ? 'presencePenalty' : 'presence_penalty'] = params.presencePenaltyMilli / 1000;
  if (params.topK) fields[gemini ? 'topK' : 'top_k'] = params.topK;
  if (params.responseFormat !== undefined) {
    if (gemini)
      fields.responseMimeType =
        params.responseFormat === 'json_object' ? 'application/json' : 'text/plain';
    else if (responses)
      output.text = {
        ...(body.text as Record<string, unknown> | undefined),
        format: { type: params.responseFormat }
      };
    else if (chat) output.response_format = { type: params.responseFormat };
    // Anthropic text is its native default; JSON-object mode has no equivalent.
  }
  if (gemini) output.generationConfig = fields;
  return output;
}
