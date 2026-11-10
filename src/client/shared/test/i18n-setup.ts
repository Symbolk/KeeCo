import { setupI18n } from '../i18n';

// Shared test setup: initialize react-i18next with zh-CN before the suite
// runs. Tests that mock `@keeco/shared` skip the real `i18n.ts`
// side-effect, so `useTranslation()` would otherwise render raw keys.
// `setupI18n` is idempotent (no-ops when already initialized), so per-test
// files that also call it remain unaffected.
void setupI18n('zh-CN');
