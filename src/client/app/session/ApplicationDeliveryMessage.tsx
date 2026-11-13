import { useState } from 'react';
import { FileMediaPreview } from '@keeco/components/advanced/resourceDocument/FileVisualPreview';
import SessionMessageText from './SessionMessageText';

/** Typed host event only; arbitrary Markdown cannot create a video player. */
export function ApplicationDeliveryMessage({
  title,
  text,
  media
}: {
  title: string;
  text: string;
  media?: { artifactId: string; mediaType?: string };
}) {
  const [failure, setFailure] = useState('');
  return (
    <section className="sess-message-bubble" aria-label={title}>
      <h3>{title}</h3>
      {media?.mediaType === 'video/mp4' && (
        <FileMediaPreview
          name={title}
          kind="video"
          url={`/api/v1/agent-attachments/download?attachmentId=${encodeURIComponent(media.artifactId)}`}
          onFailure={setFailure}
        />
      )}
      {failure && <p role="alert">{failure} 请使用下方下载链接保存后播放。</p>}
      <SessionMessageText text={text} />
    </section>
  );
}
