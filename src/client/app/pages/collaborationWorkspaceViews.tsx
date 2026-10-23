import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Empty } from '@keeco/components/basic';
import type { CollaborationRunView } from '@keeco/shared/api';
import type { CollaborationReferenceItem } from './collaborationSideItems';

export { CollaborationArtifactExplorer } from './collaborationArtifactExplorer';

export function CollaborationCitationProcess({
  items,
  runs,
  onPreview
}: {
  items: CollaborationReferenceItem[];
  runs: Array<Pick<CollaborationRunView, 'runId' | 'steps' | 'message'>>;
  onPreview?: (item: CollaborationReferenceItem) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
        description={interfaceCopy('执行开始后，这里会对照输出过程和引用材料。')}
      />
    );
  }

  return (
    <section className="agent-home-citation-process" aria-label={interfaceCopy('引用与输出过程')}>
      {items
        .filter((item) => item.kind === 'upload')
        .map((item) => (
          <ControlButton
            key={item.id}
            className="collaboration-source-link"
            htmlType="button"
            onClick={() => onPreview?.(item)}
          >
            {item.title}
          </ControlButton>
        ))}
      <header>
        <h2>{interfaceCopy('引用与输出过程')}</h2>
        <small>{interfaceCopy('把本轮步骤和用到的引用材料对齐，方便核对结论从哪来。')}</small>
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
                    <ControlButton
                      htmlType="button"
                      className="collaboration-source-link"
                      onClick={() => onPreview?.(item)}
                    >
                      {item.title}
                    </ControlButton>
                    <em>{item.detail ?? interfaceCopy('引用消息')}</em>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{interfaceCopy('这一步还没有对应的引用材料。')}</p>
            )}
          </li>
        ))}
        {!stages.length
          ? citations.map((item) => (
              <li key={item.id}>
                <ControlButton
                  htmlType="button"
                  className="collaboration-source-link"
                  onClick={() => onPreview?.(item)}
                >
                  {item.title}
                </ControlButton>
                <small>{item.detail ?? interfaceCopy('引用消息')}</small>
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
