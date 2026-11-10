import { dialNodeSpeechSocket } from '../socket-node.js';
import { dialOpenAICompatibleWithSocket } from './openai-portable.js';
export { parseOpenAICompatibleMessage } from './openai-protocol.js';
export const dialOpenAICompatible = (config: Readonly<Record<string, string>>) =>
  dialOpenAICompatibleWithSocket(dialNodeSpeechSocket, config);
