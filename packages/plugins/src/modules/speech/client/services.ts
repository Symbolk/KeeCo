import type { SpeechServices } from '@keeco/shared/pluginUI/speech';
import { ASRStreamClient } from './api/asrStream';

export const speechServices: SpeechServices = {
  createStream: (onEvent, modelId) => new ASRStreamClient(onEvent, modelId)
};
