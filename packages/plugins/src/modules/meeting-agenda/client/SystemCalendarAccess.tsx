import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Button, Modal } from '@keeco/components/basic';
import { ApiError } from '@keeco/shared/api/errors';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { systemCalendarApi } from './systemCalendarApi';

const copy = (value: string) => interfaceCopy(value);
const statuses = {
  granted: '已允许读取系统日历',
  'not-determined': '尚未授权系统日历',
  denied: '系统日历访问已被拒绝，请在系统设置中允许后重新检查。',
  restricted: '系统限制了日历访问。',
  unavailable: '当前设备无法访问系统日历。'
};
export function SystemCalendarAccess({
  installationId,
  queryScope,
  disabled
}: {
  installationId: string;
  queryScope: string[];
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const queryKey = [...queryScope, 'system-calendar-access', installationId];
  const status = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      systemCalendarApi.systemCalendar(installationId, { action: 'status' }, signal),
    enabled: open && !disabled,
    retry: false,
    staleTime: 0
  });
  const authorize = useMutation({
    mutationFn: () => systemCalendarApi.systemCalendar(installationId, { action: 'authorize' }),
    onSuccess: () => client.invalidateQueries({ queryKey, exact: true })
  });
  const error = authorize.error ?? status.error;
  const busy = status.isFetching || authorize.isPending;
  return (
    <>
      <Button
        variant="outlined"
        disabled={disabled || authorize.isPending}
        onClick={() => {
          authorize.reset();
          setOpen(true);
        }}
      >
        {copy('系统授权')}
      </Button>
      <Modal
        title={copy('系统日历授权')}
        open={open}
        overlaySize="compact"
        footer={null}
        onCancel={() => setOpen(false)}
      >
        {status.isPending ? (
          <ContentState busy title={copy('正在读取授权状态…')} />
        ) : (
          !status.error &&
          status.data && (
            <StatusNotice as="p" tone="info" role="status">
              {copy(statuses[status.data.permission])}
            </StatusNotice>
          )
        )}
        {error && (
          <StatusNotice as="p" tone="warning" role="alert">
            {copy(
              error instanceof ApiError && error.status === 403
                ? '请先在日程的权限声明中允许读取日程。'
                : '无法读取系统授权，请重试。'
            )}
          </StatusNotice>
        )}
        {status.data?.permission === 'not-determined' && !status.error && (
          <Button
            type="primary"
            disabled={disabled || busy}
            loading={authorize.isPending}
            onClick={() => authorize.mutate()}
          >
            {copy('允许访问')}
          </Button>
        )}
        <Button
          type="text"
          disabled={disabled || authorize.isPending}
          loading={status.isFetching}
          onClick={() => {
            authorize.reset();
            void status.refetch();
          }}
        >
          {copy('重新检查')}
        </Button>
      </Modal>
    </>
  );
}

export { SystemCalendarAccess as AppStoreSystemCalendarAccess };
