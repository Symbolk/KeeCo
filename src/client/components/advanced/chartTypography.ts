/** Scale renderer-owned text as CSS cannot reach canvas labels. Never mutate chart data. */
export function chartTypography<T extends Record<string, unknown>>(
  option: T,
  fontSize: number,
  fontFamily: string
): T {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)
      return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        key === 'data' || key === 'source'
          ? entry
          : (key === 'fontSize' || key === 'lineHeight') && typeof entry === 'number'
            ? (entry * fontSize) / 14
            : key === 'fontFamily'
              ? fontFamily
              : visit(entry)
      ])
    );
  };
  const scaled = visit(option) as T;
  return { ...scaled, textStyle: { fontSize, fontFamily, ...(scaled.textStyle as object) } };
}
