import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, IconButton } from '../../basic';
import { ChevronLeft, Undo2 } from 'lucide-react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import './MarketDetailBack.css';
import { WindowToolbar } from '../WindowToolbar';

/** Keep resource drill-downs in the same store window and restore their originating tab. */
export function MarketDetailBack({
  onBack,
  label = interfaceCopy('返回目录'),
  inlineLabel
}: {
  onBack: () => void;
  label?: string;
  inlineLabel?: string;
}) {
  useInterfaceLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const returnTo = location.state?.marketReturnTo;
  const fromSession =
    typeof returnTo?.pathname === 'string' && /^\/session\/[^/]+$/.test(returnTo.pathname);
  const hasOrigin =
    typeof returnTo?.pathname === 'string' &&
    (returnTo.pathname.startsWith('/market/') || fromSession) &&
    !returnTo.pathname.includes('..');
  const title = hasOrigin
    ? fromSession
      ? interfaceCopy('返回会话')
      : returnTo.pathname.endsWith('/detail') ||
          ['/market/skill', '/market/plugin'].includes(returnTo.pathname)
        ? interfaceCopy('返回上一详情')
        : interfaceCopy('返回目录')
    : label;
  const goBack = () => {
    if (hasOrigin)
      navigate(
        { pathname: returnTo.pathname, search: returnTo.search },
        {
          replace: true,
          state: returnTo.state
        }
      );
    else onBack();
  };
  return (
    <WindowToolbar
      disabled={Boolean(inlineLabel)}
      className={`market-detail-navigation${inlineLabel ? ' is-inline' : ''}`}
      aria-label={interfaceCopy('详情导航')}
    >
      {inlineLabel ? (
        <Button
          type="text"
          aria-label={title}
          icon={<ChevronLeft size={16} aria-hidden />}
          onClick={goBack}
        >
          {title === interfaceCopy('返回上一详情') ? interfaceCopy('上一详情') : inlineLabel}
        </Button>
      ) : (
        <IconButton label={title} icon={<Undo2 size={17} aria-hidden />} onClick={goBack} />
      )}
    </WindowToolbar>
  );
}

export function marketDetailOrigin(location: Location) {
  return {
    marketReturnTo: { pathname: location.pathname, search: location.search, state: location.state }
  };
}
