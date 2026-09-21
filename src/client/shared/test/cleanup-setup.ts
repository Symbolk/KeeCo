import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

/**
 * Global render cleanup for every client test. Antd/rc-component hooks
 * (useDelayState et al.) schedule timer-driven setState calls; when a test
 * file forgets to unmount, those timers fire after the jsdom environment is
 * torn down and surface as flaky run-level "window is not defined" uncaught
 * exceptions (seen in NotificationsPage and KeyValueEditor). Cleanup is
 * idempotent, so files that already call it are unaffected.
 */
afterEach(() => {
  cleanup();
});
