import { Input, InputNumber, Space, type InputNumberProps } from '@keeco/components/basic';

export interface SandboxUnitInputNumberProps extends InputNumberProps {
  unit: string;
}

/** Ant Design 6 replacement for InputNumber addonAfter. */
export function SandboxUnitInputNumber({ unit, className, ...rest }: SandboxUnitInputNumberProps) {
  return (
    <Space.Compact className={['agent-sandbox-full-width', className].filter(Boolean).join(' ')}>
      <InputNumber className="agent-sandbox-full-width" {...rest} />
      <Input disabled value={unit} className="agent-sandbox-unit-suffix" aria-hidden />
    </Space.Compact>
  );
}
