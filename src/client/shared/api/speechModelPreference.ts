/** Retain the existing per-subject storage key so saved meeting defaults also work for dictation. */
export function speechModelPreferenceKey(subjectId: string) {
  return `keeco.meeting.speech-default.${subjectId}`;
}

const SPEECH_MODEL_CHANGED = 'keeco:speech-model-changed';
export function saveSpeechModel(key: string, modelId: string) {
  localStorage.setItem(key, modelId);
  window.dispatchEvent(new CustomEvent(SPEECH_MODEL_CHANGED, { detail: key }));
}

export function subscribeSpeechModel(key: string, refresh: () => void) {
  const onSaved = (event: Event) => {
    if ((event as CustomEvent<string>).detail === key) refresh();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea === localStorage && (event.key === key || event.key === null)) refresh();
  };
  window.addEventListener(SPEECH_MODEL_CHANGED, onSaved);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SPEECH_MODEL_CHANGED, onSaved);
    window.removeEventListener('storage', onStorage);
  };
}
