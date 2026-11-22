import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Modal } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import { TextInput } from '@keeco/components/basic/TextFields';
import { sessionGoalOptionsSchema, type SessionGoalOptions } from '@keeco/contracts';
import './GoalPane.css';

export function SessionGoalSettings({
  value,
  onClose,
  onSelect
}: {
  value: SessionGoalOptions | undefined;
  onClose(): void;
  onSelect(value: SessionGoalOptions): void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [wakes, setWakes] = useState(String(value?.quota.maxWakes ?? 10));
  const [minutes, setMinutes] = useState(String((value?.quota.maxElapsedMs ?? 3_600_000) / 60_000));
  const [seconds, setSeconds] = useState(
    String((value?.continuationPolicy?.intervalMs ?? 1000) / 1000)
  );
  const [tokens, setTokens] = useState(
    value?.quota.maxTokens === undefined ? '' : String(value.quota.maxTokens)
  );
  const [error, setError] = useState('');
  const select = () => {
    if (
      ![wakes, minutes, seconds].every(
        (value) => value.trim() && Number.isSafeInteger(Number(value))
      )
    ) {
      setError('请填写范围内的整数预算。');
      return;
    }
    const parsed = sessionGoalOptionsSchema.safeParse({
      quota: {
        maxWakes: Number(wakes),
        maxElapsedMs: Number(minutes) * 60_000,
        ...(tokens.trim() ? { maxTokens: Number(tokens) } : {})
      },
      continuationPolicy: { intervalMs: Number(seconds) * 1000 }
    });
    if (!parsed.success) {
      setError('请填写范围内的整数预算。');
      return;
    }
    onSelect(parsed.data);
  };
  return (
    <Modal
      title={interfaceCopy('目标预算')}
      open
      overlaySize="compact"
      onCancel={onClose}
      footer={[
        <Button key="cancel" onClick={onClose}>
          {interfaceCopy('取消')}
        </Button>,
        <Button key="select" className="sess-project-primary" onClick={select}>
          {interfaceCopy('使用目标方式')}
        </Button>
      ]}
    >
      <p>
        {interfaceCopy(
          '发送后按当前项目、模型、技能与审批设置持续推进。忙碌时等待，遇到需要你回答的问题时暂停推进。'
        )}
      </p>
      <div className="sess-goal-settings">
        <label>
          {interfaceCopy('最多续行次数')}
          <TextInput
            type="number"
            min={1}
            max={1000}
            step={1}
            value={wakes}
            onChange={(event) => setWakes(event.target.value)}
          />
        </label>
        <label>
          {interfaceCopy('有效时长（分钟，含暂停）')}
          <TextInput
            type="number"
            min={1}
            max={43200}
            step={1}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
        </label>
        <label>
          {interfaceCopy('续行间隔（秒）')}
          <TextInput
            type="number"
            min={1}
            max={86400}
            step={1}
            value={seconds}
            onChange={(event) => setSeconds(event.target.value)}
          />
        </label>
        <label>
          {interfaceCopy('模型 Token 上限（可选）')}
          <TextInput
            type="number"
            min={1}
            max={1_000_000_000}
            step={1}
            value={tokens}
            placeholder={interfaceCopy('不额外限制')}
            onChange={(event) => setTokens(event.target.value)}
          />
        </label>
      </div>
      <p className="sess-goal-help">
        {interfaceCopy(
          '到期后不再发起续行；模型调用需预留输入与输出额度。暂停或停止目标不会撤销已经执行的修改。'
        )}
      </p>
      {error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      ) : null}
    </Modal>
  );
}
