import { Form as AntForm } from 'antd';
import { useId, type ComponentPropsWithRef } from 'react';

/** Table filters and overlay forms may reuse field names without sharing DOM IDs. */
function SharedForm<Values = Record<string, unknown>>(
  props: ComponentPropsWithRef<typeof AntForm<Values>>
) {
  const id = useId();
  return <AntForm<Values> {...props} name={props.name ?? `keeco-form-${id}`} />;
}

export const Form = Object.assign(SharedForm, {
  Item: AntForm.Item,
  List: AntForm.List,
  ErrorList: AntForm.ErrorList,
  Provider: AntForm.Provider,
  useForm: AntForm.useForm,
  useWatch: AntForm.useWatch,
  useFormInstance: AntForm.useFormInstance
});
