import type { LoginCandidate, MonthlyQuota } from '@keeco/shared/api';
import { loginCandidateKey } from '@keeco/shared/auth';
import { formatCost, formatTokens } from '@keeco/shared/domain';
import { useSelfQuota } from '@keeco/shared/hooks';
import { NameAvatar } from '@keeco/components/basic';
import { formatBillingPeriodRange } from '@keeco/components/advanced';
import { Button, Progress, Button as TextButton } from '@keeco/components/basic';
import {
  Bell,
  BookOpen,
  Building2,
  KeyRound,
  LineChart,
  LogOut,
  MessageSquarePlus,
  PanelsTopLeft,
  ReceiptText,
  ShieldCheck,
  UserCircle,
  type LucideIcon
} from 'lucide-react';
import { type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { appSiteConfig } from '../siteConfig';
import './AppAccountCard.css';

interface AccountNavItem {
  key: string;
  to: string;
  label: string;
  icon: LucideIcon;
  external?: boolean;
}

const accountNavItems: AccountNavItem[] = [
  { key: 'devices', to: '/profile/devices', label: '登录设备', icon: ShieldCheck, external: true },
  { key: 'token', to: '/profile/token', label: 'Token 用量', icon: LineChart, external: true },
  { key: 'billing', to: '/profile/billing', label: '费用账单', icon: ReceiptText, external: true },
  {
    key: 'docs',
    to: '/docs/',
    label: '帮助中心',
    icon: BookOpen,
    external: true
  },
  { key: 'api-keys', to: '/profile/api-keys', label: 'API Keys', icon: KeyRound, external: true },
  {
    key: 'notifications',
    to: '/notifications',
    label: '通知中心',
    icon: Bell
  }
];

export interface AppAccountCardProps {
  userName: string;
  activePath: string;
  availableContexts: LoginCandidate[];
  consoleAccess: { admin: boolean; platform: boolean };
  themeStyle?: CSSProperties;
  onNavigate: () => void;
  onFeedback: () => void;
  onOpenConsole: (surface: 'admin' | 'platform') => void;
  onSwitchSurface: (candidate: LoginCandidate) => void;
  onLogout: () => void;
}

export default function AppAccountCard({
  userName,
  activePath,
  availableContexts,
  consoleAccess,
  themeStyle,
  onNavigate,
  onFeedback,
  onOpenConsole,
  onSwitchSurface,
  onLogout
}: AppAccountCardProps) {
  const { t } = useTranslation();
  // 不传 month：后端按租户账期（BillingCycleDay）解析当前结算周期，
  // 与 Check/Reserve/RecordUsage 的入账桶保持同一口径。
  const quotaQuery = useSelfQuota(undefined, { retry: false, staleTime: 60_000 });
  const summary = resolveAccountQuota(quotaQuery.data, quotaQuery.isError);
  const cycleLabel = resolveBillingCycleLabel(quotaQuery.data?.billingPeriod);

  return (
    <div className="app-account-card" aria-label="账户菜单" style={themeStyle}>
      <section className="app-account-card-summary">
        <div className="app-account-card-identity">
          <span className="app-account-card-avatar-wrap" aria-hidden="true">
            <NameAvatar
              backgroundColor="transparent"
              className="app-account-card-avatar"
              color="#ffffff"
              fullText={userName}
              size={40}
            />
          </span>
          <a
            href="/profile"
            className="app-account-card-name"
            aria-label={`${userName}，个人中心`}
            onClick={onNavigate}
          >
            {userName}
          </a>
        </div>

        <div className="app-account-card-quota" aria-label="已用与额度">
          <div className="app-account-card-quota-head">
            <span>已用 / 额度</span>
            {cycleLabel ? <span className="app-account-card-quota-cycle">{cycleLabel}</span> : null}
          </div>
          <strong className="app-account-card-quota-value">{summary.usageLabel}</strong>
          {summary.hasLimit ? (
            <Progress
              percent={summary.percent}
              showInfo={false}
              size="small"
              strokeColor={summary.tone === 'warning' ? 'var(--app-warning, #fa8c16)' : undefined}
              className="app-account-card-quota-bar"
              aria-label={`已使用 ${summary.percent}%`}
            />
          ) : (
            <span className="app-account-card-quota-note">{summary.note}</span>
          )}
        </div>
      </section>

      <nav className="app-account-card-nav" aria-label="账户功能入口">
        {accountNavItems.map((item) => {
          const Icon = item.icon;
          const active = activePath === item.to || activePath.startsWith(`${item.to}/`);
          const content = (
            <>
              <Icon size={16} aria-hidden="true" />
              <span>{item.label}</span>
            </>
          );
          return item.external ? (
            <a
              key={item.key}
              href={item.to}
              className={`app-account-card-link${active ? ' app-account-card-link-active' : ''}`}
              onClick={onNavigate}
            >
              {content}
            </a>
          ) : (
            <NavLink
              key={item.key}
              to={item.to}
              className={`app-account-card-link${active ? ' app-account-card-link-active' : ''}`}
              onClick={onNavigate}
            >
              {content}
            </NavLink>
          );
        })}
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          className="app-account-card-link"
          onClick={onFeedback}
          type="text"
        >
          <MessageSquarePlus size={16} aria-hidden="true" />
          <span>功能反馈</span>
        </TextButton>
      </nav>

      {consoleAccess.admin || consoleAccess.platform || availableContexts.length > 0 ? (
        <section className="app-account-card-switch" aria-label={t('auth.switchAccessGroup')}>
          <span className="app-account-card-section-label">{t('auth.switchAccessGroup')}</span>
          {consoleAccess.admin ? (
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="app-account-card-link"
              onClick={() => onOpenConsole('admin')}
              type="text"
            >
              <Building2 size={16} aria-hidden="true" />
              <span>{t('auth.consoleEntry')}</span>
            </TextButton>
          ) : null}
          {consoleAccess.platform ? (
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              className="app-account-card-link"
              onClick={() => onOpenConsole('platform')}
              type="text"
            >
              <PanelsTopLeft size={16} aria-hidden="true" />
              <span>{t('auth.platformEntry')}</span>
            </TextButton>
          ) : null}
          {availableContexts.map((candidate) => {
            const Icon =
              candidate.surface === 'platform'
                ? PanelsTopLeft
                : candidate.surface === 'admin'
                  ? Building2
                  : UserCircle;
            return (
              <TextButton
                autoInsertSpace={false}
                key={loginCandidateKey(candidate)}
                htmlType="button"
                className="app-account-card-link"
                onClick={() => onSwitchSurface(candidate)}
                type="text"
              >
                <Icon size={16} aria-hidden="true" />
                <span>{candidate.tenantName || t(`auth.switchTo.${candidate.surface}`)}</span>
              </TextButton>
            );
          })}
        </section>
      ) : null}

      <div className="app-account-card-footer">
        <Button
          type="text"
          danger
          className="app-account-card-logout"
          icon={<LogOut size={16} aria-hidden="true" />}
          onClick={onLogout}
        >
          {appSiteConfig.header.signOut}
        </Button>
      </div>
    </div>
  );
}

function resolveBillingCycleLabel(period: MonthlyQuota['billingPeriod']): string {
  // 账期日为 1 时结算周期与自然月重合，无需额外标注。
  if (!period || period.cycleDay === 1) return '';
  return `账期 ${formatBillingPeriodRange(period)}`;
}

export function resolveAccountQuota(
  quota: MonthlyQuota | undefined,
  hasError: boolean
): {
  usageLabel: string;
  percent: number;
  hasLimit: boolean;
  note: string;
  tone: 'default' | 'warning';
} {
  if (hasError && !quota) {
    return {
      usageLabel: '— / —',
      percent: 0,
      hasLimit: false,
      note: '加载失败',
      tone: 'default'
    };
  }
  if (!quota) {
    return {
      usageLabel: '加载中',
      percent: 0,
      hasLimit: false,
      note: '正在读取额度',
      tone: 'default'
    };
  }

  if (quota.costLimitCents > 0) {
    const percent = Math.min(100, Math.round((quota.usedCostCents / quota.costLimitCents) * 100));
    return {
      usageLabel: `${formatCost(quota.usedCostCents)} / ${formatCost(quota.costLimitCents)}`,
      percent,
      hasLimit: true,
      note: '',
      tone: percent >= 80 ? 'warning' : 'default'
    };
  }

  if (quota.tokenLimit > 0) {
    const percent = Math.min(100, Math.round((quota.usedTokens / quota.tokenLimit) * 100));
    return {
      usageLabel: `${formatTokens(quota.usedTokens)} / ${formatTokens(quota.tokenLimit)}`,
      percent,
      hasLimit: true,
      note: '',
      tone: percent >= 80 ? 'warning' : 'default'
    };
  }

  return {
    usageLabel: `${formatCost(quota.usedCostCents)} / 未设置`,
    percent: 0,
    hasLimit: false,
    note: `已用 Token ${formatTokens(quota.usedTokens)}`,
    tone: 'default'
  };
}
