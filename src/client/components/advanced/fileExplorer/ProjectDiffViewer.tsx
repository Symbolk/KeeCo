import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Component, lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Columns2, WrapText } from 'lucide-react';
import { parseProjectDiff } from '@keeco/contracts';
import { Button } from '@keeco/components/basic/Controls';
import './ProjectDiffViewer.css';

const DiffRuntime = lazy(() => import('./ProjectDiffRuntime'));

class DiffFailureBoundary extends Component<
  { patch: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: { patch: string }) {
    if (previous.patch !== this.props.patch && this.state.failed) this.setState({ failed: false });
  }
  render() {
    return this.state.failed ? (
      <div className="project-diff-raw">
        <StatusNotice as="p" tone="error" role="alert">
          {interfaceCopy('差异视图加载失败，原始内容仍可查看。')}
        </StatusNotice>
        <pre>{this.props.patch}</pre>
      </div>
    ) : (
      this.props.children
    );
  }
}

export function ProjectDiffViewer({
  patch,
  truncated = false,
  viewOptions,
  onViewOptionsChange,
  toolbarContainer
}: {
  patch: string;
  truncated?: boolean;
  viewOptions?: { split: boolean; wrap: boolean };
  onViewOptionsChange?: (options: { split: boolean; wrap: boolean }) => void;
  toolbarContainer?: HTMLElement | null;
}) {
  useInterfaceLanguage();
  const files = useMemo(() => parseProjectDiff(patch), [patch]);
  const [localOptions, setLocalOptions] = useState({ split: false, wrap: false });
  const { split, wrap } = viewOptions ?? localOptions;
  const updateOptions = (options: { split: boolean; wrap: boolean }) => {
    setLocalOptions(options);
    onViewOptionsChange?.(options);
  };
  const toolbar = (
    <div className="project-diff-toolbar">
      <span>
        {files.length} {interfaceCopy(' 个文件')}
      </span>
      <span className="project-diff-added">+{files.reduce((n, file) => n + file.added, 0)}</span>
      <span className="project-diff-removed">
        −{files.reduce((n, file) => n + file.removed, 0)}
      </span>
      <div className="project-diff-actions">
        <Button
          htmlType="button"
          aria-pressed={wrap}
          aria-label={interfaceCopy('自动换行')}
          title={interfaceCopy('自动换行')}
          onClick={() => updateOptions({ split, wrap: !wrap })}
        >
          <WrapText size={16} />
        </Button>
        <Button
          htmlType="button"
          aria-pressed={split}
          aria-label={split ? interfaceCopy('切换内联') : interfaceCopy('并排查看')}
          title={split ? interfaceCopy('切换内联') : interfaceCopy('并排查看')}
          onClick={() => updateOptions({ split: !split, wrap })}
        >
          <Columns2 size={16} />
        </Button>
      </div>
    </div>
  );
  return (
    <section
      className="project-diff"
      aria-label={interfaceCopy('Git 差异')}
      data-layout={split ? 'split' : 'unified'}
    >
      {toolbarContainer ? createPortal(toolbar, toolbarContainer) : toolbar}
      {truncated && (
        <StatusNotice as="p" tone="info" role="status" className="project-diff-notice">
          {interfaceCopy('当前内容不完整，请在来源中核对完整变更。')}
        </StatusNotice>
      )}
      <DiffFailureBoundary patch={patch}>
        <Suspense
          fallback={
            <StatusNotice as="p" tone="loading" role="status">
              {interfaceCopy('加载差异视图…')}
            </StatusNotice>
          }
        >
          <DiffRuntime patch={patch} split={split} wrap={wrap} />
        </Suspense>
      </DiffFailureBoundary>
    </section>
  );
}
