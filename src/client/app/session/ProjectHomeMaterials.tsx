import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import type { ProjectMaterialView } from '@keeco/contracts';
import { listProjectMaterials } from '@keeco/plugins/projects/client/projectApi';
import { projectMessage } from './ProjectControls';

/** The home previews explicitly added references; it does not label them as generated outcomes. */
export function ProjectHomeMaterials({
  projectId,
  reload,
  onBrowse
}: {
  projectId: string;
  reload: number;
  onBrowse: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [materials, setMaterials] = useState<ProjectMaterialView[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void listProjectMaterials(projectId)
      .then((result) => {
        if (active)
          setMaterials(
            result.materials
              .filter((item) => item.lifecycle === 'active')
              .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
              .slice(0, 3)
          );
      })
      .catch((cause) => {
        if (active) setError(projectMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [projectId, reload, retry]);
  return (
    <section className="sess-project-home-section" aria-label={interfaceCopy('最近项目参考')}>
      <div className="sess-project-section-heading">
        <h3>{interfaceCopy('最近项目参考')}</h3>
        <ControlButton htmlType="button" className="sess-text-button" onClick={onBrowse}>
          {interfaceCopy('浏览文件')}
        </ControlButton>
      </div>
      {error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
          <ControlButton
            htmlType="button"
            className="sess-text-button"
            onClick={() => setRetry((value) => value + 1)}
          >
            {interfaceCopy('重试')}
          </ControlButton>
        </StatusNotice>
      ) : !materials ? (
        <StatusNotice as="p" tone="info" role="status" className="sess-muted">
          {interfaceCopy('读取项目参考…')}
        </StatusNotice>
      ) : materials.length ? (
        materials.map((item) => (
          <ControlButton
            htmlType="button"
            key={item.id}
            className="sess-project-home-material"
            onClick={onBrowse}
          >
            <FileTypeIcon name={item.title} extension={item.format} />
            <span className="sess-project-home-material-title">{item.title}</span>
            <small>
              {item.source === 'missing'
                ? interfaceCopy('来源已不可用')
                : item.source === 'revised'
                  ? interfaceCopy('来源有更新')
                  : `v${item.pinnedVersion}`}
            </small>
          </ControlButton>
        ))
      ) : (
        <StatusNotice as="p" tone="neutral" className="sess-muted">
          {interfaceCopy('暂无项目参考')}
        </StatusNotice>
      )}
    </section>
  );
}
