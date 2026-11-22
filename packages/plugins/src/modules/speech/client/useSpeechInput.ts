import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readHostBridge } from '@keeco/shared/host/hostBridge';

type SpeechInputStatus = 'unsupported' | 'idle' | 'listening' | 'error';

interface SpeechInputEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: { isFinal: boolean; 0: { transcript: string } };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechInputEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  // Electron exposes the constructor without providing Chrome's recognition
  // service. Do not mistake API presence for a usable desktop recognizer.
  if (readHostBridge()) return undefined;
  const scope = window as typeof window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

function speechErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
      return interfaceCopy('麦克风权限被拒绝，请在浏览器设置中允许后重试');
    case 'service-not-allowed':
      return interfaceCopy('当前浏览器无法使用语音识别服务，请在语音设置中选择流式识别');
    case 'audio-capture':
      return interfaceCopy('未检测到可用的麦克风');
    case 'network':
      return interfaceCopy('无法连接语音识别服务，请检查网络后重试');
    case 'language-not-supported':
      return interfaceCopy('当前浏览器不支持中文语音识别');
    default:
      return interfaceCopy('语音识别失败：{{v0}}', { v0: code });
  }
}

/**
 * 基于浏览器 Web Speech API 的语音输入。
 * 返回当前识别状态，以及把“已确认文本 + 临时候选”实时回填输入框的能力。
 * 不支持的浏览器返回 unsupported，由调用方降级展示。
 */
export function useSpeechInput({
  lang = interfaceLocale(),
  onTranscriptChange
}: {
  lang?: string;
  onTranscriptChange: (committed: string, interim: string) => void;
}) {
  useInterfaceLanguage();
  const supported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);
  const [status, setStatus] = useState<SpeechInputStatus>(supported ? 'idle' : 'unsupported');
  const [error, setError] = useState<string>();
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTextRef = useRef('');
  const interimTextRef = useRef('');
  const desiredListeningRef = useRef(false);
  const receivedResultRef = useRef(false);
  const restartCountRef = useRef(0);
  const onTranscriptChangeRef = useRef(onTranscriptChange);
  onTranscriptChangeRef.current = onTranscriptChange;

  const emitTranscript = useCallback(() => {
    onTranscriptChangeRef.current(finalTextRef.current, interimTextRef.current);
  }, []);

  const detachRecognition = useCallback((recognition: SpeechRecognitionLike) => {
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  }, []);

  const stopListening = useCallback(() => {
    const wasListening = desiredListeningRef.current;
    desiredListeningRef.current = false;
    const recognition = recognitionRef.current;
    if (!recognition) {
      setStatus((current) => (current === 'listening' ? 'idle' : current));
      return;
    }
    if (wasListening) {
      // 把临时候选提升为已确认；stop() 触发的最终结果仍会经 onresult 追加
      finalTextRef.current = `${finalTextRef.current}${interimTextRef.current}`;
      interimTextRef.current = '';
      onTranscriptChangeRef.current(finalTextRef.current, '');
    }
    setStatus((current) => (current === 'listening' ? 'idle' : current));
    try {
      // 优雅停止：剩余音频会被识别并 flush，onend 里统一清理
      recognition.stop();
    } catch {
      detachRecognition(recognition);
      if (recognitionRef.current === recognition) recognitionRef.current = null;
    }
  }, [detachRecognition]);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setStatus('unsupported');
      return;
    }
    if (recognitionRef.current) return;
    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    finalTextRef.current = '';
    interimTextRef.current = '';
    receivedResultRef.current = false;
    restartCountRef.current = 0;
    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition) return;
      let interim = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalTextRef.current = `${finalTextRef.current}${transcript}`;
        } else {
          interim += transcript;
        }
      }
      interimTextRef.current = interim;
      if (event.results.length > 0) receivedResultRef.current = true;
      emitTranscript();
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      const code = event.error ?? 'unknown';
      // no-speech / aborted 属正常结束流程，不提示错误
      if (code === 'no-speech' || code === 'aborted') return;
      setError(speechErrorMessage(code));
      setStatus('error');
      stopListening();
    };
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      // 主动结束：flush 完成，清理并归零临时候选
      if (!desiredListeningRef.current) {
        if (recognitionRef.current === recognition) {
          detachRecognition(recognition);
          recognitionRef.current = null;
          interimTextRef.current = '';
          onTranscriptChangeRef.current(finalTextRef.current, '');
        }
        return;
      }
      // continuous 模式下部分浏览器会提前结束，按需自动重启
      if (receivedResultRef.current) {
        restartCountRef.current = 0;
      } else {
        restartCountRef.current += 1;
        if (restartCountRef.current >= 3) {
          // 会话反复立即结束且从未返回结果，大概率是识别服务不可达
          desiredListeningRef.current = false;
          detachRecognition(recognition);
          recognitionRef.current = null;
          setError(interfaceCopy('语音识别服务无响应，请检查网络后重试'));
          setStatus('error');
          return;
        }
      }
      if (recognitionRef.current === recognition) {
        try {
          recognition.start();
          return;
        } catch {
          // 立即重启失败则走重新实例化
        }
      }
      if (desiredListeningRef.current) {
        detachRecognition(recognition);
        recognitionRef.current = null;
        startListening();
      }
    };
    recognitionRef.current = recognition;
    desiredListeningRef.current = true;
    setError(undefined);
    setStatus('listening');
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      desiredListeningRef.current = false;
      setStatus('error');
      setError(interfaceCopy('无法启动语音识别'));
    }
  }, [detachRecognition, emitTranscript, lang]);

  const toggleListening = useCallback(() => {
    if (status === 'listening') {
      stopListening();
    } else {
      startListening();
    }
  }, [startListening, status, stopListening]);

  const clearError = useCallback(() => {
    setError(undefined);
    if (status === 'error') setStatus('idle');
  }, [status]);

  useEffect(() => {
    // React Activity reconnects effects when a retained tab becomes visible again.
    setStatus(supported ? 'idle' : 'unsupported');
    return () => {
      desiredListeningRef.current = false;
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (!recognition) return;
      detachRecognition(recognition);
      try {
        recognition.abort();
      } catch {
        /* The device may already be disconnected. */
      }
    };
  }, [supported, detachRecognition]);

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
