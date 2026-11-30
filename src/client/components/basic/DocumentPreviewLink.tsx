import { useState } from 'react';
import { Modal } from './Overlays';
import './DocumentPreviewLink.css';

export function DocumentPreviewLink({
  href,
  title,
  className
}: {
  href: string;
  title: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <a
        href={href}
        className={className}
        aria-haspopup="dialog"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        {title}
      </a>
      {open && (
        <Modal open title={title} overlaySize="wide" footer={null} onCancel={() => setOpen(false)}>
          <iframe
            className="keeco-document-preview-frame"
            title={title}
            src={href}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
          />
        </Modal>
      )}
    </>
  );
}
