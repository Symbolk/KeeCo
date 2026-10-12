import {
  isRuntimeModeView,
  type ModelParameterValue,
  type RuntimeModeView
} from '@keeco/shared/api';
import {
  normalizeCollaborationDefaults,
  type CollaborationDefaults
} from './collaborationDefaults';

export interface ComposerLaunchOptions extends Omit<CollaborationDefaults, 'pluginIds'> {
  modelParameters: Record<string, ModelParameterValue>;
  runtimeMode?: RuntimeModeView;
  capabilityMode: 'auto' | 'manual';
}

export function readComposerLaunchOptions(state: unknown): ComposerLaunchOptions | undefined {
  if (!state || typeof state !== 'object' || !('composerOptions' in state)) return undefined;
  const value = state.composerOptions;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  const { permission, modelId, thinking, speed } = normalizeCollaborationDefaults(input);
  const parameters = input.modelParameters;
  return {
    permission,
    modelId,
    thinking,
    speed,
    modelParameters:
      parameters && typeof parameters === 'object' && !Array.isArray(parameters)
        ? Object.fromEntries(
            Object.entries(parameters).filter(
              ([, value]) =>
                typeof value === 'string' ||
                typeof value === 'boolean' ||
                (typeof value === 'number' && Number.isFinite(value))
            )
          )
        : {},
    ...(isRuntimeModeView(input.runtimeMode) ? { runtimeMode: input.runtimeMode } : {}),
    capabilityMode: input.capabilityMode === 'manual' ? 'manual' : 'auto'
  };
}
