import { roleAllows, type SessionMemberRole } from '@keeco/session';

const permissions = {
  read: 'session.read',
  'input.submit': 'input.submit',
  'control.stop': 'control.stop',
  'approval.respond': 'interaction.respond',
  'attachment.submit': 'input.submit'
} as const;
const operations = Object.keys(permissions) as (keyof typeof permissions)[];

export function peerSessionActions(role: SessionMemberRole, native: boolean, attachments: boolean) {
  return operations.filter((operation) => {
    if (permissions[operation] === 'input.submit' && native) return false;
    if (operation === 'attachment.submit' && !attachments) return false;
    return roleAllows(role, permissions[operation]);
  });
}
