import { useSessionApi } from './SessionAccess';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';

/** Resolve display metadata through the same ACL as the actual file. Never expose an ID as a name. */
export function SessionResourceName({
  sessionId,
  resourceId,
  versionRef
}: {
  sessionId: string;
  resourceId?: string;
  versionRef?: string;
}) {
  const { describeSessionResource } = useSessionApi();

  useInterfaceLanguage();
  const [name, setName] = useState<string>();
  useEffect(() => {
    let active = true;
    setName(undefined);
    if (sessionId && resourceId && versionRef) {
      void describeSessionResource(sessionId, resourceId, versionRef)
        .then((value) => {
          if (active) setName(value.name);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [sessionId, resourceId, versionRef]);
  return <>{name || interfaceCopy('文件')}</>;
}
