import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { languageOptions } from '@keeco/shared/domain/i18n';
import { useAppSitePreferences } from '../sitePreferences';
import './GeneralSettingsIndex.css';

export function GeneralSettingsIndex() {
  useInterfaceLanguage();
  const { i18n, t } = useTranslation();
  const { themeMode } = useAppSitePreferences();
  const language =
    languageOptions.find((option) => option.value === i18n.language)?.label ?? i18n.language;
  const appearance = `${language} · ${t(`theme.${themeMode}`)}`;
  const rows = [
    { section: 'appearance', title: '语言与字体', summary: appearance },
    {
      section: 'preferences',
      title: '会话偏好',
      summary: interfaceCopy('默认模型、执行权限与决策')
    },
    { section: 'voice', title: '语音输入', summary: interfaceCopy('流式识别') },
    { section: 'performance', title: '性能与存储', summary: interfaceCopy('本机用量与缓存') }
  ];
  return (
    <nav className="general-settings-index" aria-label={interfaceCopy('常规设置')}>
      {rows.map((row) => (
        <Link key={row.section} to={`/settings?section=${row.section}`}>
          <span>
            <strong>{interfaceCopy(row.title)}</strong>
            <small>{row.summary}</small>
          </span>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
        </Link>
      ))}
    </nav>
  );
}
