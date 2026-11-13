import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Eye, MessageCircle, MoreHorizontal, Plus, Settings, Trash2 } from 'lucide-react';
import type { AppDetail, AppInstallation } from '@keeco/contracts';
import { Alert, Dropdown, IconButton, Modal } from '@keeco/components/basic';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { applicationError } from './presentation';

export function ApplicationRowActions({
  record,
  management = false,
  installations,
  statusUnknown,
  scope,
  onDetails,
  onManage
}: {
  record: AppDetail;
  management?: boolean;
  installations: AppInstallation[];
  statusUnknown: boolean;
  scope: readonly string[];
  onDetails(): void;
  onManage(): void;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [removing, setRemoving] = useState<AppInstallation | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const running = useRef(false);
  const installation = installations.length === 1 ? installations[0] : undefined;
  const canUse =
    installation?.desiredState === 'enabled' &&
    installation.observedState === 'ready' &&
    installation.effective?.versionId === record.version.id &&
    !record.version.revokedAt &&
    record.version.definition.entrypoints.some((entry) => entry.action === 'use-in-session');
  const canRemove =
    management &&
    installation &&
    !['uninstalling', 'uninstalled'].includes(installation.desiredState);

  return (
    <>
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        menu={{
          items: installations.length
            ? [
                {
                  key: 'use',
                  label: copy('立即试用'),
                  icon: <MessageCircle size={16} />,
                  disabled: statusUnknown || !canUse
                },
                { key: 'manage', label: copy('管理'), icon: <Settings size={16} /> },
                ...(canRemove
                  ? [
                      { type: 'divider' as const },
                      {
                        key: 'uninstall',
                        label: copy('卸载'),
                        icon: <Trash2 size={16} />,
                        danger: true,
                        disabled: statusUnknown || pending
                      }
                    ]
                  : [])
              ]
            : [
                { key: 'details', label: copy('查看详情'), icon: <Eye size={16} /> },
                {
                  key: 'manage',
                  label: copy('安装'),
                  icon: <Plus size={16} />,
                  disabled: statusUnknown || Boolean(record.version.revokedAt)
                }
              ],
          onClick: ({ key }) => {
            if (key === 'details') onDetails();
            if (key === 'manage') onManage();
            if (key === 'use' && canUse)
              navigate('/agent', { state: { applicationInstallationId: installation.id } });
            if (key === 'uninstall' && canRemove && !statusUnknown) {
              setFailure(null);
              setRemoving(installation);
            }
          }
        }}
      >
        <IconButton
          label={copy('{{v0}}的更多操作', { v0: record.version.definition.meta.name })}
          icon={<MoreHorizontal size={16} />}
          size="small"
          aria-haspopup="menu"
        />
      </Dropdown>
      <Modal
        open={Boolean(removing)}
        title={copy('卸载此应用？')}
        okText={copy('卸载')}
        cancelText={copy('取消')}
        okButtonProps={{ danger: true }}
        cancelButtonProps={{ disabled: pending }}
        confirmLoading={pending}
        closable={!pending}
        keyboard={!pending}
        mask={{ closable: !pending }}
        onCancel={() => {
          if (!running.current) setRemoving(null);
        }}
        onOk={async () => {
          if (!removing || running.current) return;
          running.current = true;
          setPending(true);
          setFailure(null);
          try {
            await applicationsApi.control(removing.id, {
              action: 'uninstall',
              expectedRevision: removing.controlRevision
            });
            setRemoving(null);
            await client.invalidateQueries({ queryKey: scope });
          } catch (error) {
            setFailure(applicationError(error));
          } finally {
            running.current = false;
            setPending(false);
          }
        }}
      >
        <p>{record.version.definition.meta.name}</p>
        <p>{copy('移除此安装及其能力绑定。共享连接和原有业务内容不会在这里删除。')}</p>
        {failure && <Alert type="error" showIcon title={failure} />}
      </Modal>
    </>
  );
}
