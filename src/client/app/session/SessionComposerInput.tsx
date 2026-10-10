import { AgentInputComposer, type AgentInputComposerProps } from '@tlaic/shared/ui';

/** Shared input surface for persisted sessions and transient authoring conversations. */
export default function SessionComposerInput(props: AgentInputComposerProps) {
  return (
    <AgentInputComposer
      {...props}
      features={{ ...props.features, quickCommands: false }}
      actionLayout="single"
      submitLabel={props.submitLabel ?? '发送'}
    />
  );
}
