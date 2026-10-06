import { Input } from 'antd';
import { Search } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefCallback
} from 'react';
import { useEditableInputValue } from '../../shared/ui/useEditableInputValue';
import './AppHeaderSearch.css';

const HEADER_SEARCH_MIN_ROOM_PX = 280;
const HEADER_SEARCH_SCROLL_OFFSET_PX = 8;
const HEADER_SEARCH_EXIT_MS = 220;

export interface AppHeaderSearchConfig {
  id: string;
  value: string;
  placeholder: string;
  ariaLabel: string;
  onChange: (value: string) => void;
}

interface AppHeaderSearchContextValue {
  config: AppHeaderSearchConfig | null;
  elevated: boolean;
  setSearch: (config: AppHeaderSearchConfig | null) => void;
  setElevated: (elevated: boolean) => void;
}

const AppHeaderSearchContext = createContext<AppHeaderSearchContextValue | null>(null);

export function AppHeaderSearchProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppHeaderSearchConfig | null>(null);
  const [elevated, setElevated] = useState(false);

  const setSearch = useCallback((next: AppHeaderSearchConfig | null) => {
    setConfig(next);
    if (!next) setElevated(false);
  }, []);

  const value = useMemo(
    () => ({
      config,
      elevated,
      setSearch,
      setElevated
    }),
    [config, elevated, setSearch]
  );

  return (
    <AppHeaderSearchContext.Provider value={value}>{children}</AppHeaderSearchContext.Provider>
  );
}

function useAppHeaderSearchContext() {
  return useContext(AppHeaderSearchContext);
}

export function AppHeaderSearchSlot() {
  const context = useAppHeaderSearchContext();
  const config = context?.config ?? null;
  const elevated = context?.elevated ?? false;
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const hasConfig = Boolean(config);
  const searchInput = useEditableInputValue(config?.value ?? '', (next) => config?.onChange(next));

  useEffect(() => {
    if (elevated && hasConfig) {
      setMounted(true);
      const frame = window.requestAnimationFrame(() => {
        setVisible(true);
      });
      return () => window.cancelAnimationFrame(frame);
    }

    setVisible(false);
    const timer = window.setTimeout(() => setMounted(false), HEADER_SEARCH_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [elevated, hasConfig]);

  if (!config || !mounted) {
    return <div className="app-header-search-slot" aria-hidden="true" />;
  }

  return (
    <div
      className={`app-header-search-slot app-header-search-slot-active${
        visible ? ' app-header-search-slot-visible' : ''
      }`}
    >
      <Input
        className="app-header-search"
        allowClear
        value={searchInput.value}
        placeholder={config.placeholder}
        prefix={<Search size={15} strokeWidth={2} aria-hidden />}
        aria-label={config.ariaLabel}
        onChange={searchInput.onChange}
        onCompositionStart={searchInput.onCompositionStart}
        onCompositionEnd={searchInput.onCompositionEnd}
        onPressEnter={(event) => config.onChange(event.currentTarget.value)}
      />
    </div>
  );
}

/**
 * Elevates a page catalog search into the app header when:
 * 1. the in-page search anchor has scrolled under the sticky header, and
 * 2. the header still has enough free space between brand and desktop nav.
 */
export function useAppCatalogSearchElevation({
  id,
  value,
  placeholder,
  ariaLabel,
  onChange
}: {
  id: string;
  value: string;
  placeholder: string;
  ariaLabel: string;
  onChange: (value: string) => void;
}): {
  elevated: boolean;
  anchorRef: RefCallback<HTMLElement>;
} {
  const context = useAppHeaderSearchContext();
  const setSearch = context?.setSearch;
  const setElevated = context?.setElevated;
  const elevated = context?.elevated ?? false;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const anchorRef = useCallback<RefCallback<HTMLElement>>((node) => {
    setAnchor(node);
  }, []);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!setSearch) return;
    setSearch({
      id,
      value,
      placeholder,
      ariaLabel,
      onChange: (next) => onChangeRef.current(next)
    });
    return () => setSearch(null);
  }, [ariaLabel, id, placeholder, setSearch, value]);

  useEffect(() => {
    if (!setElevated || !anchor) return;

    const scrollRoot =
      (anchor.closest('.app-page-container-scrollable') as HTMLElement | null) ?? null;
    const scrollTarget: HTMLElement | Window = scrollRoot ?? window;

    const sync = () => {
      const headerHeight = readHeaderHeight();
      const scrolledPast =
        anchor.getBoundingClientRect().top < headerHeight - HEADER_SEARCH_SCROLL_OFFSET_PX;
      const hasRoom = measureHeaderSearchRoom();
      setElevated(scrolledPast && hasRoom);
    };

    sync();
    scrollTarget.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => {
      scrollTarget.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      setElevated(false);
    };
  }, [anchor, setElevated]);

  return { elevated, anchorRef };
}

function readHeaderHeight(): number {
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue('--app-header-height')
    .trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 64;
}

function measureHeaderSearchRoom(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(max-width: 1023px)').matches) return false;

  const header = document.querySelector('.app-header-topbar.app-site-header');
  if (!header) return false;

  const brand = header.querySelector('.app-brand');
  const primaryNav = header.querySelector('.app-site-nav-primary');
  const utilityNav = header.querySelector('.app-site-nav-utility');
  const legacyNav = header.querySelector('.app-site-nav-desktop');
  const leftAnchor = primaryNav instanceof HTMLElement ? primaryNav : brand;
  const rightAnchor = utilityNav instanceof HTMLElement ? utilityNav : legacyNav;
  if (!(leftAnchor instanceof HTMLElement) || !(rightAnchor instanceof HTMLElement)) return false;

  const leftBoundary = leftAnchor.getBoundingClientRect().right;
  const rightBoundary = rightAnchor.getBoundingClientRect().left;
  return rightBoundary - leftBoundary >= HEADER_SEARCH_MIN_ROOM_PX;
}
