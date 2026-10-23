import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button } from '../../basic';
import { useMemo, useState } from 'react';
import { ChevronDown, Code2 } from 'lucide-react';
import { parseDocument } from 'yaml';
import { ResourceCodeBlock } from './ResourceCodeBlock';
import './ResourceFrontmatter.css';

function readSummary(source: string) {
  // Metadata is untrusted data. Limit parsing work and never expand aliases.
  if (source.length > 20_000) return null;
  try {
    const document = parseDocument(source, { schema: 'failsafe', uniqueKeys: true });
    if (document.errors.length) return null;
    const value: unknown = document.toJS({ maxAliasCount: 0 });
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    const metadata = record.metadata;
    const version =
      record.version ??
      (metadata && typeof metadata === 'object' && !Array.isArray(metadata)
        ? (metadata as Record<string, unknown>).version
        : undefined);
    const text = (item: unknown) => (typeof item === 'string' ? item.trim() : '');
    return {
      name: text(record.name),
      description: text(record.description),
      compatibility: text(record.compatibility),
      version: text(version)
    };
  } catch {
    return null;
  }
}

export default function ResourceFrontmatter({ source }: { source: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const summary = useMemo(() => readSummary(source), [source]);
  const [showSource, setShowSource] = useState(false);
  return (
    <section className="resource-frontmatter" aria-label={interfaceCopy('技能信息')}>
      <header className="resource-frontmatter-header">
        <span>{interfaceCopy('技能信息')}</span>
        <Button
          htmlType="button"
          aria-expanded={showSource}
          onClick={() => setShowSource(!showSource)}
        >
          <Code2 size={14} aria-hidden />
          {showSource ? interfaceCopy('收起 YAML') : interfaceCopy('查看 YAML')}
          <ChevronDown size={12} aria-hidden className={showSource ? 'is-expanded' : undefined} />
        </Button>
      </header>
      {(summary?.name || summary?.version) && (
        <div className="resource-frontmatter-identity">
          {summary.name && <strong>{summary.name}</strong>}
          {summary.version && (
            <span className="resource-frontmatter-version">
              v{summary.version.replace(/^v/, '')}
            </span>
          )}
        </div>
      )}
      {summary?.description && (
        <p className="resource-frontmatter-description">{summary.description}</p>
      )}
      {summary?.compatibility && (
        <dl className="resource-frontmatter-facts">
          <div>
            <dt>{interfaceCopy('兼容要求')}</dt>
            <dd>{summary.compatibility}</dd>
          </div>
        </dl>
      )}
      {showSource && (
        <div className="resource-document resource-frontmatter-source">
          <ResourceCodeBlock code={source} language="yaml" />
        </div>
      )}
    </section>
  );
}
