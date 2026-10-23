import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { AgentInputComposer, type AgentInputComposerProps } from '@keeco/components/advanced';

function splitCommand(value: string, commands: AgentInputComposerProps['commands']) {
  for (const command of commands ?? []) {
    if (command.placement !== 'leading') continue;
    const token = command.command ?? `/${command.id}`;
    if (!value.startsWith(token) || !/^\s/.test(value.slice(token.length))) continue;
    return { item: command, token, text: value.slice(token.length).replace(/^[ \t]/, '') };
  }
  return undefined;
}

/** Shared input surface for persisted sessions and transient authoring conversations. */
export default function SessionComposerInput(props: AgentInputComposerProps) {
  useInterfaceLanguage();
  // Persist and submit the canonical wire value. Only its presentation is split,
  // so reloading a draft restores the selection without a second source of state.
  const selected = splitCommand(props.value, props.commands);
  return (
    <AgentInputComposer
      {...props}
      value={selected?.text ?? props.value}
      onValueChange={(text) =>
        props.onValueChange(
          selected && !splitCommand(text, props.commands) ? `${selected.token} ${text}` : text
        )
      }
      selectedCommand={
        selected
          ? {
              item: selected.item,
              onRemove: () => props.onValueChange(selected.text)
            }
          : undefined
      }
      // Disable legacy prompt templates; registered commands remain available in / and +.
      features={{ ...props.features, quickCommands: false }}
      actionLayout="single"
      submitLabel={props.submitLabel ?? interfaceCopy('发送')}
    />
  );
}
