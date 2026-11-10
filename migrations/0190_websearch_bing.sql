-- A credential-free web search provider reachable from the test deployment.
-- Existing tenant choices and ACLs are unchanged.
ALTER TABLE websearch_providers DROP CONSTRAINT websearch_providers_kind_check;
ALTER TABLE websearch_providers ADD CONSTRAINT websearch_providers_kind_check
  CHECK (kind IN ('duckduckgo', 'serpapi', 'bing'));
INSERT INTO websearch_providers(kind, endpoint, enabled)
VALUES ('bing', 'https://cn.bing.com/search', true);
