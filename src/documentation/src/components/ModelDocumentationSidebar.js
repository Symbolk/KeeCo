import React, { useEffect, useState } from 'react';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useLocation } from '@docusaurus/router';
import { modelDocumentationData } from './modelDocumentationClient';
import { modelDocumentationKey } from './modelDocumentationData';

export default function ModelDocumentationSidebar() {
  const location = useLocation();
  const modelsPath = useBaseUrl('/app/models');
  const selectedModel = new URLSearchParams(location.search).get('model')?.trim() || '';
  const [modelsState, setModelsState] = useState({
    status: 'loading',
    data: [],
    error: ''
  });

  useEffect(() => {
    let active = true;
    modelDocumentationData
      .list()
      .then((models) => {
        if (active) setModelsState({ status: 'ready', data: models, error: '' });
      })
      .catch((error) => {
        if (active) {
          setModelsState({
            status: 'error',
            data: [],
            error: error.message || '模型目录加载失败'
          });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (modelsState.status === 'loading') {
    return (
      <li className="menu__list-item model-docs-sidebar-state-item">
        <span className="model-docs-sidebar-state">正在加载模型目录…</span>
      </li>
    );
  }

  if (modelsState.status === 'error') {
    return (
      <li className="menu__list-item model-docs-sidebar-state-item">
        <span className="model-docs-sidebar-state model-docs-sidebar-state-error">
          {modelsState.error}
        </span>
      </li>
    );
  }

  if (modelsState.data.length === 0) {
    return (
      <li className="menu__list-item model-docs-sidebar-state-item">
        <span className="model-docs-sidebar-state">暂无可用模型</span>
      </li>
    );
  }

  return (
    <>
      {modelsState.data.map((model) => {
        const key = modelDocumentationKey(model);
        const title = model.displayName || model.baseModelName || model.modelId;
        const selected = selectedModel === key || selectedModel === model.modelId;
        return (
          <li key={key} className="menu__list-item">
            <Link
              aria-current={selected ? 'page' : undefined}
              className={`menu__link model-docs-sidebar-link${
                selected ? ' model-docs-sidebar-link-active' : ''
              }`}
              title={title}
              to={`${modelsPath}?model=${encodeURIComponent(key)}`}
            >
              {title}
            </Link>
          </li>
        );
      })}
    </>
  );
}
