const EXISTING_PREVIEW_PATTERN = /^.{0,16}\.{3}.{0,16}$/;

export function maskSensitiveKey(value: string | null | undefined): string {
  const input = value?.trim() ?? '';
  if (!input) return '';
  if (EXISTING_PREVIEW_PATTERN.test(input)) return input;

  const defaultHeadLength = input.startsWith('sk-') ? 8 : 6;
  const defaultTailLength = input.startsWith('sk-') ? 6 : 4;

  if (input.length <= defaultHeadLength + defaultTailLength + 3) {
    const headLength = Math.max(4, Math.ceil(input.length * 0.45));
    const tailLength = Math.max(3, Math.min(5, input.length - headLength - 1));
    return `${input.slice(0, headLength)}...${input.slice(-tailLength)}`;
  }

  return `${input.slice(0, defaultHeadLength)}...${input.slice(-defaultTailLength)}`;
}
