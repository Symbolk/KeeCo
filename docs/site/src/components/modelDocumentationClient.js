import { createModelDocumentationDataSource } from './modelDocumentationData';

const CLIENT_APP_HEADER = 'X-TLAIC-Client-App';

export const modelDocumentationData = createModelDocumentationDataSource(requestJSON);

async function requestJSON(path) {
  const url = new URL(path, window.location.href);
  const tenantScope = new URLSearchParams(window.location.search).get('tid')?.trim();
  if (tenantScope) url.searchParams.set('tid', tenantScope);
  const response = await fetch(`${url.pathname}${url.search}`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      [CLIENT_APP_HEADER]: 'app'
    }
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.message || body?.detail || body?.error || `请求失败 (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return body;
}
