import { Alert as AntAlert, type AlertProps } from 'antd';

/** Errors and warnings have a visual status cue across every host. */
export function Alert(props: AlertProps) {
  return <AntAlert showIcon {...props} />;
}
