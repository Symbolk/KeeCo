import { forwardRef, useMemo } from 'react';
import {
  App as AntApp,
  type AppProps,
  type ModalFuncProps as AntModalFuncProps,
  Drawer as AntDrawer,
  Modal as AntModal,
  type DrawerProps as AntDrawerProps,
  type ButtonProps,
  type ModalProps as AntModalProps
} from 'antd';
import './Overlays.css';

/** Business callers choose a content capacity, never a viewport calculation. */
export type OverlaySize =
  'compact' | 'standard' | 'wide' | 'full' | 'navigation' | 'screen' | 'square';
const widths: Record<OverlaySize, string> = {
  square: '52rem',
  screen: '100%',
  navigation: '20rem',
  compact: '30rem',
  standard: '40rem',
  wide: '60rem',
  full: '80rem'
};
export function overlayWidth(size: OverlaySize = 'compact', kind: 'modal' | 'drawer' = 'modal') {
  if (size === 'screen') return '100%';
  if (size === 'square' && kind === 'modal')
    return 'min(52rem, calc(100dvh - 48px), calc(100% - var(--keeco-overlay-gutter, 2rem)))';
  return kind === 'drawer'
    ? `var(--keeco-drawer-width, min(${widths[size]}, 100%))`
    : `min(${widths[size]}, calc(100% - var(--keeco-overlay-gutter, 2rem)))`;
}
export function overlayClass(kind: 'modal' | 'drawer', className?: string) {
  return [`keeco-overlay-${kind}`, className].filter(Boolean).join(' ');
}
export function overlayButtonProps(props?: ButtonProps, primary = false): ButtonProps {
  return {
    ...props,
    className: ['keeco-button', props?.className].filter(Boolean).join(' '),
    autoInsertSpace: false,
    type: 'text',
    color: props?.danger ? 'danger' : (props?.color ?? (primary ? 'primary' : 'default')),
    variant: props?.variant ?? 'text'
  };
}
export interface ModalProps extends Omit<AntModalProps, 'width' | 'style' | 'styles'> {
  overlaySize?: OverlaySize;
  bodyLayout?: 'scroll' | 'canvas' | 'fixed';
  headerHidden?: boolean;
}
function ResponsiveModal({
  overlaySize = 'compact',
  bodyLayout = 'scroll',
  headerHidden = false,
  className,
  okType,
  okButtonProps,
  cancelButtonProps,
  destroyOnClose,
  destroyOnHidden,
  ...props
}: ModalProps) {
  return (
    <AntModal
      {...props}
      centered
      destroyOnHidden={destroyOnHidden ?? destroyOnClose}
      width={overlayWidth(overlaySize)}
      okButtonProps={overlayButtonProps(
        { ...okButtonProps, danger: okButtonProps?.danger ?? okType === 'danger' },
        true
      )}
      cancelButtonProps={overlayButtonProps(cancelButtonProps)}
      className={overlayClass(
        'modal',
        [
          className,
          overlaySize === 'screen' && 'keeco-overlay-screen',
          overlaySize === 'square' && 'keeco-overlay-square',
          bodyLayout === 'canvas' && 'keeco-overlay-canvas',
          bodyLayout === 'fixed' && 'keeco-overlay-fixed',
          headerHidden && 'keeco-overlay-header-hidden'
        ]
          .filter(Boolean)
          .join(' ')
      )}
    />
  );
}
export interface ModalFuncProps extends Omit<AntModalFuncProps, 'width' | 'style' | 'styles'> {
  overlaySize?: OverlaySize;
}
function modalOptions({
  overlaySize = 'compact',
  className,
  ...props
}: ModalFuncProps): AntModalFuncProps {
  return {
    ...props,
    centered: true,
    width: overlayWidth(overlaySize),
    className: overlayClass(
      'modal',
      [className, overlaySize === 'screen' && 'keeco-overlay-screen'].filter(Boolean).join(' ')
    ),
    okButtonProps: overlayButtonProps(
      { ...props.okButtonProps, danger: props.okButtonProps?.danger ?? props.okType === 'danger' },
      true
    ),
    cancelButtonProps: overlayButtonProps(props.cancelButtonProps)
  };
}
function modalAction<T extends (props: AntModalFuncProps) => unknown>(action: T) {
  return (props: ModalFuncProps) => action(modalOptions(props)) as ReturnType<T>;
}
function modalApi<T extends ReturnType<typeof AntModal.useModal>[0]>(api: T) {
  return {
    confirm: modalAction(api.confirm),
    info: modalAction(api.info),
    success: modalAction(api.success),
    error: modalAction(api.error),
    warning: modalAction(api.warning)
  };
}
function useModal() {
  const [api, holder] = AntModal.useModal();
  const responsiveApi = useMemo(() => modalApi(api), [api]);
  return [responsiveApi, holder] as const;
}
function useApp() {
  const app = AntApp.useApp();
  const modal = useMemo(() => modalApi(app.modal), [app.modal]);
  return { ...app, modal };
}
export const App = Object.assign(
  forwardRef<HTMLElement, AppProps>(function OverlayApp(props, ref) {
    return <AntApp {...props} ref={ref} />;
  }),
  { useApp }
);
export const Modal = Object.assign(ResponsiveModal, {
  useModal,
  confirm: modalAction(AntModal.confirm),
  info: modalAction(AntModal.info),
  success: modalAction(AntModal.success),
  error: modalAction(AntModal.error),
  warning: modalAction(AntModal.warning),
  warn: modalAction(AntModal.warn),
  destroyAll: AntModal.destroyAll,
  config: AntModal.config
});
export interface DrawerProps extends Omit<
  AntDrawerProps,
  'width' | 'height' | 'size' | 'style' | 'styles'
> {
  overlaySize?: OverlaySize;
  bodyLayout?: 'scroll' | 'canvas';
  headerHidden?: boolean;
}
export function Drawer({
  overlaySize = 'compact',
  bodyLayout = 'scroll',
  headerHidden = false,
  rootClassName,
  placement = 'right',
  destroyOnClose,
  destroyOnHidden,
  ...props
}: DrawerProps) {
  const vertical = placement === 'top' || placement === 'bottom';
  return (
    <AntDrawer
      {...props}
      destroyOnHidden={destroyOnHidden ?? destroyOnClose}
      placement={placement}
      size={vertical ? 'min(40rem, 90dvh)' : overlayWidth(overlaySize, 'drawer')}
      rootClassName={overlayClass(
        'drawer',
        [
          rootClassName,
          bodyLayout === 'canvas' && 'keeco-overlay-canvas',
          headerHidden && 'keeco-overlay-header-hidden'
        ]
          .filter(Boolean)
          .join(' ')
      )}
    />
  );
}
