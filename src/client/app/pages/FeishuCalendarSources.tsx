import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Disclosure, ContentState } from '@keeco/components/basic';
import { appStoreApi } from '@keeco/shared/api/appStore';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { AppStoreInstallActions } from './AppStoreInstallActions';
import { AppStoreInstallationSettings } from './AppStoreInstallationSettings';

/** Data-source records retain their original credentials, grants and encrypted containers. */
export function FeishuCalendarSources({ itemId }: { itemId: string }) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const queryScope = [
    'feishu-calendar-sources',
    authSubjectId(user) ?? '',
    user?.tenantId ?? '',
    itemId
  ];
  const sources = useQuery({
    queryKey: [...queryScope, 'list'],
    enabled: open,
    retry: false,
    queryFn: async ({ signal }) => {
      const [detail, rows] = await Promise.all([
        appStoreApi.detail(itemId, signal),
        appStoreApi.installations(signal)
      ]);
      const existing = rows.filter(
        (row) => row.itemId === itemId && row.realizationState !== 'uninstalled'
      );
      return {
        detail,
        records: await Promise.all(existing.map((row) => appStoreApi.installation(row.id, signal)))
      };
    }
  });
  return (
    <section>
      <Button type="text" aria-expanded={open} onClick={() => setOpen(!open)}>
        {copy('日历来源与授权')}
      </Button>
      {open &&
        (sources.isError ? (
          <ContentState
            title={copy('无法读取日历来源')}
            actions={<Button onClick={() => void sources.refetch()}>{copy('重试')}</Button>}
          />
        ) : !sources.data ? (
          <ContentState busy title={copy('正在读取日历来源')} />
        ) : (
          <>
            {sources.data.records.map((record) => (
              <Disclosure key={record.installation.id}>
                <Disclosure.Summary>
                  {copy('日历来源')} · {record.installation.id.slice(-8)}
                </Disclosure.Summary>
                <AppStoreInstallationSettings installation={record} queryScope={queryScope} />
              </Disclosure>
            ))}
            <AppStoreInstallActions
              detail={sources.data.detail}
              installations={[]}
              queryScope={queryScope}
              onInstalled={() => void sources.refetch()}
            />
          </>
        ))}
    </section>
  );
}
