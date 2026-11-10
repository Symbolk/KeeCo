import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import FileContentDiff from '@keeco/components/advanced/fileExplorer/FileContentDiff';

export default function ProjectRecoveryDiff({
  path,
  current,
  execution
}: {
  path: string;
  current: string | null;
  execution: string;
}) {
  useInterfaceLanguage();
  return (
    <FileContentDiff
      path={path}
      original={current}
      modified={execution}
      originalLabel={interfaceCopy('项目')}
      modifiedLabel={interfaceCopy('执行结果')}
    />
  );
}
