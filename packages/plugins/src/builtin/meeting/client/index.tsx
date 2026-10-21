import { Component, Suspense, lazy, useState, type ComponentType, type ReactNode } from 'react';
import { Button } from '@keeco/components/basic';
import { getMeetingUIRuntime } from './runtime';
import type { MeetingUIModule } from './registry';
export { useUnifiedMeeting, type UnifiedMeeting } from './useUnifiedMeeting';
export { createBundledMeetingUI } from './runtime';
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
      <div role="alert">
        会议视图暂不可用。<Button onClick={this.props.retry}>重试</Button>
      </div>
    );
  }
}
function surface<Props extends object>(select: (module: MeetingUIModule) => ComponentType<Props>) {
  function Binding(props: Props) {
    const [View] = useState<ComponentType<Props>>(() =>
      lazy(async () => {
        const runtime = await getMeetingUIRuntime();
        const binding = runtime.registry.resolve();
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
    const [attempt, setAttempt] = useState(0);
    return (
      <MeetingSurfaceBoundary key={attempt} retry={() => setAttempt((value) => value + 1)}>
        <Binding {...props} />
      </MeetingSurfaceBoundary>
    );
  };
}
export const MeetingControls = surface((module) => module.MeetingControls);
export const MeetingTranscript = surface((module) => module.MeetingTranscript);
export const MeetingRecordPane = surface((module) => module.MeetingRecordPane);
export const MeetingFeedback = surface((module) => module.MeetingFeedback);
