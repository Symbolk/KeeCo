/** Host visual primitives for the source-adapted DSH views. */
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import ReactMarkdown from 'react-markdown';
export {
  Check as IconCheckOutlineRegular,
  Copy as IconCopyOutlineRegular,
  ChevronDown as IconChevronDownOutlineRegular,
  ChevronLeft as IconChevronLeftOutlineRegular,
  ChevronRight as IconChevronRightOutlineRegular,
  ChevronUp as IconChevronUpOutlineRegular,
  X as IconCloseOutlineRegular,
  Pencil as IconEditOutlineRegular
} from 'lucide-react';
export function Button({
  variant,
  ...props
}: Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'disabled' | 'children' | 'className'
> & { variant: 'outline' | 'primary' }) {
  return (
    <ControlButton
      {...props}
      htmlType="button"
      type={variant === 'primary' ? 'primary' : 'default'}
    />
  );
}
export function Tooltip({
  children
}: {
  children: ReactNode;
  label: string;
  side?: string;
  portal?: boolean;
}) {
  return <>{children}</>;
}
export function MarkdownText({ text }: { text: string; labels?: unknown }) {
  return (
    <div className="sess-question-text">
      <ReactMarkdown
        allowedElements={['p', 'strong', 'em', 'code', 'ul', 'ol', 'li', 'br']}
        unwrapDisallowed
        skipHtml
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
