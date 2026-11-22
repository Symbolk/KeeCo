import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

/** Display only the host's transcript-bound code; never derive it in the UI. */
export function ConnectionVerification({ code }: { code?: string }) {
  return (
    <StatusNotice as="p" tone={code ? 'info' : 'warning'}>
      {code ? (
        <>
          {interfaceCopy('核对数字')}：<strong>{code}</strong>
        </>
      ) : (
        interfaceCopy('核对数字暂不可用，请更新两台设备上的 KeeCo 后重新配对。')
      )}
    </StatusNotice>
  );
}
