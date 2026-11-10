import { Button } from '@keeco/components/basic';
import { FolderLock } from 'lucide-react';

export type ExternalProjectGrant = {
  id: string;
  path: string;
  state: 'pending' | 'active' | 'revoked';
};

/** Both directory and agent consent live in ExternalAgentAccessDialog. */
export function ExternalProjectAccess({
  authorized,
  onOpen
}: {
  authorized: boolean;
  onOpen: () => void;
}) {
  return (
    <Button
      type="text"
      className="sess-project-access"
      icon={<FolderLock size={16} />}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      {authorized ? '管理授权' : '授权并继续'}
    </Button>
  );
}
