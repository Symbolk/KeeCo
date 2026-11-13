import type { AppInstallationDetail } from '@keeco/contracts';
import { Modal } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

/** Installation only offers the next step. Permission writes remain in the reviewed controls. */
export function InstalledAuthorizationPrompt({
  detail,
  onClose
}: {
  detail: AppInstallationDetail;
  onClose(authorize: boolean): void;
}) {
  const ready = detail.installation.observedState === 'ready';
  const instructionOnly = detail.version.definition.components.every(
    (component) => component.driver === 'skill'
  );
  return (
    <Modal
      open
      title={copy(ready ? '安装完成' : '完成应用设置')}
      okText={copy(instructionOnly ? '完成' : ready ? '去授权' : '去设置')}
      cancelText={copy('稍后设置')}
      onOk={() => onClose(!instructionOnly)}
      onCancel={() => onClose(false)}
    >
      <p>{detail.version.definition.meta.name}</p>
      <p>
        {copy(
          instructionOnly
            ? '技能已安装，无需单独授权。技能引用的工具仍遵守各自的访问权限。'
            : ready
              ? '是否现在设置访问权限？你可以逐项授权，也可以稍后在此页面设置。'
              : '安装已添加，还需完成连接或授权。是否现在设置？'
        )}
      </p>
    </Modal>
  );
}
