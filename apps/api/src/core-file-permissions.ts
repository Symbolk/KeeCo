import { fileToolDefinitions } from '@keeco/files';

/** Import is a local host operation. Web exposes the library through authenticated resource routes. */
export function coreFilePermissions(host: 'desktop' | 'web') {
  const permissions =
    host === 'desktop'
      ? [
          {
            id: 'files.import',
            title: '导入会话附件',
            description: '将选择的附件保存到当前本机所有者，供会话引用。',
            sideEffect: 'external-unknown' as const
          }
        ]
      : fileToolDefinitions;
  return permissions.map(({ id, title, description, sideEffect }) => ({
    id,
    capability: id,
    title,
    description,
    domain: '文件',
    sideEffect,
    schema: { type: 'object', properties: {} },
    registered: true
  }));
}
