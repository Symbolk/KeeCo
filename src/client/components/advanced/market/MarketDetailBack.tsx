import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { IconButton } from '../../basic';
import { Undo2 } from 'lucide-react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import './MarketDetailBack.css';
import { WindowToolbar } from '../WindowToolbar';

/** Keep resource drill-downs in the same store window and restore their originating tab. */
export function MarketDetailBack({
  onBack,
  label = interfaceCopy('返回目录')
}: {
  onBack: () => void;
  label?: string;
}) {
  useInterfaceLanguage();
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
      ? interfaceCopy('返回上一详情')
      : interfaceCopy('返回目录')
    : label;
  return (
    <WindowToolbar className="market-detail-navigation" aria-label={interfaceCopy('详情导航')}>
      <IconButton
        label={title}
        icon={<Undo2 size={17} aria-hidden />}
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
      />
    </WindowToolbar>
  );
}

export function marketDetailOrigin(location: Location) {
  return {
    marketReturnTo: { pathname: location.pathname, search: location.search, state: location.state }
  };
}
