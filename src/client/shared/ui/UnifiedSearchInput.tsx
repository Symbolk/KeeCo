import { Input, type InputProps } from 'antd';
import { Search } from 'lucide-react';
import { createContext, useContext, type CSSProperties } from 'react';
import './UnifiedSearchInput.css';

export interface UnifiedSearchInputProps extends Omit<
  InputProps,
  'className' | 'onChange' | 'onPressEnter' | 'prefix' | 'suffix' | 'value'
> {
  value?: string;
  onChange?: (value: string) => void;
  onSearch?: (value: string) => void;
  className?: string;
  style?: CSSProperties;
  searchLabel?: string;
  showSearchButton?: boolean;
}

export const UnifiedSearchInputActionContext = createContext(true);

export function UnifiedSearchInput({
  value = '',
  onChange,
  onSearch,
  className,
  style,
  searchLabel = '搜索',
  showSearchButton,
  disabled,
  placeholder = '搜索',
  allowClear = true,
  ...inputProps
}: UnifiedSearchInputProps) {
  const actionAllowed = useContext(UnifiedSearchInputActionContext);
  const classes = ['tm-search-input', className].filter(Boolean).join(' ');
  const handleChange = (nextValue: string) => onChange?.(nextValue);
  const handleSearch = () => onSearch?.(value);
  const shouldShowSearchButton = actionAllowed && Boolean(onSearch) && showSearchButton !== false;

  if (!shouldShowSearchButton) {
    return (
      <Input
        {...inputProps}
        allowClear={allowClear}
        className={['tm-search-input-plain', className].filter(Boolean).join(' ')}
        disabled={disabled}
        placeholder={placeholder}
        style={style}
        value={value}
        onChange={(event) => handleChange(event.target.value)}
        onPressEnter={handleSearch}
      />
    );
  }

  return (
    <div className={classes} style={style}>
      <Input
        {...inputProps}
        allowClear={allowClear}
        className="tm-search-input-field"
        disabled={disabled}
        placeholder={placeholder}
        value={value}
        onChange={(event) => handleChange(event.target.value)}
        onPressEnter={handleSearch}
      />
      <button
        aria-label={searchLabel}
        className="tm-search-input-action"
        disabled={disabled}
        title={searchLabel}
        type="button"
        onClick={handleSearch}
      >
        <Search size={15} aria-hidden />
      </button>
    </div>
  );
}
