import { PersonalFilesBrowser } from './PersonalFilesBrowser';
import './OfficeStartTab.css';

/** The same human file actions are available in Office and conversation start tabs. */
export function OfficeStartTab() {
  return (
    <section className="office-start-tab" aria-label="Office 新标签页">
      <PersonalFilesBrowser compact start />
    </section>
  );
}
