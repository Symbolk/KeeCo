import { interfaceLocale } from '@keeco/shared/interfaceLocale';
/** A recorded message clock, never the age or duration of its parent run. */
export function CollaborationMessageTime({ value }: { value?: string }) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return (
    <time
      dateTime={value}
      title={date.toLocaleString(interfaceLocale(), { hour12: false })}
      className="collaboration-message-time"
    >
      {date.toLocaleTimeString(interfaceLocale(), {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      })}
    </time>
  );
}
