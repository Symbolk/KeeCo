import { Empty } from 'antd';
import type { CollaborationRunView } from '@tlaic/shared/api';
import type { CollaborationReferenceItem } from './collaborationSideItems';

export { CollaborationArtifactExplorer } from './collaborationArtifactExplorer';
export { CollaborationMemoryWorkspace } from './collaborationMemoryWorkspace';

export function CollaborationCitationProcess({
  items,
  runs,
  onPreview
}: {
  items: CollaborationReferenceItem[];
  runs: Array<Pick<CollaborationRunView, 'runId' | 'steps' | 'message'>>;
  onPreview?: (item: CollaborationReferenceItem) => void;
}) {
  const citations = items.filter((item) => item.kind === 'citation');
  const stages = runs.flatMap((run) =>
    (run.steps ?? []).map((step) => ({
      id: `${run.runId}:${step.id}`,
      runId: run.runId,
      title: step.agentName || step.role,
      detail: stepStatusLabel(step.status),
      citations: citations.filter((item) => !item.runId || item.runId === run.runId)
    }))
  );

  if (!stages.length && !citations.length && !items.some((item) => item.kind === 'upload')) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="执行开始后，这里会对照输出过程和引用材料。"
      />
    );
  }

  return (
    <section className="agent-home-citation-process" aria-label="引用与输出过程">
      {items
        .filter((item) => item.kind === 'upload')
        .map((item) => (
          <button
            key={item.id}
            className="collaboration-source-link"
            type="button"
            onClick={() => onPreview?.(item)}
          >
            {item.title}
          </button>
        ))}
      <header>
        <h2>引用与输出过程</h2>
        <small>把本轮步骤和用到的引用材料对齐，方便核对结论从哪来。</small>
      </header>
      <ol>
        {stages.map((stage) => (
          <li key={stage.id}>
            <strong>{stage.title}</strong>
            <small>{stage.detail}</small>
            {stage.citations.length ? (
              <ul>
                {stage.citations.map((item) => (
                  <li key={`${stage.id}:${item.id}`}>
                    <button
                      type="button"
                      className="collaboration-source-link"
                      onClick={() => onPreview?.(item)}
                    >
                      {item.title}
                    </button>
                    <em>{item.detail ?? '引用消息'}</em>
                  </li>
                ))}
              </ul>
            ) : (
              <p>这一步还没有对应的引用材料。</p>
            )}
          </li>
        ))}
        {!stages.length
          ? citations.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="collaboration-source-link"
                  onClick={() => onPreview?.(item)}
                >
                  {item.title}
                </button>
                <small>{item.detail ?? '引用消息'}</small>
              </li>
            ))
          : null}
      </ol>
    </section>
  );
}

function stepStatusLabel(status: string): string {
  switch (status) {
    case 'succeeded':
      return '已产出';
    case 'running':
      return '输出中';
    case 'failed':
      return '未完成';
    default:
      return '等待输出';
  }
}
