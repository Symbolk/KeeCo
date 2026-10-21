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
  return (
    <FileContentDiff
      path={path}
      original={current}
      modified={execution}
      originalLabel="项目"
      modifiedLabel="执行结果"
    />
  );
}
