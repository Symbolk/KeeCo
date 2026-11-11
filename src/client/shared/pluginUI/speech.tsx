import { createContext, useContext } from 'react';
import type { ASRStreamEvent, AsrPreference } from '../api/types/asrStream';

/** Speech transports are supplied by the hosting application, not by reusable controls. */
export interface SpeechStream {
  open(): Promise<void>;
  sendAudio(frame: Int16Array | ArrayBuffer): void;
  stop(): void;
  close(): void;
}
export type CreateSpeechStream = (
  onEvent: (event: ASRStreamEvent) => void,
  modelId?: string
) => SpeechStream;
export interface SpeechServices {
  createStream: CreateSpeechStream;
  fetchPreference(): Promise<AsrPreference>;
  subscribePreference(listener: () => void): () => void;
}
export const SpeechServicesContext = createContext<SpeechServices | null>(null);
export const useSpeechServices = () => useContext(SpeechServicesContext);
