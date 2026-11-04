// Lightweight primitive entry for composed controls and non-application hosts.
// eslint-disable-next-line no-restricted-imports -- This foundation barrel overrides AntD's QRCode with the shared control below.
export * from 'antd';
export { QRCode, type QRCodeProps } from './QRCode';
export { ComponentsProvider } from './ComponentsProvider';
export {
  Button,
  CopyButton,
  IconButton,
  OutlineButton,
  SaveButton,
  SearchInput,
  TextArea
} from './Controls';
export type { CopyButtonProps, IconButtonProps, SaveButtonProps } from './Controls';
export { createComponentThemeStyle, type ComponentThemeStyle } from './themeStyle';

export {
  App,
  Drawer,
  Modal,
  type DrawerProps,
  type ModalProps,
  type ModalFuncProps,
  type OverlaySize
} from './Overlays';

export { Popconfirm } from './Popconfirm';

export { Form } from './Form';

export { Disclosure } from './Disclosure';
