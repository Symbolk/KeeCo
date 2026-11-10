import { Button, CopyableText, Drawer } from '@keeco/components/basic';
import type { AuditEntry } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { buildAuditActivitySummary } from './auditDisplay';

export function AuditDetailDrawer({
  entry,
  timezone,
  onClose,
  onAction,
  onObject
}: {
  entry?: AuditEntry;
  timezone: string;
  onClose: () => void;
  onAction: (action: string) => void;
  onObject: (type: string, id: string) => void;
}) {
  return (
    <Drawer
      open={Boolean(entry)}
      onClose={onClose}
      title={entry ? buildAuditActivitySummary(entry).title : '审计详情'}
      overlaySize="standard"
      destroyOnHidden
      footer={
        entry && (
          <div className="identity-audit-detail-footer">
            <Button type="link" onClick={() => onAction(entry.action)}>
              筛选此动作
            </Button>
            <Button
              disabled={!entry.resourceId || !entry.resourceType}
              onClick={() => {
                if (entry.resourceType && entry.resourceId)
                  onObject(entry.resourceType, entry.resourceId);
              }}
            >
              按此对象筛选
            </Button>
          </div>
        )
      }
    >
      {entry && (
        <div className="identity-audit-detail">
          <div className="identity-audit-detail-meta">
            <CopyableText value={entry.action} type="secondary" />
            <span>
              {formatFullDateTime(entry.createdAt)} · {timezone}
            </span>
          </div>
          <dl>
            {[
              ['记录 ID', entry.id],
              ['企业 ID', entry.tenantId],
              ['操作主体 ID', entry.actorId],
              ['对象类型', entry.resourceType],
              ['对象 ID', entry.resourceId]
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <CopyableText
                    value={value}
                    fallback={label === '企业 ID' ? '未关联企业' : '未记录'}
                  />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Drawer>
  );
}
