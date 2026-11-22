import { createElement, useState } from 'react';
import {
  CLIENT_UI_API_VERSION,
  useSlotSignal,
  type ProjectPanelOwner,
  type Slots
} from '@keeco/client-ui';

export const uiApiVersion = CLIENT_UI_API_VERSION;
export const inject = ['slots'];

function ProjectPanel({ project }: ProjectPanelOwner) {
  const [count, setCount] = useState(0);
  const signal = useSlotSignal();
  return createElement(
    'button',
    {
      disabled: !project.active || !signal || signal.aborted,
      onClick: () => setCount((value) => value + 1)
    },
    `${project.id}: ${count}`
  );
}

export function apply(ctx: { slots: Slots }) {
  ctx.slots.register(
    { name: 'project.panel', id: 'example.project-panel' },
    async () => ProjectPanel
  );
}
