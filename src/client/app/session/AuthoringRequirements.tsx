import { Disclosure } from '@keeco/components/basic/Disclosure';
import type { AuthoringRequirementsView } from '@keeco/contracts';
import './AuthoringRequirements.css';

/** Shared presentation for creators and optimizers; notes never grant authority. */
export function AuthoringRequirements({ notes }: { notes?: AuthoringRequirementsView }) {
  if (!notes) return null;
  const groups = [
    ['已明确的要求', notes.constraints],
    ['当前假设', notes.assumptions],
    ['仍待澄清', notes.openQuestions],
    ['不再追问', notes.declined]
  ] as const;
  return (
    <Disclosure className="sess-authoring-requirements">
      <Disclosure.Summary>本次需求与假设</Disclosure.Summary>
      <p>{notes.summary}</p>
      <dl>
        {groups
          .filter(([, items]) => items.length)
          .map(([title, items]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>
                <ul>
                  {items.map((text, index) => (
                    <li key={index}>{text}</li>
                  ))}
                </ul>
              </dd>
            </div>
          ))}
      </dl>
      <p className="sess-authoring-caption">根据本次对话整理，可直接在会话中纠正。</p>
    </Disclosure>
  );
}
