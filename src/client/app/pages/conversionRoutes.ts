import { collaborationPurposeHomePath, collaborationPurposePath } from './collaborationPurpose';

export function conversionCreatePath(): string {
  return collaborationPurposeHomePath('conversion');
}

export function conversionSessionPath(collaborationId: string): string {
  return collaborationPurposePath('conversion', collaborationId);
}
