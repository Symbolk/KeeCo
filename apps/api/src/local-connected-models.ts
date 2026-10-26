import { LocalConnectedSpeechModels, isConnectedModel } from '@keeco/execution-plane/portable';
import { dialSpeechRelay } from './speech-relay-client.js';
export { isConnectedModel };
/** The desktop injects Node transport into the same trusted speech owner used by mobile. */
export class LocalConnectedModels extends LocalConnectedSpeechModels {
  constructor(
    deps: Omit<ConstructorParameters<typeof LocalConnectedSpeechModels>[0], 'dialSpeech'>
  ) {
    super({ ...deps, dialSpeech: dialSpeechRelay });
  }
}
