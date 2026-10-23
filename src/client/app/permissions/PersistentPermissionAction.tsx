import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { Button } from '@keeco/components/basic/Controls';
import { apiGet } from '@keeco/shared/api';
import '@keeco/shared/capabilities/capabilities.css';
interface Offer {
  title: string;
  scopeLabel: string;
  canRemember: boolean;
  executorKey: string;
}
export function PersistentPermissionAction({
  runId,
  callId,
  digest,
  busy,
  onAllow
}: {
  runId: string;
  callId: string;
  digest: string;
  busy: boolean;
  onAllow: (offerDigest: string) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [offer, setOffer] = useState<Offer | null>(null);
  const [offerDigest, setOfferDigest] = useState('');
  useEffect(() => {
    let current = true;
    setOffer(null);
    void apiGet<{ offer: Offer | null; offerDigest: string }>(
      `/api/v1/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(callId)}/persistent-offer`
    )
      .then((r) => {
        if (current) {
          setOffer(r.offer);
          setOfferDigest(r.offerDigest);
        }
      })
      .catch(() => {
        if (current) setOffer(null);
      });
    return () => {
      current = false;
    };
  }, [runId, callId, digest]);
  if (!offer?.canRemember) return null;
  return (
    <div className="sess-dock-persistent cap-remember">
      <div>
        <h4>
          {interfaceCopy('记住这次授权 · ')}
          {offer.title}
        </h4>
        <p>{offer.scopeLabel}</p>
        <p>
          {offer.executorKey === 'account:agents'
            ? interfaceCopy('在上述范围内，代表你的智能体可共用此授权。')
            : interfaceCopy('仅对当前智能体生效。')}
          {interfaceCopy('之后可在“设置 → 能力与授权 → 我的授权”中撤销。')}
        </p>
      </div>
      <Button htmlType="button" disabled={busy} onClick={() => onAllow(offerDigest)}>
        {interfaceCopy('以后都允许')}
      </Button>
    </div>
  );
}
