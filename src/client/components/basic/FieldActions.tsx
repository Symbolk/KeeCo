import type { ReactNode } from 'react';
import './FieldActions.css';

/** A field and its actions share a row when space permits, then wrap as units. */
export function FieldActions({ field, actions }: { field: ReactNode; actions: ReactNode }) {
  return (
    <div className="keeco-field-actions">
      <div className="keeco-field-actions-input">{field}</div>
      <div className="keeco-field-actions-buttons">{actions}</div>
    </div>
  );
}
