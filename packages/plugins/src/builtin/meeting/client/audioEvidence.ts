import type { MeetingSource, SessionMeeting } from '@keeco/contracts';

/** Reception time is approximate: ASR finals can arrive after a segment closes. */
export function nearbyMeetingAudio(
  meeting: SessionMeeting,
  source: Pick<MeetingSource, 'elapsedMs' | 'captureId'>
) {
  const receivedAtMs = source.elapsedMs;
  if (!Number.isFinite(receivedAtMs) || receivedAtMs < 0) return undefined;
  const segments = meeting.audioSegments
    ?.filter(
      (segment) =>
        meeting.audioIds.includes(segment.attachmentId) &&
        (!source.captureId || source.captureId === segment.captureId) &&
        Number.isFinite(segment.startMs) &&
        Number.isFinite(segment.endMs) &&
        segment.startMs >= 0 &&
        segment.endMs >= segment.startMs &&
        segment.startMs <= receivedAtMs
    )
    .sort((a, b) => b.startMs - a.startMs);
  return segments?.find((segment) => receivedAtMs <= segment.endMs + 15_000);
}
