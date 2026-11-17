import { useId } from 'react';
import { GithubOutlined } from '@ant-design/icons';
import { Check } from 'lucide-react';
import { ChoiceInput } from '@keeco/components/basic';
import {
  mcpFrameworkNames,
  mcpFrameworks,
  type McpClientKind,
  type McpFramework
} from '@keeco/contracts';
import { externalAgentIcons } from '@keeco/shared/assets/logos/coding-agents';
import claudeDesktopMark from '@keeco/shared/assets/logos/llm/claude.svg';
import geminiMark from '@keeco/shared/assets/logos/llm/gemini.svg';
import qwenMark from '@keeco/shared/assets/logos/llm/qwen.svg';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

export function McpFrameworkIcon({ framework }: { framework: McpClientKind }) {
  if (framework === 'copilot-cli')
    return <GithubOutlined className="mcp-framework-icon" aria-hidden />;
  const src =
    framework === 'claude-desktop'
      ? claudeDesktopMark
      : framework === 'gemini-cli'
        ? geminiMark
        : framework === 'qwen-code'
          ? qwenMark
          : externalAgentIcons[framework];
  return <img src={src} alt="" className="mcp-framework-icon" />;
}

export function McpFrameworkPicker({
  framework,
  disabled,
  onChange
}: {
  framework: McpFramework;
  disabled: boolean;
  onChange(framework: McpFramework): void;
}) {
  const group = useId();
  return (
    <div className="mcp-framework-choices" role="radiogroup" aria-label={copy('智能体框架')}>
      {mcpFrameworks.map((value) => (
        <ChoiceInput
          type="radio"
          presentation="compact"
          name={group}
          key={value}
          value={value}
          checked={framework === value}
          disabled={disabled}
          onChange={() => onChange(value)}
        >
          <span className="mcp-framework-option">
            <McpFrameworkIcon framework={value} />
            {mcpFrameworkNames[value]}
            {framework === value && <Check size={14} aria-hidden />}
          </span>
        </ChoiceInput>
      ))}
    </div>
  );
}
