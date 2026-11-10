/** Shared by the agenda owner and desktop execution boundary. No redirects are fetched. */
export interface MeetingLaunchReceipt {
  requested: true;
  /** OS acknowledgement, never proof that the user joined the meeting. */
  target: 'client' | 'web' | 'external';
}

/** Only these vendor routes may be constructed; arbitrary schemes never cross the host boundary. */
export function meetingClientUrl(candidate: string, meetingCode?: string): string | null {
  const safe = meetingJoinUrl(candidate);
  if (!safe) return null;
  const url = new URL(safe);
  if (url.hostname === 'vc.feishu.cn' || url.hostname === 'vc.larksuite.com') {
    const no = url.pathname.split('/')[2];
    if (!no || !/^\d{9,12}$/.test(no)) return null;
    const native = new URL('lark://client/videochat/meetingno/join');
    native.searchParams.set('no', no);
    const password = url.searchParams.get('pwd');
    if (password) native.searchParams.set('pwd', password);
    return native.href;
  }
  if (url.hostname === 'meeting.tencent.com' && meetingCode && /^\d{9,12}$/.test(meetingCode)) {
    return `wemeet://page/inmeeting?meeting_code=${meetingCode}`;
  }
  return null;
}

export function meetingJoinUrl(candidate: string): string | null {
  if (
    candidate.length > 4096 ||
    [...candidate].some(
      (char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127 || char === '\\'
    )
  )
    return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash)
      return null;
    const routes: Record<string, RegExp> = {
      'meeting.tencent.com': /^\/(?:s|dm)\/[A-Za-z0-9_-]+\/?$/,
      'vc.feishu.cn': /^\/j\/[A-Za-z0-9_-]+\/?$/,
      'vc.larksuite.com': /^\/j\/[A-Za-z0-9_-]+\/?$/,
      'meet.google.com': /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/,
      'teams.microsoft.com': /^(?:\/l\/meetup-join\/[^/]+\/0|\/meet\/[0-9]+\/?)$/,
      'teams.live.com': /^\/meet\/[A-Za-z0-9_-]+\/?$/,
      'meeting.dingtalk.com': /^\/[A-Za-z0-9/_-]+$/,
      'meeting.weixin.qq.com': /^\/[A-Za-z0-9/_-]+$/
    };
    return routes[url.hostname]?.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

export function extractMeetingLinks(text: string): string[] {
  const links = new Set<string>();
  for (const match of text.slice(0, 20000).matchAll(/https:\/\/[^\s<>"'，。；！？）】]+/gu)) {
    const url = meetingJoinUrl(match[0].replace(/[),.;!?]+$/u, ''));
    if (url) links.add(url);
  }
  return [...links];
}
