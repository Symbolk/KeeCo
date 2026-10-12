import { ConfigProvider, type ConfigProviderProps } from 'antd';

/** Shared defaults; a host can supply theme tokens without redefining control CSS. */
export function ComponentsProvider({ theme, button, ...props }: ConfigProviderProps) {
  return (
    <ConfigProvider
      {...props}
      button={{ color: 'default', variant: 'text', ...button }}
      theme={{ ...theme, token: { controlHeight: 38, borderRadius: 8, ...theme?.token } }}
    />
  );
}
