import { Undo2 } from 'lucide-react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import './MarketDetailBack.css';
import { WindowToolbar } from '../../shared/workspace/WindowToolbar';

/** Keep resource drill-downs in the same store window and restore their originating tab. */
export function MarketDetailBack({
  onBack,
  label = '返回目录'
}: {
  onBack: () => void;
  label?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const returnTo = location.state?.marketReturnTo;
  const hasOrigin =
    typeof returnTo?.pathname === 'string' &&
    returnTo.pathname.startsWith('/market/') &&
    !returnTo.pathname.includes('..');
  const title = hasOrigin
    ? returnTo.pathname.endsWith('/detail') ||
      ['/market/skill', '/market/plugin'].includes(returnTo.pathname)
      ? '返回上一详情'
      : '返回目录'
    : label;
  return (
    <WindowToolbar className="market-detail-navigation" aria-label="详情导航">
      <button
        type="button"
        aria-label={title}
        title={title}
        onClick={() => {
          if (hasOrigin)
            navigate(
              { pathname: returnTo.pathname, search: returnTo.search },
              {
                replace: true,
                state: returnTo.state
              }
            );
          else onBack();
        }}
      >
        <Undo2 size={17} aria-hidden />
      </button>
    </WindowToolbar>
  );
}

export function marketDetailOrigin(location: Location) {
  return {
    marketReturnTo: { pathname: location.pathname, search: location.search, state: location.state }
  };
}
