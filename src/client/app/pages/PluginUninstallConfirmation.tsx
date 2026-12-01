import {
  ConfirmActionButton,
  type ConfirmActionButtonProps
} from '@keeco/components/basic/ConfirmActionButton';
import { ChoiceInput } from '@keeco/components/basic/SpecialFields';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';

export function PluginUninstallConfirmation({
  localFilesRemovable,
  confirmContent,
  onConfirm,
  ...button
}: Omit<ConfirmActionButtonProps, 'onConfirm' | 'onOpen'> & {
  localFilesRemovable: boolean;
  onConfirm(removeLocalFiles: boolean): void | Promise<unknown>;
}) {
  const [removeLocalFiles, setRemoveLocalFiles] = useState(false);
  return (
    <ConfirmActionButton
      {...button}
      onOpen={() => setRemoveLocalFiles(false)}
      onConfirm={() => onConfirm(localFilesRemovable && removeLocalFiles)}
      confirmContent={
        <>
          {confirmContent}
          {localFilesRemovable && (
            <p>
              <ChoiceInput
                checked={removeLocalFiles}
                onChange={(event) => setRemoveLocalFiles(event.target.checked)}
              >
                {interfaceCopy('同时删除 KeeCo 中的本地安装包和缓存文件')}
              </ChoiceInput>
            </p>
          )}
        </>
      }
    />
  );
}
