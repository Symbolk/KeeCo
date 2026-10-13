import {
  ProForm as AntProForm,
  StatisticCard as AntStatisticCard,
  QueryFilter as AntQueryFilter,
  type ProFormProps,
  type QueryFilterProps
} from '@ant-design/pro-components';
import { useId, type ReactNode, type ComponentProps } from 'react';
import './ProControls.css';
import { overlayButtonProps } from '../basic/Overlays';

/** Pro-generated actions obey the same policy as explicit shared buttons. */
export function formSubmitter<T>(
  submitter: ProFormProps<T>['submitter']
): ProFormProps<T>['submitter'] {
  if (submitter === false) return false;
  return {
    ...submitter,
    submitButtonProps:
      submitter?.submitButtonProps === false
        ? false
        : overlayButtonProps(submitter?.submitButtonProps, true),
    resetButtonProps:
      submitter?.resetButtonProps === false
        ? false
        : overlayButtonProps(submitter?.resetButtonProps)
  };
}
function SharedProForm<T = Record<string, unknown>>({
  submitter,
  ...props
}: ProFormProps<T> & { children?: ReactNode }) {
  const id = useId();
  return (
    <AntProForm<T>
      {...props}
      name={props.name ?? `keeco-pro-form-${id}`}
      submitter={formSubmitter(submitter)}
    />
  );
}
export const ProForm = Object.assign(SharedProForm, {
  Group: AntProForm.Group,
  Item: AntProForm.Item,
  useForm: AntProForm.useForm,
  useWatch: AntProForm.useWatch,
  ErrorList: AntProForm.ErrorList,
  Provider: AntProForm.Provider,
  useFormInstance: AntProForm.useFormInstance,
  EditOrReadOnlyContext: AntProForm.EditOrReadOnlyContext
});
export function QueryFilter<T = Record<string, unknown>>({
  submitter,
  ...props
}: QueryFilterProps<T>) {
  const id = useId();
  return (
    <AntQueryFilter<T>
      {...props}
      name={props.name ?? `keeco-query-${id}`}
      submitter={formSubmitter(submitter)}
    />
  );
}
export {
  ProConfigProvider,
  ProCard,
  ProDescriptions,
  ProFormSelect,
  ProFormText,
  ProFormSwitch,
  ProFormTextArea,
  ProFormDependency,
  ProFormDigit,
  ProFormRadio,
  ProFormTreeSelect,
  FooterToolbar,
  CheckCard,
  ProLayout
} from '@ant-design/pro-components';
export type {
  ProCardProps,
  ProDescriptionsProps,
  ProColumns,
  ProFormInstance,
  ProLayoutProps,
  ProFormProps,
  QueryFilterProps,
  MenuDataItem
} from '@ant-design/pro-components';

function StatisticGroup({ className, ...props }: ComponentProps<typeof AntStatisticCard.Group>) {
  return (
    <AntStatisticCard.Group
      {...props}
      className={['keeco-statistic-group', className].filter(Boolean).join(' ')}
    />
  );
}
export const StatisticCard = Object.assign(
  (props: ComponentProps<typeof AntStatisticCard>) => <AntStatisticCard {...props} />,
  {
    Group: StatisticGroup,
    Divider: AntStatisticCard.Divider,
    Statistic: AntStatisticCard.Statistic
  }
);
