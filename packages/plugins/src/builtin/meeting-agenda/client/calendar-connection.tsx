import { apiCommand } from '@keeco/shared/api/client';
import { FeishuConnectionDialog } from '../../connections/feishu/client/dialog';
export function CalendarConnectionDialog({
  provider: _provider,
  ...props
}: Omit<Parameters<typeof FeishuConnectionDialog>[0], 'onSelectCalendar'> & {
  provider?: 'feishu';
}) {
  return (
    <FeishuConnectionDialog
      {...props}
      onSelectCalendar={async (connectionId, calendarId) => {
        props.assertActive();
        await apiCommand('/api/v1/meeting-agenda', {
          action: 'connect-feishu-calendar',
          connectionId,
          calendarId
        });
      }}
    />
  );
}
