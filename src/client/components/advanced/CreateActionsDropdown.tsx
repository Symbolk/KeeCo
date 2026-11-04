import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, Dropdown, type MenuProps } from '@keeco/components/basic';
import { Plus } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { hasPermission, useCurrentUser, type Permission } from '../../shared/auth';
import type { RoleCode } from '../../shared/domain';

/** One create action in the unified create dropdown. */
export interface CreateAction {
  key: string;
  label: string;
  icon?: ReactNode;
  /**
   * Permission gate; the item renders when the user holds ANY of them.
   * Omit for actions available to every signed-in user.
   */
  permissions?: Permission | Permission[];
  /** Extra runtime gate (e.g. a capability must be provisioned); default true. */
  visible?: boolean;
  /**
   * Full-page navigation target, e.g. crossing into another surface such as
   * the tenant console. Rendered as a plain anchor so the destination mounts
   * with its own layout and login context — never SPA-navigate across
   * surfaces. Mutually exclusive with onClick.
   */
  href?: string;
  onClick?: () => void;
}

function actionAllowed(action: CreateAction, roles: RoleCode[] | undefined): boolean {
  if (action.visible === false) return false;
  if (!action.permissions) return true;
  const required = Array.isArray(action.permissions) ? action.permissions : [action.permissions];
  return required.some((perm) => hasPermission(roles ?? [], perm));
}

/**
 * Shared "+ 创建" dropdown: renders a primary button whose menu lists the
 * given create actions, filtered by sign-in state and permissions. Renders
 * nothing while unauthenticated or when no action remains visible, so pages
 * can hand their full action list in declaratively.
 */
export function CreateActionsDropdown({
  actions,
  label = interfaceCopy('创建'),
  buttonClassName,
  placement = 'bottomRight'
}: {
  actions: CreateAction[];
  label?: string;
  buttonClassName?: string;
  placement?: 'bottomLeft' | 'bottomRight';
}) {
  useInterfaceLanguage();
  const user = useCurrentUser();
  const allowed = useMemo(
    () => actions.filter((action) => actionAllowed(action, user?.roles)),
    [actions, user?.roles]
  );

  if (!user || allowed.length === 0) return null;

  const items: MenuProps['items'] = allowed.map(({ key, label: itemLabel, icon, href }) => ({
    key,
    icon,
    label: href ? <a href={href}>{itemLabel}</a> : itemLabel
  }));

  return (
    <Dropdown
      trigger={['click']}
      placement={placement}
      menu={{
        items,
        onClick: ({ key }) => {
          allowed.find((action) => action.key === key)?.onClick?.();
        }
      }}
    >
      <Button className={buttonClassName} color="primary" icon={<Plus size={14} />}>
        {label}
      </Button>
    </Dropdown>
  );
}
