import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import type { MeetingPoint, MeetingSource, SessionMeeting } from '@keeco/contracts';
import { AudioLines, Play } from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { nearbyMeetingAudio } from './audioEvidence';
import { formatMeetingClock } from './transcription';

/** The quotation is the saved ASR text, never a model-generated quotation. */
export function MeetingEvidence({
  meeting,
  point,
  onLocate,
  onListen
}: {
  meeting: SessionMeeting;
  point: MeetingPoint;
  onLocate: (source: MeetingSource) => void;
  onListen: (source: MeetingSource) => void;
}) {
  const sources = [...new Set(point.sources)]
    .map((position) => meeting.sources.find((source) => source.position === position))
    .filter((source): source is MeetingSource => !!source);
  if (!sources.length)
    return (
      <StatusNotice as="small" tone="warning">
        原文引用不可用
      </StatusNotice>
    );
  return (
    <Disclosure className="sess-meeting-evidence" data-meeting-point={JSON.stringify(point)}>
      <Disclosure.Summary>
        <AudioLines size={14} aria-hidden />
        原文与录音
      </Disclosure.Summary>
      <div className="sess-meeting-evidence-list">
        {sources.map((source) => (
          <div className="sess-meeting-evidence-source" key={source.position}>
            <blockquote>{source.text}</blockquote>
            <div className="sess-meeting-evidence-tools">
              <Button
                data-meeting-reference={source.position}
                aria-label={`定位转写 ${source.position}`}
                onClick={() => onLocate(source)}
              >
                原文 {source.position}
              </Button>
              <time title="转写接收时间">{formatMeetingClock(source.elapsedMs)}</time>
              {nearbyMeetingAudio(meeting, source) ? (
                <Button
                  aria-label={`试听转写 ${source.position} 附近录音`}
                  onClick={() => onListen(source)}
                >
                  <Play size={13} aria-hidden />
                  试听附近录音
                </Button>
              ) : (
                <small>
                  {meeting.status === 'recording' ? '录音保存后可试听' : '暂无对应录音'}
                </small>
              )}
            </div>
          </div>
        ))}
      </div>
    </Disclosure>
  );
}
