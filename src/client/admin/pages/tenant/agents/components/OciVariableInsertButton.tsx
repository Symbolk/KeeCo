import { displayPlaceholder } from '@keeco/shared/authoring/agentWorkflow/model/ociConfigInjection';

export function OciVariableInsertButton({
  token,
  available,
  disabled,
  onPick
}: {
  token: string;
  available?: boolean;
  disabled?: boolean;
  onPick?: (token: string) => void;
}) {
  const action = available ? `复制并插入 ${token}` : `复制 ${token}`;
  return (
    <button
      type="button"
      className={
        disabled ? 'oci-config-variable-insert' : 'oci-config-variable-insert is-actionable'
      }
      disabled={disabled}
      title={action}
      aria-label={action}
      onClick={() => onPick?.(token)}
    >
      <code>{displayPlaceholder(token)}</code>
    </button>
  );
}
