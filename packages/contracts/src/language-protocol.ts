/** Language protocols the agent ModelClient loop can speak. */
export const LANGUAGE_PROTOCOLS = [
  'openai.chat',
  'openai.responses',
  'anthropic.messages',
  'gemini.generate_content'
] as const;

export type LanguageProtocol = (typeof LANGUAGE_PROTOCOLS)[number];

export function isSetupLanguageProtocol(value: unknown): value is LanguageProtocol {
  return LANGUAGE_PROTOCOLS.some((protocol) => protocol === value);
}

/** The native speech stream joins the catalog when a realtime model is configured on the device. */
export function isDeviceSetupProtocol(
  value: unknown
): value is LanguageProtocol | 'dashscope.asr.realtime' {
  return isSetupLanguageProtocol(value) || value === 'dashscope.asr.realtime';
}
