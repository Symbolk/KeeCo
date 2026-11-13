import { Ajv } from 'ajv';
import { appJsonObjectSchema } from '@keeco/contracts';
import { ApplicationError } from './application-catalog.js';

/** No network loader, schema registry, coercion, defaults, or property stripping.
 * Configuration is explicit input, never executable schema content. */
export function validateApplicationConfiguration(
  schema: unknown,
  value: unknown
): Record<string, unknown> {
  try {
    const document = appJsonObjectSchema.parse(schema);
    const input = appJsonObjectSchema.parse(value);
    const validator = new Ajv({
      strict: true,
      allErrors: false,
      ownProperties: true,
      addUsedSchema: false
    });
    const validate = validator.compile(document);
    if (!validate(input)) throw new ApplicationError('app_invalid');
    return input;
  } catch {
    throw new ApplicationError('app_invalid');
  }
}
