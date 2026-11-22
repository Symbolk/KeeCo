import { LANGUAGE_PROTOCOLS } from '@keeco/contracts/language-protocol';
import { composerModelCapabilities } from './composerModelCapabilities';
import type { AgentInputComposerModelSource } from './pluginUI/composer';
import type { ModelProtocol } from './api/types';
import { MEDIA_INFERENCE_INTERFACES } from './domain/protocolRouteGraph';
import { interfaceCopy } from './interfaceCopy';

export function modelTypeLabel(kind: string): string {
  const labels: Record<string, string> = {
    text: '文本',
    chat: '对话',
    audio: '音频',
    image: '图像',
    video: '视频',
    embedding: '向量',
    rerank: '重排',
    asr: '语音识别'
  };
  return interfaceCopy(labels[kind] ?? kind);
}

export const catalogOperations = [
  ...MEDIA_INFERENCE_INTERFACES.map(({ protocol, label }) => ({
    protocol,
    label,
    type:
      protocol.includes('audio') || protocol.includes('asr')
        ? 'audio'
        : protocol.includes('image')
          ? 'image'
          : protocol.includes('video')
            ? 'video'
            : 'rerank'
  })),
  { protocol: 'openai.embeddings' as const, label: '向量', type: 'embedding' }
] satisfies { protocol: ModelProtocol; label: string; type: string }[];

export function canSelectForChat(model: AgentInputComposerModelSource) {
  if (!model.nativeProtocols) return true;
  return model.nativeProtocols.some(
    (protocol) =>
      protocol === 'ark.chat' || LANGUAGE_PROTOCOLS.some((language) => language === protocol)
  );
}

export function catalogCapabilityLabels(model: AgentInputComposerModelSource, includeTypes = true) {
  const types = includeTypes ? (model.modelTypes ?? []).map(modelTypeLabel) : [];
  const declared = composerModelCapabilities(model);
  const features = model.modelFeatures ?? [];
  const known = [
    ...types,
    ...features
      .filter((feature) => feature !== 'tools' && feature !== 'reasoning')
      .map((feature) =>
        feature === 'realtime-transcription' ? interfaceCopy('实时转写') : interfaceCopy(feature)
      ),
    ...catalogOperations
      .filter(({ protocol }) => model.nativeProtocols?.includes(protocol))
      .map(({ label }) => interfaceCopy(label)),
    ...declared.filter((label) => label !== interfaceCopy('能力未标注'))
  ];
  return known.length ? [...new Set(known)] : declared;
}
