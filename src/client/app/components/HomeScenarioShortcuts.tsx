import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Dropdown } from '@keeco/components/basic';
import { MoreHorizontal } from 'lucide-react';
import type { CollaborationScenario } from '../pages/collaborationScenarios';
import './EntryModeControl.css';

const VISIBLE_SCENARIO_COUNT = 3;

export function HomeScenarioShortcuts({
  scenarios,
  onSelect,
  disabled
}: {
  scenarios: readonly CollaborationScenario[];
  onSelect: (scenario: CollaborationScenario) => void;
  disabled?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const visible = scenarios.slice(0, VISIBLE_SCENARIO_COUNT);
  const overflow = scenarios.slice(VISIBLE_SCENARIO_COUNT);
  if (visible.length === 0) return null;
  return (
    <div className="home-scenario-shortcuts" aria-label={interfaceCopy('常用任务快捷入口')}>
      {visible.map((scenario) => (
        <ControlButton
          key={scenario.id}
          htmlType="button"
          className="home-scenario-tag"
          disabled={disabled}
          onClick={() => onSelect(scenario)}
        >
          {scenario.title}
        </ControlButton>
      ))}
      {overflow.length ? (
        <Dropdown
          trigger={['click']}
          placement="bottomRight"
          disabled={disabled}
          menu={{
            items: overflow.map((scenario) => {
              const Icon = scenario.icon;
              return {
                key: scenario.id,
                icon: <Icon size={15} aria-hidden />,
                label: scenario.title
              };
            }),
            onClick: ({ key }) => {
              const scenario = scenarios.find((item) => item.id === key);
              if (scenario) onSelect(scenario);
            }
          }}
        >
          <ControlButton
            htmlType="button"
            className="home-scenario-tag home-scenario-more"
            aria-label={interfaceCopy('更多场景')}
            aria-haspopup="menu"
            disabled={disabled}
          >
            <MoreHorizontal size={13} aria-hidden />
          </ControlButton>
        </Dropdown>
      ) : null}
    </div>
  );
}
