import { OCI_VALUE_KEYS, placeholderFor } from './ociConfigInjection';

export interface OciDirectEditTemplate {
  id: 'env' | 'yaml' | 'k8s' | 'json';
  label: string;
  fileName: string;
  content: string;
}

const modelBaseUrl = placeholderFor(OCI_VALUE_KEYS.modelBaseUrl);
const modelApiKey = placeholderFor(OCI_VALUE_KEYS.modelApiKey);
const modelName = placeholderFor(OCI_VALUE_KEYS.modelName);

export const OCI_DIRECT_EDIT_TEMPLATES: readonly OciDirectEditTemplate[] = [
  {
    id: 'env',
    label: '.env',
    fileName: '.env',
    content: [
      `OPENAI_BASE_URL=${modelBaseUrl}`,
      `OPENAI_API_KEY=${modelApiKey}`,
      `OPENAI_MODEL=${modelName}`,
      ''
    ].join('\n')
  },
  {
    id: 'yaml',
    label: '.yaml',
    fileName: 'config.yaml',
    content: [
      'provider:',
      '  type: openai',
      `  base_url: "${modelBaseUrl}"`,
      `  api_key: "${modelApiKey}"`,
      `  model: "${modelName}"`,
      ''
    ].join('\n')
  },
  {
    id: 'k8s',
    label: 'k8s yml',
    fileName: 'model-config.yml',
    content: [
      'apiVersion: v1',
      'kind: ConfigMap',
      'metadata:',
      '  name: model-config',
      'data:',
      `  OPENAI_BASE_URL: "${modelBaseUrl}"`,
      `  OPENAI_MODEL: "${modelName}"`,
      '---',
      'apiVersion: v1',
      'kind: Secret',
      'metadata:',
      '  name: model-secret',
      'type: Opaque',
      'stringData:',
      `  OPENAI_API_KEY: "${modelApiKey}"`,
      ''
    ].join('\n')
  },
  {
    id: 'json',
    label: '.json',
    fileName: 'config.json',
    content: `${JSON.stringify(
      {
        baseUrl: modelBaseUrl,
        apiKey: modelApiKey,
        model: modelName
      },
      null,
      2
    )}\n`
  }
];

export function pathForOciDirectEditTemplate(
  currentPath: string,
  fileName: string,
  occupiedPaths: readonly string[]
): string {
  const slash = currentPath.lastIndexOf('/');
  const directory = slash >= 0 ? currentPath.slice(0, slash + 1) : '/';
  const occupied = new Set(occupiedPaths.filter((path) => path !== currentPath));
  const first = `${directory}${fileName}`;
  if (!occupied.has(first)) return first;
  const extensionIndex = fileName.lastIndexOf('.');
  const dottedName = extensionIndex === 0;
  const stem = dottedName || extensionIndex < 0 ? fileName : fileName.slice(0, extensionIndex);
  const extension = dottedName || extensionIndex < 0 ? '' : fileName.slice(extensionIndex);
  let sequence = 2;
  while (occupied.has(`${directory}${stem}-${sequence}${extension}`)) sequence += 1;
  return `${directory}${stem}-${sequence}${extension}`;
}
