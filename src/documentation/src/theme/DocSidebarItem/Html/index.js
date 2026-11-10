import React from 'react';
import OriginalDocSidebarItemHtml from '@theme-original/DocSidebarItem/Html';
import ModelDocumentationSidebar from '@site/src/components/ModelDocumentationSidebar';

const MODEL_DOCS_SIDEBAR_MOUNT = 'model-docs-sidebar-mount';

export default function DocSidebarItemHtml(props) {
  if (props.item?.value === MODEL_DOCS_SIDEBAR_MOUNT) {
    return <ModelDocumentationSidebar />;
  }
  return <OriginalDocSidebarItemHtml {...props} />;
}
