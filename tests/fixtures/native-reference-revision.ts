import { createReferenceAssembly, projectReferenceAssembly } from '@keeco/agent-runtime';
import { joinContextSections } from '@keeco/harness/runtime/context';

export function withNativeReferences(
  request: Record<string, unknown>,
  content: string
): Record<string, unknown> {
  const references = createReferenceAssembly({ runId: 'reference-run' }, [
    { id: 'memory', version: 'v1', content }
  ]);
  const text = projectReferenceAssembly(references.request, references)
    .transcript.map((entry) => entry.content)
    .join('\n\n');
  const sections = text ? [{ name: 'keeco-context:references', text }] : [];
  const messages = request.messages as unknown[];
  return {
    ...request,
    contextEvidence: [{ kind: 'keeco.references', value: references }],
    messages: [
      ...messages,
      {
        id: `context-${messages.length}`,
        role: 'user',
        source: sections.length
          ? { kind: 'runtime-context', form: 'snapshot', sections }
          : { kind: 'runtime-context' },
        content: [
          {
            type: 'text',
            text:
              joinContextSections(sections) ||
              'Current runtime context: none. Earlier runtime-context snapshots no longer apply.'
          }
        ]
      }
    ]
  };
}
