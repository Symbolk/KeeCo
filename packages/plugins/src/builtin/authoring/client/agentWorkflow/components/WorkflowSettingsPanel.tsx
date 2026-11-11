import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { assetLocalization } from '@keeco/contracts';
import { Button, InlineTabs, Input } from '@keeco/components/basic';
import { useRef, useState, type ReactNode } from 'react';
import type { WorkflowSpec } from '@keeco/plugins/builtin/agents/client/lifecycle';
import { WORKFLOW_PLACEHOLDER_DESCRIPTION } from '../model/workflowListPresentation';
import {
  presentWorkflowSchemaFields,
  presentWorkflowTriggers
} from '../model/workflowInterfacePresentation';

const { TextArea } = Input;

export function WorkflowSettingsPanel({
  spec,
  name,
  nameDisabled,
  onNameChange,
  onNameCommit,
  onNameCancel,
  onDescriptionChange,
  onEditInterface,
  localization
}: {
  spec: WorkflowSpec;
  name: string;
  nameDisabled?: boolean;
  onNameChange: (value: string) => void;
  onNameCommit: (value: string) => void;
  onNameCancel: () => void;
  onDescriptionChange: (value: string, beginEdit: boolean) => void;
  onEditInterface: () => void;
  localization: ReactNode;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [section, setSection] = useState<'io' | 'triggers'>('io');
  const nameCommitFromEnter = useRef(false);
  const beginGoalEdit = useRef(true);
  const storedGoal = assetLocalization(spec.metadata).description ?? '';
  const goal = storedGoal === WORKFLOW_PLACEHOLDER_DESCRIPTION ? '' : storedGoal;
  const inputs = presentWorkflowSchemaFields(spec, spec.interface.inputSchemaRef);
  const outputs = presentWorkflowSchemaFields(spec, spec.interface.outputSchemaRef);
  const triggers = presentWorkflowTriggers(spec);

  return (
    <aside className="workflow-console-settings" aria-label={interfaceCopy('工作流设置')}>
      <h2>{interfaceCopy('工作流设置')}</h2>
      <label className="workflow-console-field">
        <span>{interfaceCopy('名称')}</span>
        <Input
          value={name}
          maxLength={256}
          aria-label={interfaceCopy('画布工作流名称')}
          disabled={nameDisabled}
          onChange={(event) => onNameChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            nameCommitFromEnter.current = true;
            onNameCancel();
            event.currentTarget.blur();
          }}
          onPressEnter={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            nameCommitFromEnter.current = true;
            onNameCommit(event.currentTarget.value);
            event.currentTarget.blur();
          }}
          onBlur={(event) => {
            if (nameCommitFromEnter.current) {
              nameCommitFromEnter.current = false;
              return;
            }
            onNameCommit(event.currentTarget.value);
          }}
        />
      </label>
      <label className="workflow-console-field">
        <span>{interfaceCopy('目标')}</span>
        <TextArea
          value={goal}
          aria-label={interfaceCopy('工作流目标')}
          autoSize={{ minRows: 3, maxRows: 6 }}
          maxLength={4_000}
          onFocus={() => {
            beginGoalEdit.current = true;
          }}
          onChange={(event) => {
            onDescriptionChange(event.target.value, beginGoalEdit.current);
            beginGoalEdit.current = false;
          }}
        />
      </label>
      <InlineTabs
        activeKey={section}
        onChange={(key) => setSection(key === 'triggers' ? 'triggers' : 'io')}
        items={[
          { key: 'io', label: interfaceCopy('输入输出') },
          { key: 'triggers', label: interfaceCopy('触发方式') }
        ]}
      />
      {section === 'io' ? (
        <>
          <div className="workflow-console-field">
            <span>{interfaceCopy('输入')}</span>
            {inputs.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <div className="workflow-console-field">
            <span>{interfaceCopy('输出')}</span>
            {outputs.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <Button variant="outlined" onClick={onEditInterface}>
            {interfaceCopy('编辑输入输出')}
          </Button>
        </>
      ) : (
        <div className="workflow-console-field">
          <span>{interfaceCopy('触发方式')}</span>
          {triggers.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {localization}
      <p className="workflow-console-note">{interfaceCopy('保存草稿不会改变已发布版本。')}</p>
    </aside>
  );
}
