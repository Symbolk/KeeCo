/** Select an encoder the current host actually provides, including iOS AAC. */
export function audioRecordingMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(
    (type) => MediaRecorder.isTypeSupported(type)
  );
}
