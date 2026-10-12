import { Divider } from '@keeco/components/basic';
import type { ReactNode } from 'react';

export function ModalFormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="modal-form-section">
      <Divider titlePlacement="left" plain>
        {title}
      </Divider>
      <div className="modal-form-grid">{children}</div>
    </section>
  );
}
