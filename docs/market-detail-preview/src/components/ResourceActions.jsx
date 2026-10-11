import React, { useState } from 'react';
import Admonition from '@theme/Admonition';

// The only custom interaction: preview controls never call business APIs.
// All visual classes and components come from Docusaurus / Infima.
export default function ResourceActions({ label, kind, source = '展示样例' }) {
  const [showNotice, setShowNotice] = useState(false);
  return (
    <>
      <div className="margin-bottom--lg">
        <span className="badge badge--secondary margin-right--sm">{kind}</span>
        <span className="badge badge--secondary">{source}</span>
      </div>
      <div className="margin-bottom--lg">
        <button
          type="button"
          className="button button--primary button--lg"
          onClick={() => setShowNotice(true)}
        >
          {label}
        </button>
      </div>
      {showNotice && (
        <div role="status">
          <Admonition type="info" title="当前为样式预览">
            此处展示正式操作的入口位置，本次不会启动任务或安装插件。
          </Admonition>
        </div>
      )}
    </>
  );
}
