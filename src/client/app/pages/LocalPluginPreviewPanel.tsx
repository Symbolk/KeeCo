import { ResourceIconImage } from '@keeco/shared/icons/ResourceIconImage';
import { useEffect, useRef, useState } from 'react';
import { Alert, Disclosure, GlobalTagList } from '@keeco/components/basic';
import { localizedAsset, localizedAssetTags } from '@keeco/contracts';
import { CapabilityRecordHeader } from '@keeco/components/advanced/market/PluginDetailLayout';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { LocalPluginPreview } from './localPluginPreview';
import { catalogTagLabels } from './pluginLibraryPresentation';
import './LocalPluginPreviewPanel.css';

function PreviewDocument({ title, markdown }: { title: string; markdown: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Disclosure onToggle={(e) => setOpen(e.currentTarget.open)}>
      <Disclosure.Summary>{title}</Disclosure.Summary>
      {open && (
        <ResourceDocument
          markdown={markdown}
          showContents={false}
          components={{ img: ({ alt }) => <span>{alt}</span> }}
        />
      )}
    </Disclosure>
  );
}

export function LocalPluginPreviewPanel({ preview }: { preview: LocalPluginPreview }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const { view, format } = preview;
  const language = useInterfaceLanguage();
  const root = localizedAsset(view, language);
  const tags = view.localizedTags
    ? catalogTagLabels(view.localizedTags, language)
    : localizedAssetTags(view, language).map((tag) => tag.label);
  const groups = view.groups.filter((group) => group.members.length);
  const formatName = {
    'agent-plugins': 'Agent Plugins 1.0.0',
    bundle: 'KeeCo Bundle',
    'keeco-manifest': 'KeeCo v1alpha1',
    skill: 'Agent Skills'
  }[format];
  return (
    <section className="local-plugin-preview" aria-label={copy('导入预览')}>
      <CapabilityRecordHeader
        compact
        headingRef={heading}
        name={root.name}
        titleTags={tags.length > 0 && <GlobalTagList labels={tags} size="small" />}
        icon={
          <ResourceIconImage src={view.icon} size={32} className="capability-mark">
            <CapabilityCatalogMark
              category={format === 'skill' || view.standaloneSkill ? 'skills' : 'plugins'}
            />
          </ResourceIconImage>
        }
        description={root.description}
        publisher={[view.publisher, view.version && copy('版本 {{v0}}', { v0: view.version })]
          .filter(Boolean)
          .join(' · ')}
      />
      <p className="local-plugin-preview-source">
        {formatName} · {copy('{{count}} 个文件', { count: preview.files.length })}
      </p>
      {groups.map((group) => (
        <section key={group.label}>
          <h3>{copy(group.label)}</h3>
          <ul>
            {group.members.map((member, index) => {
              const text = localizedAsset(member, language);
              const description = [member.transport, text.description].filter(Boolean).join(' · ');
              const labels = localizedAssetTags(member, language).map((tag) => tag.label);
              return (
                <li key={member.key ?? index}>
                  {member.icon && (
                    <ResourceIconImage
                      src={member.icon}
                      size={19}
                      className="local-plugin-member-icon"
                    />
                  )}
                  <strong>{text.name}</strong>
                  {description && <p>{description}</p>}
                  {labels.length > 0 && <GlobalTagList labels={labels} size="small" />}
                  {member.markdown && (
                    <PreviewDocument title={copy('查看技能说明')} markdown={member.markdown} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!groups.length && format !== 'keeco-manifest' && <p>{copy('未识别到可用组件。')}</p>}
      {preview.readme && (
        <PreviewDocument title={copy('插件说明（README）')} markdown={preview.readme} />
      )}
      {view.warnings.length > 0 && (
        <Alert
          type="warning"
          showIcon
          title={copy('解析提示')}
          description={
            <ul>
              {view.warnings.map((warning, index) => (
                <li key={index}>{format === 'keeco-manifest' ? copy(warning) : warning}</li>
              ))}
            </ul>
          }
        />
      )}
    </section>
  );
}
