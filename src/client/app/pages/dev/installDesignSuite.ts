import {
  designAgents,
  designCapabilities,
  designDate,
  designMaterials,
  designMatters,
  designMatterFacts,
  designMembers,
  designMemory,
  designUsers
} from './collaborationDesignData';
import { setDesignSuiteState } from './designSuiteState';

/** A tab-scoped development transport: the production hooks and components keep their contracts. */
export function installDesignSuite() {
  const collaborationId = new URLSearchParams(location.search).get('cid');
  if (
    !import.meta.env.DEV ||
    !collaborationId ||
    !new URLSearchParams(location.search).has('designSuite')
  )
    return;
  setDesignSuiteState({ collaborationId, materials: designMaterials });
  const nativeFetch = window.fetch.bind(window);
  const members = designMembers(collaborationId);
  const facts = new Map(
    designMatters.map((matter) => [matter.matterId, designMatterFacts(matter.matterId)])
  );
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json', 'X-Design-Fixture': 'true' }
    });
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url, location.origin);
    if (url.origin !== location.origin) return nativeFetch(input, init);
    const path = url.pathname;
    const body: Record<string, unknown> =
      request.method === 'GET'
        ? {}
        : await request
            .clone()
            .json()
            .catch(() => ({}));
    const id = url.searchParams.get('matterId') || String(body.matterId || '');
    const cid = url.searchParams.get('collaborationId') || body.collaborationId;
    const officeInput = body.input as { documentId?: string } | undefined;
    if (officeInput?.documentId?.startsWith('design-document-')) {
      if (!path.endsWith('/inspect')) return json({ error: '演示文档仅供预览' }, 400);
      const name = ['发布计划', '测试报告', '对外公告草稿'][
        Number(officeInput.documentId.split('-').pop()) % 3
      ]!;
      return json({
        documentId: officeInput.documentId,
        version: 1,
        digest: 'design-preview',
        format: 'docx',
        result: {
          inspect: {
            kind: 'docx',
            title: name,
            editable: false,
            blocks: [
              { blockId: 'title', type: 'paragraph', text: name, outlineLevel: 1 },
              { blockId: 'summary', type: 'paragraph', text: 'V2.0 版本协作成果 · 本地演示文档' },
              {
                blockId: 'body',
                type: 'paragraph',
                text: '完成核心流程测试、确认灰度发布范围、安排回滚演练。负责人确认后进入发布阶段。'
              }
            ]
          }
        }
      });
    }
    if (path === '/api/runtime/v1/collaboration-plugins')
      return json({
        items: designCapabilities,
        revision: 1,
        revisionToken: 'design-suite',
        availableItems: designCapabilities
      });
    if (path === '/api/v1/users' && request.method === 'GET')
      return json({ data: designUsers, total: designUsers.length });
    if (path.startsWith('/api/self/v1/agent-center/agents') && request.method === 'GET')
      return json({ data: designAgents });
    if (cid === collaborationId) {
      if (path === '/api/self/v1/collaboration-matter-context')
        return json({
          collaborationId,
          mode: 'multiple_matters',
          matters: designMatters.map((matter) => ({
            matter,
            purposeReadiness: 'ready',
            binding: {
              bindingId: `binding-${matter.matterId}`,
              collaborationId,
              matterId: matter.matterId,
              createdBy: matter.accountableOwner,
              createdAt: designDate
            }
          }))
        });
      if (path === '/api/self/v1/collaborators' && request.method === 'GET')
        return json({ data: members });
      if (path === '/api/self/v1/collaboration-memory')
        return json({
          collaborationId,
          documents: designMemory,
          contributions: [],
          privateMemoryAvailableToAgents: false
        });
      if (path === '/api/self/v1/collaboration-memory/update') {
        const document = designMemory.find((item) => item.entityId === body.entityId);
        if (!document) return json({ error: '找不到演示记忆' }, 404);
        if (body.expectedRevision !== document.revision)
          return json({ error: '记忆版本已更新' }, 409);
        document.text = String(body.text ?? '');
        document.revision += 1;
        document.updatedAt = new Date().toISOString();
        return json(document);
      }
      if (request.method !== 'GET')
        return json({ error: '设计演示不会修改真实协作，请在普通页面执行此操作。' }, 400);
    }
    if (id.startsWith('design-matter-')) {
      const matter = designMatters.find((item) => item.matterId === id);
      if (!matter) return json({ error: '找不到演示事项' }, 404);
      if (path === '/api/self/v1/matter') return json(matter);
      if (path === '/api/self/v1/matter/update') {
        if (body.title) matter.title = String(body.title);
        if (body.description) matter.description = String(body.description);
        if (body.state) matter.state = body.state as typeof matter.state;
        matter.rowVersion += 1;
        return json(matter);
      }
      if (path === '/api/self/v1/matter-members')
        return json({
          data: designUsers.slice(0, 2).map((user, index) => ({
            matterId: id,
            principal: { type: 'human', id: user.id },
            role: index ? 'contributor' : 'owner',
            status: 'active',
            addedBy: matter.accountableOwner,
            joinedAt: designDate,
            rowVersion: 1
          }))
        });
      if (path === '/api/self/v1/matter-facts') {
        const list = facts.get(id)!;
        if (request.method !== 'GET') {
          const superseded = list.find((item) => item.factId === body.supersedes);
          if (superseded) superseded.validity = 'superseded';
          list.push({
            factId: `${id}-fact-${list.length}`,
            matterId: id,
            kind: body.kind as 'todo',
            key: String(body.key),
            summary: String(body.summary),
            sourceRef: String(body.sourceRef),
            occurredAt: designDate,
            recordedAt: designDate,
            revision: 1,
            validity: body.confirm ? 'effective' : 'candidate',
            recordedById: designUsers[0]!.id
          });
        }
        return json({ data: list });
      }
      if (path === '/api/self/v1/matter-memory')
        return json({
          matterId: id,
          text: matter.description,
          revision: 1,
          updatedBy: designUsers[0]!.id,
          updatedAt: designDate,
          canEdit: false
        });
      if (path === '/api/self/v1/matter-reentry')
        return json({
          sections: [
            {
              kind: 'changed',
              entries: [
                {
                  summary: matter.aggregates?.latestProgress?.summary,
                  sourceRef: 'design-demo',
                  at: designDate,
                  validity: 'effective'
                }
              ]
            }
          ],
          cursor: {
            seenFactRevision: 1,
            seenEventSequence: 1,
            latestEventSequence: 1,
            requiresReadRefresh: false
          }
        });
      if (path === '/api/self/v1/matter-reentry/viewed')
        return json({
          seenFactRevision: 1,
          seenEventSequence: 1,
          latestEventSequence: 1,
          requiresReadRefresh: false
        });
      if (path === '/api/self/v1/matter-documents')
        return json({
          data: ['发布计划', '测试报告', '对外公告草稿'].map((name, index) => ({
            documentId: `design-document-${index}`,
            version: 1,
            digest: 'design-preview',
            format: 'docx',
            name: `${name}.docx`,
            recordedAt: designDate
          })),
          unavailable: []
        });
      if (request.method === 'GET') return json({ data: [] });
      return json({ error: '该操作未包含在本地演示中' }, 400);
    }
    return nativeFetch(input, init);
  };
}
