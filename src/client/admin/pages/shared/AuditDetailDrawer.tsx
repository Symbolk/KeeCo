import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { Button, Drawer } from '@keeco/components/basic';
import { copyTextToClipboard } from '@keeco/components/basic/copyText';
import type { AuditEntry } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { auditRecordTitle } from './auditDisplay';

export function AuditDetailDrawer({
  entry,
  missing,
  timezone,
  onClose,
  onAction,
  onObject
}: {
  entry?: AuditEntry;
  missing: boolean;
  timezone: string;
  onClose: () => void;
  onAction: (action: string) => void;
  onObject: (type: string, id: string) => void;
}) {
  const [copyNotice, setCopyNotice] = useState('');
  const title = entry ? auditRecordTitle(entry.action) : '记录不存在或不可见';
  const copy = async (label: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    setCopyNotice(ok ? `${label}已复制` : '复制失败，请选择文本复制');
  };
  return (
    <Drawer
      open={Boolean(entry) || missing}
      onClose={onClose}
      title={title}
      overlaySize="standard"
      closable={false}
      destroyOnHidden
      extra={
        <Button type="link" onClick={onClose}>
          关闭
        </Button>
      }
      footer={
        entry ? (
          <div className="identity-audit-detail-footer">
            <Button variant="outlined" onClick={() => onAction(entry.action)}>
              筛选此动作
            </Button>
            <Button
              variant="outlined"
              disabled={!entry.resourceId || !entry.resourceType}
              onClick={() => {
                if (entry.resourceType && entry.resourceId)
                  onObject(entry.resourceType, entry.resourceId);
              }}
            >
              按此对象筛选
            </Button>
          </div>
        ) : undefined
      }
    >
      {entry ? (
        <div className="identity-audit-detail">
          {title !== entry.action && <p className="identity-audit-detail-code">{entry.action}</p>}
          <p>
            {formatFullDateTime(entry.createdAt)} · {timezone}
          </p>
          <dl>
            {(
              [
                ['记录 ID', entry.id, '未记录'],
                ['企业 ID', entry.tenantId, '未关联企业'],
                ['操作主体 ID', entry.actorId, '未记录'],
                ['对象类型', entry.resourceType, '未记录'],
                ['对象 ID', entry.resourceId, '未记录']
              ] as const
            ).map(([label, value, fallback]) => {
              const exact = value?.trim();
              return (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <span>{exact || fallback}</span>
                    {exact && (
                      <Button type="link" onClick={() => void copy(label, exact)}>
                        复制
                      </Button>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
          <StatusNotice
            as="p"
            tone={
              copyNotice === '复制失败，请选择文本复制' ? 'info' : copyNotice ? 'success' : 'info'
            }
            className="identity-audit-copy-notice"
            role="status"
            aria-live="polite"
          >
            {copyNotice === '复制失败，请选择文本复制' ? copyNotice : copyNotice ? '已复制' : ''}
          </StatusNotice>
        </div>
      ) : (
        <StatusNotice as="div" tone="warning" className="identity-audit-missing" role="alert">
          <p>无法读取这条记录。</p>
          <Button variant="outlined" onClick={onClose}>
            返回列表
          </Button>
        </StatusNotice>
      )}
    </Drawer>
  );
}
