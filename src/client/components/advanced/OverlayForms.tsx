import {
  DrawerForm as ProDrawerForm,
  ModalForm as ProModalForm,
  type DrawerFormProps as ProDrawerFormProps,
  type ModalFormProps as ProModalFormProps
} from '@ant-design/pro-components';
import { useId } from 'react';
import {
  overlayButtonProps,
  overlayClass,
  overlayWidth,
  type OverlaySize
} from '../basic/Overlays';

export type ModalFormProps<T, U = Record<string, unknown>> = Omit<
  ProModalFormProps<T, U>,
  'width' | 'modalProps'
> & {
  overlaySize?: OverlaySize;
  modalProps?: Omit<
    NonNullable<ProModalFormProps<T, U>['modalProps']>,
    'width' | 'style' | 'styles'
  >;
};
export function ModalForm<T = Record<string, unknown>, U = Record<string, unknown>>({
  overlaySize = 'compact',
  modalProps,
  submitter,
  ...props
}: ModalFormProps<T, U>) {
  const id = useId();
  const { destroyOnClose, destroyOnHidden, ...modal } = modalProps ?? {};
  return (
    <ProModalForm<T, U>
      {...props}
      name={props.name ?? `keeco-modal-form-${id}`}
      submitter={
        submitter === false
          ? false
          : {
              ...submitter,
              submitButtonProps:
                submitter?.submitButtonProps === false
                  ? false
                  : overlayButtonProps(submitter?.submitButtonProps, true),
              resetButtonProps:
                submitter?.resetButtonProps === false
                  ? false
                  : overlayButtonProps(submitter?.resetButtonProps)
            }
      }
      width={overlayWidth(overlaySize)}
      modalProps={{
        ...modal,
        centered: true,
        destroyOnHidden: destroyOnHidden ?? destroyOnClose,
        className: overlayClass('modal', modalProps?.className)
      }}
    />
  );
}
export type DrawerFormProps<T, U = Record<string, unknown>> = Omit<
  ProDrawerFormProps<T, U>,
  'width' | 'drawerProps' | 'resize'
> & {
  overlaySize?: OverlaySize;
  drawerProps?: Omit<
    NonNullable<ProDrawerFormProps<T, U>['drawerProps']>,
    'width' | 'height' | 'size' | 'style' | 'styles'
  >;
};
export function DrawerForm<T = Record<string, unknown>, U = Record<string, unknown>>({
  overlaySize = 'standard',
  drawerProps,
  submitter,
  ...props
}: DrawerFormProps<T, U>) {
  const id = useId();
  const { destroyOnClose, destroyOnHidden, ...drawer } = drawerProps ?? {};
  return (
    <ProDrawerForm<T, U>
      {...props}
      name={props.name ?? `keeco-drawer-form-${id}`}
      submitter={
        submitter === false
          ? false
          : {
              ...submitter,
              submitButtonProps:
                submitter?.submitButtonProps === false
                  ? false
                  : overlayButtonProps(submitter?.submitButtonProps, true),
              resetButtonProps:
                submitter?.resetButtonProps === false
                  ? false
                  : overlayButtonProps(submitter?.resetButtonProps)
            }
      }
      width={overlayWidth(overlaySize, 'drawer')}
      drawerProps={{
        ...drawer,
        destroyOnHidden: destroyOnHidden ?? destroyOnClose,
        rootClassName: overlayClass('drawer', drawerProps?.rootClassName)
      }}
    />
  );
}
