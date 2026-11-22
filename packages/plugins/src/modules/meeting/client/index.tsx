import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode
} from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { AudioLines, NotebookPen } from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { SessionComposerContribution } from '@keeco/shared/pluginUI/composer';
import type { SessionUIContribution } from '@keeco/shared/pluginUI/session';
import { useMeetingUIBinding } from './runtime';
import type { MeetingUIModule, MeetingUIBinding } from './registry';
import type { UnifiedMeeting } from './useUnifiedMeeting';
import type {
  PluginWorkspaceHost,
  PluginWorkspaceTab,
  SessionWorkspaceContribution
} from '@keeco/shared/pluginUI/workspace';
export { useUnifiedMeeting, type UnifiedMeeting } from './useUnifiedMeeting';
export { MeetingUIContext, bundledMeetingUIPlugin } from './runtime';
export { createMeetingUIPlugin, MeetingUIRegistry } from './registry';
export type { MeetingUIContribution, MeetingUIBinding } from './registry';
// Layout rules must be present before an optional lazy surface resolves.
import './UnifiedMeeting.css';

class MeetingSurfaceBoundary extends Component<
  { children: ReactNode; retry: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <StatusNotice as="div" tone="warning" role="alert">
        会议视图暂不可用。<Button onClick={this.props.retry}>重试</Button>
      </StatusNotice>
    );
  }
}
function surface<Props extends object>(select: (module: MeetingUIModule) => ComponentType<Props>) {
  function Binding({ binding, props }: { binding: MeetingUIBinding; props: Props }) {
    const [View] = useState<ComponentType<Props>>(() =>
      lazy(async () => {
        const module = await binding.load();
        binding.assertActive();
        return { default: select(module) };
      })
    );
    return (
      <Suspense fallback={null}>
        <View {...props} />
      </Suspense>
    );
  }
  return function MeetingPluginSurface(props: Props) {
    const binding = useMeetingUIBinding();
    const [attempt, setAttempt] = useState(0);
    if (!binding)
      return (
        <StatusNotice as="div" tone="warning" role="status">
          {interfaceCopy('会议插件暂不可用')}
        </StatusNotice>
      );
    return (
      <MeetingSurfaceBoundary
        key={`${binding.generation}:${attempt}`}
        retry={() => setAttempt((value) => value + 1)}
      >
        <Binding binding={binding} props={props} />
      </MeetingSurfaceBoundary>
    );
  };
}
export const MeetingControls = surface((module) => module.MeetingControls);
export const MeetingTranscript = surface((module) => module.MeetingTranscript);
export const MeetingRecordPane = surface((module) => module.MeetingRecordPane);

const meetingWorkspaceTab: PluginWorkspaceTab = {
  key: 'meeting',
  kind: 'plugin',
  pluginKey: 'keeco.meeting',
  view: 'record',
  version: 1,
  title: '会议记录'
};

/** Keep capture ownership in the resident runtime; only adapt the shared workspace. */
export function meetingWorkspacePane(host: PluginWorkspaceHost) {
  return {
    open: host.active === meetingWorkspaceTab.key,
    setOpen: (open: boolean) => {
      if (open) host.open({ ...meetingWorkspaceTab });
      else host.hideIfActive(meetingWorkspaceTab.key);
    }
  };
}

export function meetingWorkspaceContribution(
  meeting: UnifiedMeeting,
  controls?: ReactNode
): SessionWorkspaceContribution {
  return {
    pluginKey: meetingWorkspaceTab.pluginKey,
    view: meetingWorkspaceTab.view,
    render: () => <MeetingRecordPane meeting={meeting} embedded controls={controls} />
  };
}

export function useMeetingComposerContribution(
  meeting?: UnifiedMeeting,
  options?: { beforeControls?: ReactNode; onConfigureSpeech?: () => void }
): SessionComposerContribution {
  const binding = useMeetingUIBinding();
  return {
    key: 'keeco.meeting',
    voiceAction: {
      label: interfaceCopy('会议模式'),
      disabledReason: binding ? undefined : interfaceCopy('会议插件暂不可用'),
      menuLabel: interfaceCopy('语音与会议'),
      icon: AudioLines,
      newSession: { title: interfaceCopy('会议记录'), query: { meeting: '1' } },
      onOpen: meeting ? () => meeting.setOpen(true) : undefined
    },
    controls: meeting ? (
      <>
        {options?.beforeControls}
        {meeting.open || meeting.record ? (
          <MeetingControls meeting={meeting} onConfigureSpeech={options?.onConfigureSpeech} />
        ) : null}
      </>
    ) : undefined,
    voiceDisabledReason:
      meeting?.recording || meeting?.busy
        ? interfaceCopy('会议正在使用麦克风，暂停录音后可使用语音输入')
        : undefined,
    navigationDisabledReason:
      meeting?.blocked && !meeting.background
        ? interfaceCopy('请先停止会议录音并等待附件保存完成。')
        : undefined,
    onModelChange: meeting?.setAnalysisModel,
    onSubmitBackground: meeting?.record || meeting?.blocked ? () => meeting.flush() : undefined
  };
}

/** The resident host owns capture; this hook only owns session presentation and its settings dialog. */
export function useMeetingSessionContribution(
  meeting: UnifiedMeeting,
  options: {
    scope: string;
    compact?: boolean;
    beforeControls?: ReactNode;
    renderSpeechSettings: () => ReactNode;
  }
): SessionUIContribution {
  const [settingsScope, setSettingsScope] = useState<string>();
  useEffect(() => {
    setSettingsScope(undefined);
    return () => setSettingsScope(undefined);
  }, [options.scope]);
  const composer = useMeetingComposerContribution(meeting, {
    beforeControls: options.beforeControls,
    onConfigureSpeech: () => setSettingsScope(options.scope)
  });
  const workspaceControls = options.compact && meeting.open;
  return {
    key: 'keeco.meeting',
    actions:
      meeting.record || meeting.open
        ? [
            {
              key: 'record',
              label: interfaceCopy('会议记录'),
              icon: NotebookPen,
              expanded: meeting.open,
              onExecute: () => meeting.setOpen(!meeting.open)
            }
          ]
        : [],
    timelineEntries: meeting.record
      ? [
          {
            key: 'transcript',
            at: meeting.record.createdAt ?? meeting.record.updatedAt,
            node: <MeetingTranscript meeting={meeting} />
          }
        ]
      : [],
    backgroundRunIds: meeting.record?.task?.runId ? [meeting.record.task.runId] : [],
    composer: workspaceControls ? { ...composer, controls: undefined } : composer,
    workspace: [
      meetingWorkspaceContribution(meeting, workspaceControls ? composer.controls : undefined)
    ],
    overlay:
      settingsScope === options.scope ? (
        <Modal
          title={interfaceCopy('会议语音设置')}
          open
          overlaySize="standard"
          footer={null}
          onCancel={() => setSettingsScope(undefined)}
        >
          {options.renderSpeechSettings()}
        </Modal>
      ) : undefined
  };
}
