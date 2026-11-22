import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import type { ComposerActionsOwner } from '@keeco/client-ui';
import { Button, Popover } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { readHostBridge } from '@keeco/shared/host/hostBridge';
import { useHostFeature } from '@keeco/shared/host/useHostFeature';
import { useStreamingSpeechInput } from './useStreamingSpeechInput';
import { useMeetingCaptureActive } from '../../meeting/client/resident';
import { useMeetingUIBinding } from '../../meeting/client/runtime';
import { streamingSpeechCaptureUnsupportedMessage } from './streamingSpeechCapture';
import './SpeechComposerAction.css';

/** Direct plugin actions; default model configuration stays in the plugin. */
export function SpeechComposerAction({
  value,
  onValueChange,
  disabled,
  disabledReason: hostDisabledReason,
  actions,
  menuLabel = interfaceCopy('语音与录制'),
  onConfigure
}: ComposerActionsOwner) {
  const meetingCapturing = useMeetingCaptureActive();
  const binding = useMeetingUIBinding();
  const disabledReason = !binding
    ? interfaceCopy('语音与录制插件暂不可用')
    : meetingCapturing
      ? interfaceCopy('会议正在使用麦克风，暂停录音后可使用语音输入')
      : hostDisabledReason;
  const draft = useRef(value);
  const expectedDraft = useRef(value);
  const accepting = useRef(false);
  useLayoutEffect(() => {
    draft.current = value;
  }, [value]);
  useEffect(
    () => () => {
      accepting.current = false;
    },
    []
  );
  const voiceBaseValueRef = useRef('');
  const [voiceHelpOpen, setVoiceHelpOpen] = useState(false);
  const handleVoiceTranscript = useCallback(
    (committed: string, interim: string) => {
      if (!accepting.current || draft.current !== expectedDraft.current) return;
      const suffix = `${committed}${interim}`.trim();
      const nextValue = suffix
        ? `${voiceBaseValueRef.current}${suffix}`
        : voiceBaseValueRef.current;
      expectedDraft.current = nextValue;
      draft.current = nextValue;
      onValueChange(nextValue);
    },
    [onValueChange]
  );
  const voice = useStreamingSpeechInput({ onTranscriptChange: handleVoiceTranscript });
  const asrAvailable = useHostFeature('asr');
  const desktopHost = Boolean(readHostBridge());
  const voiceUnsupportedReason =
    desktopHost && !asrAvailable
      ? 'local'
      : !voice.supported
        ? typeof window !== 'undefined' && !window.isSecureContext
          ? 'insecure'
          : 'browser'
        : undefined;
  const capturing = voice.status === 'listening' || voice.status === 'transcribing';

  useEffect(() => {
    if (disabled || disabledReason || draft.current !== expectedDraft.current) {
      accepting.current = false;
      if (capturing) voice.stopListening();
    }
  }, [disabled, disabledReason, value, capturing, voice.stopListening]);

  const toggleVoiceInput = useCallback(() => {
    if (voiceUnsupportedReason) {
      setVoiceHelpOpen(true);
      return;
    }
    if (voice.status === 'listening') {
      voice.stopListening();
      return;
    }
    accepting.current = true;
    expectedDraft.current = value;
    const base = value.trimEnd();
    voiceBaseValueRef.current = base ? `${base} ` : '';
    voice.clearError();
    voice.toggleListening();
  }, [
    voiceUnsupportedReason,
    value,
    voice.clearError,
    voice.status,
    voice.stopListening,
    voice.toggleListening
  ]);

  return (
    <>
      <div className="speech-composer-actions" role="group" aria-label={menuLabel}>
        <Button
          className="speech-composer-action"
          htmlType="button"
          size="small"
          aria-label={
            voice.status === 'listening'
              ? interfaceCopy('停止语音输入')
              : voice.status === 'transcribing'
                ? interfaceCopy('正在完成语音转写')
                : interfaceCopy('语音输入')
          }
          danger={voice.status === 'listening'}
          aria-pressed={voice.status === 'listening'}
          title={
            disabledReason ||
            (voice.status === 'listening'
              ? interfaceCopy('停止语音输入')
              : voice.status === 'transcribing'
                ? interfaceCopy('正在完成语音转写')
                : interfaceCopy('语音输入，将转写添加到草稿'))
          }
          disabled={disabled || Boolean(disabledReason) || voice.status === 'transcribing'}
          onClick={toggleVoiceInput}
        >
          {voice.status === 'listening' ? (
            <Square size={16} aria-hidden />
          ) : (
            <Mic size={18} aria-hidden />
          )}
          <span className="speech-composer-action-label">
            {voice.status === 'listening'
              ? interfaceCopy('停止')
              : voice.status === 'transcribing'
                ? interfaceCopy('转写中…')
                : interfaceCopy('语音输入')}
          </span>
        </Button>
        {actions.map((action) => (
          <Button
            key={action.id}
            className="speech-composer-action"
            htmlType="button"
            size="small"
            aria-label={action.label}
            disabled={!binding || disabled || capturing || Boolean(action.disabledReason)}
            title={
              capturing ? interfaceCopy('请先停止语音输入') : action.disabledReason || action.label
            }
            onClick={action.onExecute}
          >
            {action.icon ? <action.icon size={18} aria-hidden /> : null}
            <span className="speech-composer-action-label">{action.label}</span>
          </Button>
        ))}
      </div>

      <Popover
        open={voiceHelpOpen || Boolean(voice.error)}
        placement="topRight"
        arrow={false}
        content={
          <StatusNotice as="div" tone="error" className="speech-input-notice" role="alert">
            <p>
              {voice.error ||
                (voiceUnsupportedReason === 'local'
                  ? interfaceCopy('当前设备的语音服务不可用，请检查设备连接。')
                  : streamingSpeechCaptureUnsupportedMessage())}
            </p>
            <div>
              <Button
                onClick={() => {
                  setVoiceHelpOpen(false);
                  voice.clearError();
                }}
              >
                {interfaceCopy('关闭')}
              </Button>
              {onConfigure ? (
                <Button onClick={onConfigure}>{interfaceCopy('打开语音插件')}</Button>
              ) : (
                <a href="/market/plugins?plugin=%40keeco%2Fplugins%2Fmeeting">
                  {interfaceCopy('打开语音插件')}
                </a>
              )}
            </div>
          </StatusNotice>
        }
      >
        <span className="speech-input-notice-anchor" />
      </Popover>
    </>
  );
}
