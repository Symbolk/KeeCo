import { dialNodeSpeechSocket } from '@keeco/asr';
import {
  dialSpeechRelay as dialSharedSpeechRelay,
  type AsrStreamClient
} from '@keeco/asr/portable';
/** Device credentials stay inside the trusted transport and never follow redirects. */
export function dialSpeechRelay(url: URL, deviceKey: string): Promise<AsrStreamClient> {
  return dialSharedSpeechRelay(dialNodeSpeechSocket, url, deviceKey);
}
