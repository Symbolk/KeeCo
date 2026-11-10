import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, Modal } from '@keeco/components/basic';
import { ArrowRight, FolderClock, LoaderCircle, MessageCircle, RotateCcw } from 'lucide-react';
import type { EntryPreparationAction, EntryPreparationState } from '../hooks/useEntryPreparation';
import './EntryPreparation.css';

export function EntryPreparation({
  state,
  onChoose,
  onCancelAdmission,
  onSelectContext
}: {
  state?: EntryPreparationState;
  onChoose: (action: EntryPreparationAction) => void;
  onCancelAdmission?: () => void;
  onSelectContext?: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!state) return null;
  const related = state.phase === 'related';
  const failed = state.phase === 'failed';
  const admitting = state.phase === 'admitting';
  const title = admitting
    ? state.decision?.target
      ? '正在接续这件事'
      : '正在创建会话'
    : related
      ? '接着这件事继续？'
      : failed
        ? '暂时没能核对相关事项'
        : '正在理解你的需求';
  const target = state.decision?.targetInfo;
  return (
    <Modal
      open
      title={title}
      overlaySize="standard"
      className="entry-preparation"
      onCancel={() => onChoose('cancel')}
      mask={{ closable: false }}
      closable={!admitting}
      keyboard={!admitting}
      footer={
        admitting ? (
          onCancelAdmission ? (
            <Button onClick={onCancelAdmission}>{interfaceCopy('取消本次发送')}</Button>
          ) : null
        ) : (
          <div className="entry-preparation-actions">
            <Button type="text" onClick={() => onChoose('cancel')}>
              {interfaceCopy('返回修改')}
            </Button>
            <div>
              <Button onClick={() => onChoose('new')}>{interfaceCopy('独立开始')}</Button>
              {related ? (
                <Button
                  type="primary"
                  icon={<ArrowRight size={15} />}
                  onClick={() => onChoose('continue')}
                >
                  {interfaceCopy('继续这件事')}
                </Button>
              ) : null}
              {failed ? (
                <Button
                  type="primary"
                  icon={<RotateCcw size={15} />}
                  onClick={() => onChoose('retry')}
                >
                  {interfaceCopy('重新识别')}
                </Button>
              ) : null}
            </div>
          </div>
        )
      }
    >
      <div className="entry-preparation-goal">{state.goal}</div>
      {related ? (
        <section
          className="entry-preparation-target"
          aria-label={interfaceCopy('建议继续的事项或会话')}
        >
          <span className="entry-preparation-icon">
            <FolderClock size={20} />
          </span>
          <div>
            <span className="entry-preparation-eyebrow">
              {state.decision?.target?.kind === 'matter'
                ? interfaceCopy('相关事项')
                : interfaceCopy('相关会话')}
            </span>
            <h3>{target?.title || interfaceCopy('已找到可接续的工作')}</h3>
            <p>{state.decision?.reason}</p>
            {target?.summary ? <p className="entry-preparation-summary">{target.summary}</p> : null}
          </div>
        </section>
      ) : (
        <div className="entry-preparation-status" role="status">
          {failed ? (
            <MessageCircle size={21} />
          ) : (
            <LoaderCircle size={21} className="entry-preparation-spinner" />
          )}
          <div>
            <strong>
              {admitting
                ? target?.title || interfaceCopy('正在提交你的需求')
                : failed
                  ? interfaceCopy('你的输入已保留')
                  : interfaceCopy('查找相关事项与历史会话')}
            </strong>
            {failed ? <p>{state.error}</p> : null}
          </div>
        </div>
      )}
      {related ? (
        <p className="entry-preparation-note">
          {interfaceCopy('继续会沿用已有进展；独立开始将开启新会话。')}
        </p>
      ) : null}
      {failed && onSelectContext ? (
        <Button type="link" onClick={onSelectContext}>
          {interfaceCopy('选择上下文')}
        </Button>
      ) : null}
    </Modal>
  );
}
