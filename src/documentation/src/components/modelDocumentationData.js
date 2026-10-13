export function createModelDocumentationDataSource(fetchJSON) {
  const detailRequests = new Map();
  const graphRequests = new Map();
  let listRequest;

  return {
    list() {
      if (!listRequest) {
        listRequest = fetchJSON('/api/self/v1/models')
          .then((body) => (Array.isArray(body?.data) ? body.data : []))
          .catch((error) => {
            listRequest = undefined;
            throw error;
          });
      }
      return listRequest;
    },

    detail(modelKey) {
      if (!detailRequests.has(modelKey)) {
        detailRequests.set(
          modelKey,
          fetchJSON(`/api/self/v1/models/detail?modelId=${encodeURIComponent(modelKey)}`)
            .then((body) => body?.data ?? body)
            .catch((error) => {
              detailRequests.delete(modelKey);
              throw error;
            })
        );
      }
      return detailRequests.get(modelKey);
    },

    graph(modelKey) {
      if (!graphRequests.has(modelKey)) {
        graphRequests.set(
          modelKey,
          fetchJSON(
            `/api/self/v1/models/protocol-route-graph?modelId=${encodeURIComponent(modelKey)}`
          )
            .then((body) => body?.data ?? body)
            .catch((error) => {
              graphRequests.delete(modelKey);
              throw error;
            })
        );
      }
      return graphRequests.get(modelKey);
    }
  };
}

export function modelDocumentationKey(model) {
  return model?.modelCatalogId || model?.modelId || '';
}

function modelDocumentationTitle(model) {
  return model?.displayName || model?.baseModelName || model?.modelId || '';
}

export function isModelDocumentationPath(pathname) {
  return String(pathname || '')
    .replace(/\/+$/, '')
    .endsWith('/app/models');
}

/**
 * Build prev/next nav for the product models page so runtime model entries
 * participate in the same pagination strip as static docs.
 */
export function resolveModelDocumentationPagination({
  models,
  modelKey,
  modelsPath,
  previous,
  next
}) {
  const list = Array.isArray(models) ? models : [];
  const indexPath = { permalink: modelsPath, title: '模型' };

  if (list.length === 0) {
    return { previous, next };
  }

  const selectedKey = String(modelKey || '').trim();
  if (!selectedKey) {
    return {
      previous,
      next: {
        permalink: `${modelsPath}?model=${encodeURIComponent(modelDocumentationKey(list[0]))}`,
        title: modelDocumentationTitle(list[0])
      }
    };
  }

  const index = list.findIndex(
    (model) => model.modelCatalogId === selectedKey || model.modelId === selectedKey
  );
  if (index < 0) {
    return { previous, next };
  }

  const previousModel = index > 0 ? list[index - 1] : null;
  const nextModel = index < list.length - 1 ? list[index + 1] : null;

  return {
    previous: previousModel
      ? {
          permalink: `${modelsPath}?model=${encodeURIComponent(modelDocumentationKey(previousModel))}`,
          title: modelDocumentationTitle(previousModel)
        }
      : indexPath,
    next: nextModel
      ? {
          permalink: `${modelsPath}?model=${encodeURIComponent(modelDocumentationKey(nextModel))}`,
          title: modelDocumentationTitle(nextModel)
        }
      : next
  };
}

export function filterModelDocumentationList(models, query) {
  const normalizedQuery = String(query || '')
    .trim()
    .toLocaleLowerCase();
  if (!normalizedQuery) return models;

  return models.filter((model) =>
    [
      model.displayName,
      model.modelId,
      model.baseModelName,
      model.modelVendor,
      model.providerName,
      ...(model.modelTypes || []),
      ...(model.modelFeatures || [])
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  );
}

/** Convert runtime model catalog rows into local-search document entries. */
export function toModelDocumentationSearchDocuments(
  models,
  { sectionKey = 'app', section = '模型' } = {}
) {
  return (Array.isArray(models) ? models : [])
    .map((model) => {
      const key = modelDocumentationKey(model);
      const title = modelDocumentationTitle(model);
      if (!key || !title) return null;
      const summaryParts = [model.modelId, model.providerName, model.modelVendor].filter(Boolean);
      return {
        id: `app/models/${key}`,
        title,
        label: title,
        sectionKey,
        section,
        path: `/app/models?model=${encodeURIComponent(key)}`,
        productRoute: null,
        productActions: [],
        headings: [],
        summary: summaryParts.join(' · ') || title,
        text: [
          title,
          model.modelId,
          model.baseModelName,
          model.upstreamModelId,
          model.modelVendor,
          model.providerName,
          ...(model.modelTypes || []),
          ...(model.modelFeatures || [])
        ]
          .filter(Boolean)
          .join(' ')
      };
    })
    .filter(Boolean);
}
