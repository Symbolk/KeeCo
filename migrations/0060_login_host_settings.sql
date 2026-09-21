-- 0060: Login host authentication and SMTP settings (P21 center settings).
--
-- Extends platform_login_hosts (0038) with the per-host auth-method flags and
-- SMTP connection settings the center settings surface manages. SMTP
-- passwords are sealed with the platform SecretsBox; only previews serve.

ALTER TABLE platform_login_hosts
  ADD COLUMN IF NOT EXISTS password_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS email_otp_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS feishu_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS dingtalk_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS wecom_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS smtp_host text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_port integer NOT NULL DEFAULT 587,
  ADD COLUMN IF NOT EXISTS smtp_username text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_password_sealed text,
  ADD COLUMN IF NOT EXISTS smtp_from_address text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_from_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_use_tls boolean NOT NULL DEFAULT true;
