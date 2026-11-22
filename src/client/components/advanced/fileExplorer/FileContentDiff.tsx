import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Component, useMemo, useState, type ReactNode } from 'react';
import { parseDiffFromFile } from '@pierre/diffs';
import { FileDiff } from '@pierre/diffs/react';
import { Button } from '@keeco/components/basic/Controls';
import { useThemeRevision } from '@keeco/components/basic/useThemeRevision';
import './FileContentDiff.css';

interface Props {
  path: string;
  original: string | null;
  modified: string;
  originalLabel: string;
  modifiedLabel: string;
}

class DiffBoundary extends Component<Props & { children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: Props) {
    if (
      this.state.failed &&
      (previous.path !== this.props.path ||
        previous.original !== this.props.original ||
        previous.modified !== this.props.modified)
    )
      this.setState({ failed: false });
  }
  render() {
    return this.state.failed ? (
      <div className="file-content-diff-fallback">
        <StatusNotice as="p" tone="warning" role="alert">
          {interfaceCopy('差异视图暂不可用，两份原文仍保留。')}
        </StatusNotice>
        <strong>{this.props.originalLabel}</strong>
        <pre>{this.props.original ?? interfaceCopy('此版本没有该文件')}</pre>
        <strong>{this.props.modifiedLabel}</strong>
        <pre>{this.props.modified}</pre>
      </div>
    ) : (
      this.props.children
    );
  }
}

function Content({ split, wrap, ...props }: Props & { split: boolean; wrap: boolean }) {
  useInterfaceLanguage();
  useThemeRevision();
  const diff = useMemo(
    () =>
      parseDiffFromFile(
        props.original === null
          ? null
          : { name: `${props.originalLabel}/${props.path}`, contents: props.original },
        { name: `${props.modifiedLabel}/${props.path}`, contents: props.modified }
      ),
    [props.path, props.original, props.modified, props.originalLabel, props.modifiedLabel]
  );
  return (
    <FileDiff
      fileDiff={diff}
      disableWorkerPool
      options={{
        diffStyle: split ? 'split' : 'unified',
        overflow: wrap ? 'wrap' : 'scroll',
        themeType: document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light',
        preferredHighlighter: 'shiki-wasm',
        hunkSeparators: 'simple'
      }}
    />
  );
}

/** Shared read-only comparison; the file owner retains save and version authority. */
export default function FileContentDiff({
  allowSplit = true,
  ...props
}: Props & { allowSplit?: boolean }) {
  useInterfaceLanguage();
  const [split, setSplit] = useState(false);
  const [wrap, setWrap] = useState(true);
  return (
    <section
      className="file-content-diff"
      aria-label={interfaceCopy('{{v0}}与{{v1}}差异', {
        v0: props.originalLabel,
        v1: props.modifiedLabel
      })}
    >
      <div className="file-content-diff-toolbar">
        <span>
          {props.originalLabel} → {props.modifiedLabel}
        </span>
        <Button aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          {interfaceCopy('自动换行')}
        </Button>
        {allowSplit && (
          <Button aria-pressed={split} onClick={() => setSplit(!split)}>
            {split ? interfaceCopy('切换内联') : interfaceCopy('并排查看')}
          </Button>
        )}
      </div>
      <div className="file-content-diff-body">
        <DiffBoundary {...props}>
          <Content {...props} split={allowSplit && split} wrap={wrap} />
        </DiffBoundary>
      </div>
    </section>
  );
}
