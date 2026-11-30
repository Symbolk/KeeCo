import { AudioLines } from 'lucide-react';
import { SlotOutlet } from '@keeco/components/advanced/PluginSurface';
import { useSpeechModelPreferenceKey } from '@keeco/shared/hooks/useSpeechModelPreferenceKey';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './VoiceInputSettings.css';

/** Providers, credentials and capabilities belong to model services. This surface saves a choice. */
export function VoiceInputSettings({
  purpose = 'dictation',
  showIntro = true
}: {
  purpose?: 'dictation' | 'meeting';
  showIntro?: boolean;
}) {
  useInterfaceLanguage();
  const modelKey = useSpeechModelPreferenceKey();
  return (
    <div className="voice-settings">
      {showIntro && <h3>{interfaceCopy('语音与录制')}</h3>}
      <div className="voice-settings-intro">
        <AudioLines size={24} aria-hidden />
        <p className="voice-settings-help">
          {interfaceCopy('语音输入与会议转写共用此默认模型。模型及服务配置由模型服务统一管理。')}
          {purpose === 'meeting' && interfaceCopy('AI 整理使用会话模型。')}
        </p>
      </div>
      <SlotOutlet
        name="plugin.model"
        entryKey="speech-transcription"
        owner={{ scopeKey: modelKey ?? 'speech-default', capability: 'speech-transcription' }}
        fallback={
          <p role="status">{interfaceCopy('转写模型选择暂不可用，请启用语音与录制插件。')}</p>
        }
      />
    </div>
  );
}
