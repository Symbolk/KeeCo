import { ArrowRight } from 'lucide-react';
import { officeScenarios, type OfficeScenario } from './officeScenarios';

export default function SessionStart({
  onSelect,
  disabled
}: {
  onSelect: (scenario: OfficeScenario) => void;
  disabled?: boolean;
}) {
  return (
    <section className="sess-start" aria-label="开始新会话">
      <header className="sess-start-greeting">
        <h2>今天有什么可以帮你？</h2>
      </header>
      <div className="sess-start-scenarios" role="group" aria-label="办公场景">
        {officeScenarios.map((scenario) => {
          const Icon = scenario.icon;
          return (
            <button
              key={scenario.id}
              type="button"
              className="sess-start-scenario"
              disabled={disabled}
              onClick={() => onSelect(scenario)}
            >
              <span className="sess-start-icon" data-tone={scenario.id}>
                <Icon size={19} aria-hidden />
              </span>
              <span>
                <strong>{scenario.title}</strong>
                <small>{scenario.description}</small>
              </span>
              <ArrowRight className="sess-start-card-arrow" size={14} aria-hidden />
            </button>
          );
        })}
      </div>
    </section>
  );
}
