import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { AutoComplete, type AutoCompleteProps } from 'antd';
import { Search } from 'lucide-react';
import { forwardRef, type ComponentRef } from 'react';
import './SearchAutocomplete.css';

export interface SearchAutocompleteProps extends Omit<AutoCompleteProps, 'prefix' | 'suffixIcon'> {
  shortcut?: string;
}

/** Search suggestions retain Ant keyboard navigation; shared controls own the chrome. */
export const SearchAutocomplete = forwardRef<
  ComponentRef<typeof AutoComplete>,
  SearchAutocompleteProps
>(function SearchAutocomplete(
  { shortcut, className, placeholder = interfaceCopy('搜索'), ...props },
  ref
) {
  useInterfaceLanguage();
  return (
    <AutoComplete
      allowClear
      {...props}
      ref={ref}
      placeholder={placeholder}
      aria-label={
        props['aria-label'] ??
        (typeof placeholder === 'string' ? placeholder : interfaceCopy('搜索'))
      }
      className={['keeco-search-autocomplete', className].filter(Boolean).join(' ')}
      prefix={<Search size={15} aria-hidden />}
      suffixIcon={shortcut ? <kbd className="keeco-search-shortcut">{shortcut}</kbd> : null}
    />
  );
});
