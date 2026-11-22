import { useEffect, useState, type ReactNode } from 'react';
import { Context } from '@keeco/cordis';
import { UISurfaceProvider, UISurfaceRegistry } from '@keeco/shared/pluginUI/index';
import { SpeechComposerAction } from './SpeechComposerAction';
import { SpeechModelSlot } from './SpeechModelSlot';
import { MeetingUIContext } from '../../meeting/client/runtime';
import { MeetingUIRegistry } from '../../meeting/client/registry';

export function RecordingTestHost({ children }: { children: ReactNode }) {
  const [{ root, registry, meeting }] = useState(() => {
    const root = new Context();
    const registry = new UISurfaceRegistry(root);
    const meeting = new MeetingUIRegistry(root);
    return { root, registry, meeting };
  });
  useEffect(() => {
    const capture = meeting.register(root, {
      pluginKey: 'keeco.meeting',
      version: '0.1.0',
      contractVersion: 1,
      load: () => import('../../meeting/client/surfaces')
    });
    const source = {
      bundledPluginKey: 'keeco.meeting',
      moduleId: 'keeco.meeting',
      version: '0.1.0',
      generation: 'test'
    };
    const actions = registry.registerSlot(
      root,
      source,
      { name: 'composer.actions', id: 'keeco.recording' },
      async () => SpeechComposerAction
    );
    const model = registry.registerSlot(
      root,
      source,
      { name: 'plugin.model', key: 'speech-transcription' },
      async () => SpeechModelSlot
    );
    return () => {
      actions();
      model();
      void capture();
    };
  }, [root, registry, meeting]);
  return (
    <MeetingUIContext.Provider value={meeting}>
      <UISurfaceProvider value={registry}>{children}</UISurfaceProvider>
    </MeetingUIContext.Provider>
  );
}
