import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import type { CollaborationRunView, PluginCombinationView } from '@keeco/shared/api';
import { useState } from 'react';
import { CollaborationPluginPanel } from './CollaborationPluginModal';
import { PluginCombinationPanel, type PluginCombinationAgent } from './PluginCombinationModal';
import './collaborationPluginWorkspace.css';

export function CollaborationPluginWorkspace({
  run,
  combination,
  agents,
  onCombinationChange,
  onPluginCountChange
}: {
  run?: CollaborationRunView;
  combination: PluginCombinationView;
  agents: PluginCombinationAgent[];
  onCombinationChange: (combination: PluginCombinationView) => void;
  onPluginCountChange?: (count: number) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [nextForRun, setNextForRun] = useState<string>();
  const runtime = Boolean(run && nextForRun !== run.runId);

  return (
    <section className="agent-home-plugin-workspace" aria-label={interfaceCopy('会话插件')}>
      {run ? (
        <div className="collaboration-plugin-context">
          <div
            className="tm-option-switch"
            role="tablist"
            aria-label={interfaceCopy('插件使用范围')}
          >
            <ControlButton
              htmlType="button"
              role="tab"
              aria-selected={runtime}
              onClick={() => setNextForRun(undefined)}
            >
              {interfaceCopy('本轮执行')}
            </ControlButton>
            <ControlButton
              htmlType="button"
              role="tab"
              aria-selected={!runtime}
              onClick={() => setNextForRun(run.runId)}
            >
              {interfaceCopy('下一轮搭配')}
            </ControlButton>
          </div>
          <p>
            {runtime
              ? interfaceCopy('能力与调用记录对应本轮任务。')
              : interfaceCopy('为下一次提交搭配工具与能力。')}
          </p>
        </div>
      ) : null}
      {runtime ? (
        <CollaborationPluginPanel enabled run={run} onPluginCountChange={onPluginCountChange} />
      ) : (
        <PluginCombinationPanel
          enabled
          combination={combination}
          agents={agents}
          onChange={onCombinationChange}
        />
      )}
    </section>
  );
}
