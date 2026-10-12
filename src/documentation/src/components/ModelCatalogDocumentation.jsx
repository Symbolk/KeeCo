import React, { useEffect, useState } from 'react';
import { useLocation } from '@docusaurus/router';
import { ModelDetails } from './ModelCatalogDetails';
import { modelDocumentationData } from './modelDocumentationClient';

export default function ModelCatalogDocumentation() {
  const location = useLocation();
  const modelKey = new URLSearchParams(location.search).get('model')?.trim() || '';
  const [modelsState, setModelsState] = useState({ status: 'loading', data: [], error: '' });
  const [detailState, setDetailState] = useState({
    status: modelKey ? 'loading' : 'idle',
    model: null,
    graph: null,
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
          setModelsState({ status: 'error', data: [], error: error.message || '模型目录加载失败' });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!modelKey) {
      setDetailState({ status: 'idle', model: null, graph: null, error: '' });
      return undefined;
    }
    if (modelsState.status !== 'ready') return undefined;

    const listedModel = modelsState.data.find(
      (model) => model.modelCatalogId === modelKey || model.modelId === modelKey
    );
    if (!listedModel) {
      setDetailState({
        status: 'error',
        model: null,
        graph: null,
        error: '该模型不在当前账号的可用目录中'
      });
      return undefined;
    }

    let active = true;
    const requestKey = listedModel.modelCatalogId || listedModel.modelId;
    setDetailState({ status: 'loading', model: listedModel, graph: null, error: '' });
    Promise.all([
      modelDocumentationData.detail(requestKey).catch((error) => {
        if (error.status === 404) return listedModel;
        throw error;
      }),
      modelDocumentationData.graph(requestKey).catch(() => null)
    ])
      .then(([model, graph]) => {
        if (active) setDetailState({ status: 'ready', model, graph, error: '' });
      })
      .catch((error) => {
        if (active) {
          setDetailState({
            status: 'error',
            model: listedModel,
            graph: null,
            error: error.message || '模型文档加载失败'
          });
        }
      });
    return () => {
      active = false;
    };
  }, [modelKey, modelsState.data, modelsState.status]);

  if (modelsState.status === 'loading') {
    return <DocsState message="正在加载可用模型目录…" />;
  }
  if (modelsState.status === 'error') {
    return <DocsState tone="error" message={modelsState.error} />;
  }
  if (modelKey) {
    return <ModelDetails state={detailState} />;
  }

  return (
    <section className="model-docs-runtime" aria-label="模型文档">
      <div className="model-docs-index-state">
        <span>{modelsState.data.length} 个可用模型</span>
        <h2>从左侧选择模型</h2>
        <p>模型目录已一次性加载完成；选择模型后，右侧仅按需查询对应详情与协议能力。</p>
      </div>
    </section>
  );
}

function DocsState({ message, tone = 'default' }) {
  return (
    <div
      className={`model-docs-state model-docs-state-${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      {message}
    </div>
  );
}
