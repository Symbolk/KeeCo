import {
  Brain,
  ChevronRight,
  CircleHelp,
  Mail,
  MessageSquare,
  Mic,
  Palette,
  Puzzle,
  Settings2,
  ShieldCheck,
  UserRound
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { NameAvatar } from '@keeco/components/basic';
import { AppearanceSettings } from '@keeco/components/advanced/AppearanceSettings';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useAppSitePreferences } from '../sitePreferences';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import './MobileSettingsIndex.css';

export function MobileSettingsIndex() {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const preferences = useAppSitePreferences();
  const native = hasMobileNativeCarrier();
  const groups = [
    {
      title: interfaceCopy('个性化'),
      rows: [
        {
          label: interfaceCopy('会话偏好'),
          href: '/settings?section=preferences',
          Icon: MessageSquare
        },
        ...(!native
          ? [
              { label: interfaceCopy('记忆'), href: '/memory/personal', Icon: Brain },
              { label: interfaceCopy('插件'), href: '/market/plugins', Icon: Puzzle }
            ]
          : [])
      ]
    },
    {
      title: interfaceCopy('账号'),
      rows: [
        {
          label: interfaceCopy(native ? '连接的服务' : '账号与企业资源'),
          href: native ? '/profile/connections' : '/profile',
          Icon: UserRound
        },
        ...(!native
          ? [{ label: interfaceCopy('我的授权'), href: '/authorizations', Icon: ShieldCheck }]
          : [])
      ]
    },
    {
      title: interfaceCopy('应用设置'),
      rows: [
        { label: interfaceCopy('语言与字体'), href: '/settings?section=appearance', Icon: Palette },
        ...(!native
          ? [
              { label: interfaceCopy('语音输入'), href: '/settings?section=voice', Icon: Mic },
              {
                label: interfaceCopy('性能与存储'),
                href: '/settings?section=performance',
                Icon: Settings2
              }
            ]
          : []),
        { label: interfaceCopy('关于 KeeCo'), href: '/settings?section=about', Icon: CircleHelp }
      ]
    }
  ];
  return (
    <div className="mobile-settings-index">
      <header className="mobile-settings-identity">
        {status === 'authenticated' && native ? (
          <div>
            <NameAvatar fullText={user?.name} size={72} />
            <strong>{user?.name || interfaceCopy('我的账号')}</strong>
          </div>
        ) : status === 'authenticated' ? (
          <Link to="/profile" aria-label={interfaceCopy('个人中心')}>
            <NameAvatar fullText={user?.name} size={72} />
            <strong>{user?.name || interfaceCopy('我的账号')}</strong>
          </Link>
        ) : (
          <button type="button" onClick={() => requestLogin('manual')}>
            <NameAvatar fallbackText="K" size={72} />
            <strong>{interfaceCopy('登录 KeeCo')}</strong>
          </button>
        )}
      </header>
      {groups.slice(0, 2).map((group) => (
        <SettingsGroup key={group.title} {...group} />
      ))}
      <section className="mobile-settings-group" aria-label={interfaceCopy('主题')}>
        <h2>{interfaceCopy('主题')}</h2>
        <div className="mobile-settings-card">
          <AppearanceSettings
            themeModeDisplay="select"
            sections={['themeMode', 'themePackage']}
            currentLanguage="zh-CN"
            onLanguageChange={() => {}}
            themeMode={preferences.themeMode}
            resolvedThemeMode={preferences.resolvedThemeMode}
            themePackageId={preferences.themePackageId}
            customThemeColor={preferences.customThemeColor}
            onThemeModeChange={preferences.setThemeMode}
            onThemePackageChange={preferences.setThemePackageId}
            onCustomThemeColorChange={preferences.setCustomThemeColor}
            fontId={preferences.fontId}
            onFontIdChange={preferences.setFontId}
            fontSize={preferences.fontSize}
            onFontSizeChange={preferences.setFontSize}
          />
        </div>
      </section>
      <SettingsGroup {...groups[2]!} />
    </div>
  );
}

function SettingsGroup({
  title,
  rows
}: {
  title: string;
  rows: { label: string; href: string; Icon: typeof Mail }[];
}) {
  return (
    <section className="mobile-settings-group" aria-label={title}>
      <h2>{title}</h2>
      <div className="mobile-settings-card">
        {rows.map(({ href, label, Icon }) => (
          <Link key={href} to={href}>
            <Icon size={21} aria-hidden />
            <span>{label}</span>
            <ChevronRight size={17} aria-hidden />
          </Link>
        ))}
      </div>
    </section>
  );
}
