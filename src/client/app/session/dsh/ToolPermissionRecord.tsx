import { IconButton, Tooltip } from '@keeco/components/basic';
import css from '@keeco/components/advanced/conversation/dsh/ToolRow.module.css';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ShieldCheck } from 'lucide-react';

export function ToolPermissionRecord({ notice }: { notice: string }) {
  return (
    <Tooltip title={notice} trigger={['hover', 'focus', 'click']}>
      <IconButton
        className={css.permissionRecord}
        size="small"
        label={interfaceCopy('权限审查记录')}
        title={undefined}
        icon={<ShieldCheck size={14} aria-hidden />}
      />
    </Tooltip>
  );
}
