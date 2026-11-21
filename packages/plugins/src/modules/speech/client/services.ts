import type { SpeechServices } from '@keeco/shared/pluginUI/speech';
import { ASRStreamClient, ASR_PREFERENCE_CHANGED, fetchAsrPreference } from './api/asrStream';

export const speechServices: SpeechServices = {
  createStream: (onEvent, modelId) => new ASRStreamClient(onEvent, modelId),
  fetchPreference: fetchAsrPreference,
  subscribePreference(listener) {
    window.addEventListener(ASR_PREFERENCE_CHANGED, listener);
    return () => window.removeEventListener(ASR_PREFERENCE_CHANGED, listener);
  }
};
