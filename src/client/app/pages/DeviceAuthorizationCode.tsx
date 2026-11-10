import { TextInput } from '@keeco/components/basic/TextFields';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef } from 'react';

/** A human-entered challenge, never an entity ID or device credential. */
export function DeviceAuthorizationCode({
  value,
  onChange,
  disabled = false
}: {
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const chars = value.padEnd(16, ' ').slice(0, 16).split('');
  const write = (index: number, text: string) => {
    const clean = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) return;
    const next = [...chars];
    for (let offset = 0; offset < clean.length && index + offset < 16; offset++)
      next[index + offset] = clean[offset]!;
    onChange(next.join(''));
    inputs.current[Math.min(15, index + clean.length)]?.focus();
  };
  return (
    <div className="device-code-input" role="group" aria-label={interfaceCopy('16 位设备授权码')}>
      {[0, 1, 2, 3].map((group) => (
        <div className="device-code-group" key={group}>
          {[0, 1, 2, 3].map((offset) => {
            const index = group * 4 + offset;
            return (
              <TextInput
                key={index}
                ref={(node) => {
                  inputs.current[index] = node;
                }}
                aria-label={interfaceCopy('授权码第 {{v0}} 位', { v0: index + 1 })}
                value={chars[index]?.trim() ?? ''}
                disabled={disabled}
                type="text"
                inputMode="text"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                autoComplete={index === 0 ? 'one-time-code' : 'off'}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => {
                  if (event.target.value === '') {
                    const next = [...chars];
                    next[index] = ' ';
                    onChange(next.join(''));
                  } else write(index, event.target.value);
                }}
                onPaste={(event) => {
                  event.preventDefault();
                  const pasted = event.clipboardData.getData('text');
                  write(pasted.replace(/[^A-Za-z0-9]/g, '').length === 16 ? 0 : index, pasted);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault();
                    inputs.current[
                      Math.max(0, Math.min(15, index + (event.key === 'ArrowLeft' ? -1 : 1)))
                    ]?.focus();
                  }
                  if (event.key === 'Backspace' && !chars[index]?.trim() && index > 0) {
                    event.preventDefault();
                    const next = [...chars];
                    next[index - 1] = ' ';
                    onChange(next.join(''));
                    inputs.current[index - 1]?.focus();
                  }
                }}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
