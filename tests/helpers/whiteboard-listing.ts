import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type {
  BoardActor,
  WhiteboardService,
  WhiteboardStore
} from '@keeco/plugins/builtin/whiteboard';

/** Real domain/storage exercise; no model invocation. */
export async function verifyWhiteboardListing(
  service: WhiteboardService,
  store: WhiteboardStore,
  actor: BoardActor,
  other: BoardActor
) {
  const sessionId = newEntityId();
  let oldest = await service.create(actor, 'Old shared board');
  oldest = await service.command(actor, oldest.id, {
    action: 'scope',
    version: oldest.version,
    sessionId,
    ids: []
  });
  await store.save({ ...oldest, updatedAt: '2026-01-01T00:00:00.000Z' }, oldest.version);
  const expected = [oldest.id];
  for (let i = 0; i < 205; i++) {
    const board = await service.create(actor, `Board ${i}`);
    // Equal timestamps exercise the ID tie-breaker across every page boundary.
    await store.save({ ...board, updatedAt: '2026-02-01T00:00:00.000Z' }, board.version);
    expected.push(board.id);
  }
  expect((await service.list(actor)).map((row) => row.id)).toEqual(expected.reverse());
  const scopes = await service.scopes({ ...actor, sessionId });
  expect(scopes).toEqual([
    expect.objectContaining({ boardId: oldest.id, scopeId: oldest.scopes[0]!.id })
  ]);
  const found: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await service.listPage(actor, { limit: 37, ...(cursor ? { cursor } : {}) });
    expect(page.items.length).toBeLessThanOrEqual(37);
    found.push(...page.items.map((row) => row.id));
    cursor = page.nextCursor ?? undefined;
    if (cursor) expect((await service.listPage(other, { cursor })).items).toEqual([]);
  } while (cursor);
  expect(found).toEqual(expected);
  expect(new Set(found).size).toBe(206);
  await expect(service.listPage(actor, { cursor: 'invalid' })).rejects.toMatchObject({
    statusCode: 400
  });
  await expect(service.listPage(actor, { limit: 201 })).rejects.toMatchObject({ statusCode: 400 });
  await expect(service.listPage(actor, { limit: 0 })).rejects.toMatchObject({ statusCode: 400 });
}
