import { FormSection } from '../basic/FormLayout';
import type { ReactNode } from 'react';
export function ModalFormSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <FormSection title={title} columns={1}>
      {children}
    </FormSection>
  );
}
