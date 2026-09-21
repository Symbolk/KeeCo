// Open-redirect defense for agent launch navigation.
//
// Agent launch results can carry an absolute target_url (e.g. a TL Claw
// container's stable URL) that the app is sent to on "立即使用". A
// compromised or misconfigured agent could point that URL at an arbitrary
// external host, turning a trusted internal button into a phishing redirect.
//
// Call sites use isSameOriginUrl + externalHostname to gate every off-origin
// absolute URL behind an explicit user confirmation (antd modal.confirm) that
// shows the destination hostname. Same-origin absolute URLs and relative
// routes are allowed through without a prompt.

/** True when target is a relative path or an absolute URL on the current origin. */
export function isSameOriginUrl(target: string): boolean {
  if (!/^https?:\/\//i.test(target)) return true; // relative route
  try {
    const url = new URL(target, window.location.origin);
    return url.origin === window.location.origin;
  } catch {
    return false;
  }
}

/** Extract the hostname for display, or '' if the URL is malformed. */
export function externalHostname(target: string): string {
  try {
    return new URL(target, window.location.origin).hostname;
  } catch {
    return '';
  }
}
