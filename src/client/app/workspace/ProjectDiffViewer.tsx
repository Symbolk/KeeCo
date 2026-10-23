import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Component, lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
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
        <p role="alert">{interfaceCopy('差异视图加载失败，原始内容仍可查看。')}</p>
        <pre>{this.props.patch}</pre>
      </div>
    ) : (
      this.props.children
    );
  }
}

export function ProjectDiffViewer({
  patch,
  truncated = false
}: {
  patch: string;
  truncated?: boolean;
}) {
  useInterfaceLanguage();
  const files = useMemo(() => parseProjectDiff(patch), [patch]);
  const [split, setSplit] = useState(false);
  const [wrap, setWrap] = useState(false);
  return (
    <section
      className="project-diff"
      aria-label={interfaceCopy('Git 差异')}
      data-layout={split ? 'split' : 'unified'}
    >
      <div className="project-diff-toolbar">
        <span>
          {files.length} {interfaceCopy(' 个文件')}
        </span>
        <span className="project-diff-added">+{files.reduce((n, file) => n + file.added, 0)}</span>
        <span className="project-diff-removed">
          −{files.reduce((n, file) => n + file.removed, 0)}
        </span>
        <div className="project-diff-actions">
          <Button htmlType="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
            {interfaceCopy('自动换行')}
          </Button>
          <Button htmlType="button" aria-pressed={split} onClick={() => setSplit(!split)}>
            {split ? interfaceCopy('切换内联') : interfaceCopy('并排查看')}
          </Button>
        </div>
      </div>
      {truncated && (
        <p role="status" className="project-diff-notice">
          {interfaceCopy('当前内容不完整，请在来源中核对完整变更。')}
        </p>
      )}
      <DiffFailureBoundary patch={patch}>
        <Suspense fallback={<p role="status">{interfaceCopy('加载差异视图…')}</p>}>
          <DiffRuntime patch={patch} split={split} wrap={wrap} />
        </Suspense>
      </DiffFailureBoundary>
    </section>
  );
}
