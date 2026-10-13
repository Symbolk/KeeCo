import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { EditorActionGroup } from '@keeco/components/advanced';
import './FileTabActions.css';

/** Render file actions into the content overlay without adding a toolbar row or menu. */
export function FileTabActions({
  container,
  children,
  more
}: {
  container: HTMLElement | null;
  children?: ReactNode;
  more?: ReactNode;
}) {
  if (!container) return null;
  return createPortal(
    <>
      {children ? <EditorActionGroup>{children}</EditorActionGroup> : null}
      {more ? <EditorActionGroup priority="secondary">{more}</EditorActionGroup> : null}
    </>,
    container
  );
}
