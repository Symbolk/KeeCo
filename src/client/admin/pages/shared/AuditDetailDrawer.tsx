import { Descriptions, Drawer } from '@keeco/components/basic';
import { type AuditEntry } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { CopyableText, useResponsiveDrawerWidth } from '@keeco/components/basic';
import { auditDetailText } from './auditDisplay';

/** Detail drawer shared by the center and tenant audit pages. */
export function AuditDetailDrawer({
  entry,
  onClose
}: {
  entry: AuditEntry | undefined;
  onClose: () => void;
}) {
  const drawerWidth = useResponsiveDrawerWidth('42vw');
  return (
    <Drawer
      open={Boolean(entry)}
      onClose={onClose}
      title="审计详情"
      size={drawerWidth}
      destroyOnHidden
    >
      {entry && (
        <Descriptions column={1} bordered size="small">
          <Descriptions.Item label="ID">
            <CopyableText value={entry.id} />
          </Descriptions.Item>
          <Descriptions.Item label="时间">{formatFullDateTime(entry.createdAt)}</Descriptions.Item>
          <Descriptions.Item label="动作">{entry.action}</Descriptions.Item>
          <Descriptions.Item label="操作人">
            <CopyableText value={entry.actorEmail ?? entry.actorId} fallback="—" />
          </Descriptions.Item>
          <Descriptions.Item label="租户">
            <CopyableText value={entry.tenantId} fallback="—" />
          </Descriptions.Item>
          <Descriptions.Item label="对象类型">{entry.resourceType ?? '—'}</Descriptions.Item>
          <Descriptions.Item label="对象 ID">
            <CopyableText value={entry.resourceId} fallback="—" />
          </Descriptions.Item>
          <Descriptions.Item label="详情">
            <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{auditDetailText(entry)}</pre>
          </Descriptions.Item>
        </Descriptions>
      )}
    </Drawer>
  );
}
