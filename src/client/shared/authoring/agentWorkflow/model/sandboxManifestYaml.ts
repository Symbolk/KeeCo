/**
 * Display-only YAML serializer for sandbox package manifests.
 * Supports objects, arrays, strings, numbers, and booleans only.
 */

export type YamlPrimitive = string | number | boolean | null | undefined;
export type YamlValue = YamlPrimitive | YamlValue[] | { [key: string]: YamlValue };

function isPlainObject(value: unknown): value is Record<string, YamlValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function needsQuotes(value: string): boolean {
  if (value === '') return true;
  if (/^[\s-]/.test(value) || /[\n:#{}[\],&*!|>'"%@`]/.test(value)) return true;
  if (/^(true|false|null|~)$/i.test(value)) return true;
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(value)) return true;
  return false;
}

function escapeString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
}

function renderScalar(value: YamlPrimitive): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return String(value);
  }
  return needsQuotes(value) ? escapeString(value) : value;
}

function indent(level: number): string {
  return '  '.repeat(level);
}

function renderObjectLines(value: Record<string, YamlValue>, level: number): string[] {
  const keys = Object.keys(value);
  if (keys.length === 0) return [`${indent(level)}{}`];
  const lines: string[] = [];
  for (const key of keys) {
    const child = value[key];
    if (Array.isArray(child)) {
      if (child.length === 0) {
        lines.push(`${indent(level)}${key}: []`);
      } else {
        lines.push(`${indent(level)}${key}:`);
        lines.push(...renderLines(child, level + 1));
      }
    } else if (isPlainObject(child)) {
      const childKeys = Object.keys(child);
      if (childKeys.length === 0) {
        lines.push(`${indent(level)}${key}: {}`);
      } else {
        lines.push(`${indent(level)}${key}:`);
        lines.push(...renderObjectLines(child, level + 1));
      }
    } else {
      lines.push(`${indent(level)}${key}: ${renderScalar(child)}`);
    }
  }
  return lines;
}

function renderLines(value: YamlValue, level: number): string[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${indent(level)}[]`];
    const lines: string[] = [];
    for (const item of value) {
      if (isPlainObject(item)) {
        const keys = Object.keys(item);
        if (keys.length === 0) {
          lines.push(`${indent(level)}- {}`);
          continue;
        }
        const [firstKey, ...restKeys] = keys;
        const firstValue = item[firstKey!];
        if (!isPlainObject(firstValue) && !Array.isArray(firstValue)) {
          lines.push(`${indent(level)}- ${firstKey}: ${renderScalar(firstValue)}`);
          for (const key of restKeys) {
            const child = item[key];
            if (Array.isArray(child)) {
              if (child.length === 0) {
                lines.push(`${indent(level + 1)}${key}: []`);
              } else {
                lines.push(`${indent(level + 1)}${key}:`);
                lines.push(...renderLines(child, level + 2));
              }
            } else if (isPlainObject(child)) {
              const childKeys = Object.keys(child);
              if (childKeys.length === 0) {
                lines.push(`${indent(level + 1)}${key}: {}`);
              } else {
                lines.push(`${indent(level + 1)}${key}:`);
                lines.push(...renderObjectLines(child, level + 2));
              }
            } else {
              lines.push(`${indent(level + 1)}${key}: ${renderScalar(child)}`);
            }
          }
        } else {
          lines.push(`${indent(level)}-`);
          lines.push(...renderObjectLines(item, level + 1));
        }
      } else if (Array.isArray(item)) {
        lines.push(`${indent(level)}-`);
        lines.push(...renderLines(item, level + 1));
      } else {
        lines.push(`${indent(level)}- ${renderScalar(item)}`);
      }
    }
    return lines;
  }

  if (isPlainObject(value)) {
    return renderObjectLines(value, level);
  }

  return [`${indent(level)}${renderScalar(value)}`];
}

/** Serialize a JSON-like value to indented YAML text (display only). */
export function serializeManifestYaml(value: YamlValue): string {
  return `${renderLines(value, 0).join('\n')}\n`;
}
