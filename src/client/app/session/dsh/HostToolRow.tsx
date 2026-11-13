import type { ReactNode } from 'react';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import { DisclosureRow } from '@keeco/components/advanced/conversation/dsh/DisclosureRow';
import { toolIcon } from '../tool-presentation/toolIcon';
import '@keeco/components/advanced/conversation/dsh/host.css';

/** The DSH disclosure owns keyboard, expansion and running presentation. */
export default function HostToolRow({
  label,
  title,
  hint,
  enterpriseProvided,
  category,
  status,
  running,
  open,
  onToggle,
  children,
  providerLink,
  fileLink
}: {
  label: string;
  title?: string;
  hint?: string;
  enterpriseProvided?: boolean;
  category: string;
  status?: string;
  running: boolean;
  open: boolean;
  onToggle(): void;
  children?: ReactNode;
  providerLink?: ReactNode;
  fileLink?: ReactNode;
}) {
  const Icon = toolIcon(category);
  return (
    <DisclosureRow
      className="sess-dsh"
      icon={<Icon aria-hidden />}
      title={title ?? label}
      ariaLabel={label}
      hint={hint}
      open={open}
      expandable
      onToggle={onToggle}
      running={running}
      expandOnRowClick
      keepContentWhenOpen
      contentLayoutClassName="sess-dsh-tool-content"
      collapsedContent={
        <>
          {children}
          {status && <span>{status}</span>}
        </>
      }
      headerAccessory={
        fileLink || providerLink || enterpriseProvided ? (
          <span className="sess-dsh-tool-accessory">
            <EnterpriseResourceMark enterprise={enterpriseProvided === true} />
            {providerLink}
            {fileLink}
          </span>
        ) : undefined
      }
    />
  );
}
