import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from '@docusaurus/router';
import useBaseUrl from '@docusaurus/useBaseUrl';
import DocPaginator from '@theme/DocPaginator';
import OriginalDocItemPaginator from '@theme-original/DocItem/Paginator';
import { modelDocumentationData } from '@site/src/components/modelDocumentationClient';
import {
  isModelDocumentationPath,
  resolveModelDocumentationPagination
} from '@site/src/components/modelDocumentationData';

export default function DocItemPaginator() {
  const location = useLocation();
  const modelsPath = useBaseUrl('/app/models');
  const onModelsPage = isModelDocumentationPath(location.pathname);
  const modelKey = onModelsPage
    ? new URLSearchParams(location.search).get('model')?.trim() || ''
    : '';
  const [models, setModels] = useState(null);

  useEffect(() => {
    if (!onModelsPage) {
      setModels(null);
      return undefined;
    }
    let active = true;
    modelDocumentationData
      .list()
      .then((items) => {
        if (active) setModels(items);
      })
      .catch(() => {
        if (active) setModels([]);
      });
    return () => {
      active = false;
    };
  }, [onModelsPage]);

  const pagination = useMemo(() => {
    if (!onModelsPage || !models?.length) {
      return null;
    }
    if (
      modelKey &&
      !models.some((model) => model.modelCatalogId === modelKey || model.modelId === modelKey)
    ) {
      return null;
    }
    return resolveModelDocumentationPagination({
      models,
      modelKey,
      modelsPath,
      previous: undefined,
      next: undefined
    });
  }, [modelKey, models, modelsPath, onModelsPage]);

  // The theme-owned paginator reads the active DocProvider context. Keeping
  // that read inside the theme package avoids duplicate context instances in
  // pnpm/Docusaurus SSG; only the client-side runtime-model projection is
  // rendered here after its catalog has loaded.
  if (!pagination) return <OriginalDocItemPaginator />;

  return (
    <DocPaginator
      className="docusaurus-mt-lg"
      previous={pagination.previous}
      next={pagination.next}
    />
  );
}
