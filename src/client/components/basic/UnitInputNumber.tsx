import { InputNumber, type InputNumberProps } from 'antd';
import type { ReactNode } from 'react';
import './UnitInputNumber.css';

export interface UnitInputNumberProps extends Omit<
  InputNumberProps,
  'addonAfter' | 'addonBefore' | 'suffix'
> {
  unit: ReactNode;
}
/** Numeric quantity with a non-interactive unit; there is only one form control. */
export function UnitInputNumber({ unit, className, ...props }: UnitInputNumberProps) {
  return (
    <InputNumber
      {...props}
      className={['keeco-unit-input', className].filter(Boolean).join(' ')}
      suffix={unit}
    />
  );
}
