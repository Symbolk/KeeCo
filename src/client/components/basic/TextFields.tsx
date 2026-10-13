import { Input, type InputProps } from 'antd';
import type { TextAreaProps } from 'antd/es/input';
import { forwardRef, type ForwardedRef } from 'react';

function assignRef<T>(ref: ForwardedRef<T>, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}
/** Standard Ant fields with DOM refs for selection, focus and native form validity. */
export const TextInput = forwardRef<HTMLInputElement, InputProps>(function TextInput(props, ref) {
  return <Input {...props} ref={(value) => assignRef(ref, value?.input ?? null)} />;
});
export const MultilineInput = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  function MultilineInput(props, ref) {
    return (
      <Input.TextArea
        {...props}
        ref={(value) => assignRef(ref, value?.resizableTextArea?.textArea ?? null)}
      />
    );
  }
);
