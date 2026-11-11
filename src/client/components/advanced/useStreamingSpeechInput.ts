import { useSpeechServices } from '@keeco/shared/pluginUI/speech';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useSpeechModelPreferenceKey } from '../../shared/hooks/useSpeechModelPreferenceKey';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StreamingSpeechCapture,
  streamingSpeechCaptureSupported,
  streamingSpeechCaptureUnsupportedMessage
} from './streamingSpeechCapture';

type SpeechInputStatus = 'unsupported' | 'idle' | 'listening' | 'transcribing' | 'error';

/** Short-form voice input backed by the same PCM WebSocket capture as meetings. */
export function useStreamingSpeechInput({
  onTranscriptChange
}: {
  onTranscriptChange: (committed: string, interim: string) => void;
}) {
  useInterfaceLanguage();
  const speech = useSpeechServices();
  const modelKey = useSpeechModelPreferenceKey();
  const supported = useMemo(streamingSpeechCaptureSupported, []);
  const [status, setStatus] = useState<SpeechInputStatus>(supported ? 'idle' : 'unsupported');
  const [error, setError] = useState<string>();
  const captureRef = useRef<StreamingSpeechCapture | null>(null);
  const committedRef = useRef('');
  const interimRef = useRef('');
  const desiredListeningRef = useRef(false);
  const onTranscriptChangeRef = useRef(onTranscriptChange);
  onTranscriptChangeRef.current = onTranscriptChange;

  const emitTranscript = useCallback(() => {
    onTranscriptChangeRef.current(committedRef.current, interimRef.current);
  }, []);

  const fail = useCallback((message: string) => {
    desiredListeningRef.current = false;
    captureRef.current = null;
    setError(message);
    setStatus('error');
  }, []);

  const stopListening = useCallback(() => {
    const wasListening = desiredListeningRef.current;
    desiredListeningRef.current = false;
    const capture = captureRef.current;
    if (capture) {
      setStatus('transcribing');
      void capture.stop().finally(() => {
        if (captureRef.current === capture) {
          captureRef.current = null;
          setStatus((current) => (current === 'transcribing' ? 'idle' : current));
        }
      });
    }
    if (wasListening) {
      interimRef.current = '';
      emitTranscript();
    }
    setStatus((current) => (current === 'listening' ? 'idle' : current));
  }, [emitTranscript]);

  const startListening = useCallback(async () => {
    if (!supported || !speech) {
      setError(streamingSpeechCaptureUnsupportedMessage());
      setStatus('error');
      return;
    }
    if (desiredListeningRef.current || captureRef.current) return;
    desiredListeningRef.current = true;
    committedRef.current = '';
    interimRef.current = '';
    setError(undefined);
    setStatus('listening');
    let asrModelId: string | undefined;
    try {
      asrModelId = (modelKey && localStorage.getItem(modelKey)) || undefined;
    } catch {
      fail(interfaceCopy('无法读取转写模型，请打开语音设置重试。'));
      return;
    }
    const capture = new StreamingSpeechCapture(
      {
        onFinal: (text) => {
          committedRef.current += text;
          interimRef.current = '';
          emitTranscript();
        },
        onPartial: (text) => {
          interimRef.current = text;
          emitTranscript();
        },
        onError: fail,
        onEnded: () => {
          interimRef.current = '';
          emitTranscript();
        }
      },
      { asrModelId, createSpeechClient: speech.createStream }
    );
    captureRef.current = capture;
    try {
      await capture.start();
      if (!desiredListeningRef.current) await capture.stop();
    } catch (cause) {
      if (captureRef.current === capture) captureRef.current = null;
      if (!desiredListeningRef.current) return;
      fail(cause instanceof Error ? cause.message : interfaceCopy('无法启动流式语音识别'));
    }
  }, [emitTranscript, fail, supported, modelKey, speech]);

  const toggleListening = useCallback(() => {
    if (desiredListeningRef.current) stopListening();
    else void startListening();
  }, [startListening, stopListening]);

  const clearError = useCallback(() => {
    setError(undefined);
    if (status === 'error') setStatus(supported ? 'idle' : 'unsupported');
  }, [status, supported]);

  useEffect(
    () => () => {
      desiredListeningRef.current = false;
      captureRef.current?.cancel();
      captureRef.current = null;
    },
    []
  );

  return {
    status,
    supported,
    error,
    startListening,
    toggleListening,
    stopListening,
    clearError
  };
}
