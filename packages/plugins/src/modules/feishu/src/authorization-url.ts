/** Only the official registration and device-consent pages may leave the trusted host. */
export function feishuAuthorizationUrl(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.hash ||
    ![
      'https://open.feishu.cn/page/cli',
      'https://accounts.feishu.cn/oauth/v1/device/verify',
      'https://accounts.feishu.cn/open-apis/authen/v1/authorize'
    ].includes(url.origin + url.pathname)
  )
    throw new Error('飞书授权地址无效');
  return value;
}
