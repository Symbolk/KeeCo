import { Link } from 'react-router-dom';
import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { applicationCatalog } from '../../shared/applications/catalog';
import { useHomeApplications } from '../../shared/systemAppearance/homeApplications';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import './HomeWelcome.css';

export function HomeWelcome() {
  useInterfaceLanguage();
  const { user } = useAuth();
  const subjectId = authSubjectId(user);
  const [applications] = useHomeApplications(subjectId);
  const [mode] = useHomeDisplayMode(subjectId);
  return (
    <div className="home-welcome">
      <h1>{interfaceCopy('今天，想做点什么？')}</h1>
      {applications.length > 0 && (
        <nav
          className={`home-shortcuts home-shortcuts-${mode}`}
          aria-label={interfaceCopy('首页应用')}
        >
          {applications.map((id) => {
            const app = applicationCatalog[id];
            return (
              <Link key={id} to={app.href}>
                <ApplicationGlyph icon={app.icon} size={24} />
                <span>{app.name}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
