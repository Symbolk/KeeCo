import { Navigate, Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { ContentState } from '@keeco/components/basic';
import { PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { PluginLibraryPage } from './PluginLibraryPage';
import { capabilitySections } from '../workspace/capabilitySections';
import { LegacyAuthorizationsRedirect } from './LegacyAuthorizationsRedirect';
import './AuthorizationCenter.css';

/** Installed capability pages retain their original grant and revocation authority. */
export default function AuthorizationCenter() {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const location = useLocation();
  const [params] = useSearchParams();
  if (params.has('view') || params.has('executorKey') || params.has('capability'))
    return <LegacyAuthorizationsRedirect />;
  const owner = user?.kind === 'local-owner' ? user.ownerId : user?.accountId;
  if (status !== 'authenticated' || !owner)
    return <ContentState title={interfaceCopy('正在确认身份')} busy />;
  const categories = capabilitySections.filter((item) => item.key !== 'protocols');
  const category = categories.find((item) => item.key === params.get('category'))?.key ?? 'plugins';
  if (params.has('category') && !categories.some((item) => item.key === params.get('category')))
    return <Navigate to="/authorizations" state={location.state} replace />;
  return (
    <section className="authorization-center" aria-label={interfaceCopy('授权')}>
      <PageHeader title={interfaceCopy('授权')} />
      <nav className="authorization-center-categories" aria-label={interfaceCopy('授权分类')}>
        {categories.map((item) => (
          <Link
            key={item.key}
            to={`/authorizations?category=${item.key}`}
            aria-current={category === item.key ? 'page' : undefined}
          >
            {interfaceCopy(item.label)}
          </Link>
        ))}
      </nav>
      <div className="authorization-center-content">
        <PluginLibraryPage
          key={`${owner}:${user?.tenantId}:${category}`}
          category={category}
          management
        />
      </div>
    </section>
  );
}
